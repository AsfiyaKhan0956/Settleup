import { Router } from "express";
import { createHash } from "node:crypto";
import { randomUUID } from "node:crypto";
import { db } from "../db.ts";
import { getMembership, requireAuth, type AuthedRequest } from "../middleware.ts";
import { detectItemCategory } from "../../shared/itemCategory.ts";
import { calculateGroupFinanceExpense } from "../../shared/groupFinance.ts";
import { expenseContributions, previewExpenseBalanceImpact, type ExpenseContribution } from "../../shared/groupFinanceImpact.ts";
import { participantKey, type FinanceParticipantRef } from "../../shared/paise.ts";
import { buildDirectUpiUri, SETTLEMENT_AVAILABLE_PAISE, SETTLEMENT_BALANCE_CTES, settlementReference } from "../../shared/groupFinanceSettlement.ts";
import { readCanonicalGroupFinance } from "../groupFinanceRead.ts";

export const groupFinanceRouter = Router();

groupFinanceRouter.post("/groups/:groupId/settlements", requireAuth, (req: AuthedRequest, res) => {
  const groupId=Number(req.params.groupId), actorId=req.user!.id;
  const payerRef=parseRef(req.body?.payer),receiverRef=parseRef(req.body?.receiver),amount=Number(req.body?.amountPaise);
  const key=String(req.body?.idempotencyKey??"").trim();
  if(!Number.isSafeInteger(groupId)||groupId<1||!payerRef||!receiverRef||!Number.isSafeInteger(amount)||amount<1||key.length<8||key.length>128){res.status(400).json({error:"A valid group, typed participants, positive paise amount and idempotency key are required."});return;}
  const method=String(req.body?.paymentMethod??"UPI").trim().slice(0,40)||"UPI",notes=String(req.body?.notes??"").trim().slice(0,500);
  const requestHash=createHash("sha256").update(JSON.stringify({groupId,payerRef,receiverRef,amount,method,notes})).digest("hex");
  const attempt=randomUUID(),paymentReference=settlementReference(groupId,attempt);
  try{
    const result=db.transaction(()=>{
      const control=db.prepare("SELECT phase,settlement_mode,balances_ready FROM group_finance_write_control WHERE group_id=?").get(groupId) as any;
      const backfill=db.prepare("SELECT status FROM group_finance_backfill_state WHERE group_id=?").get(groupId) as {status:string}|undefined;
      if(control?.phase!=="canonical"||control.settlement_mode!=="canonical"||control.balances_ready!==1||backfill?.status!=="ready")throw Object.assign(new Error("Canonical settlement writes are not ready for this group."),{code:"CANONICAL_FINANCE_NOT_READY"});
      const prior=db.prepare("SELECT request_hash,result_json FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?").get(groupId,actorId,key) as any;
      if(prior){if(prior.request_hash!==requestHash)throw Object.assign(new Error("This settlement idempotency key conflicts with a prior request."),{code:"IDEMPOTENCY_CONFLICT"});if(prior.result_json)return {...JSON.parse(prior.result_json),replayed:true};throw Object.assign(new Error("Settlement operation needs reviewed recovery."),{code:"FINANCE_OPERATION_INCOMPLETE"});}
      const actorMembership=getMembership(groupId,actorId);
      if(!actorMembership)throw Object.assign(new Error("Group membership required."),{status:403,code:"GROUP_MEMBERSHIP_REQUIRED"});
      const payer=participantId(groupId,payerRef),receiver=participantId(groupId,receiverRef);
      if(payer.id===receiver.id)throw Object.assign(new Error("Payer and recipient must be different participants."),{status:400,code:"INVALID_SETTLEMENT_PARTICIPANTS"});
      const payerRow=db.prepare("SELECT p.display_name_snapshot,p.user_id,p.guest_member_id FROM group_financial_participants p WHERE p.group_id=? AND p.id=?").get(groupId,payer.id) as any;
      const receiverRow=db.prepare(`SELECT p.display_name_snapshot,COALESCE(u.full_name,linked.full_name,p.display_name_snapshot) recipient_name,
        p.user_id,p.guest_member_id,COALESCE(u.upi_id,linked.upi_id) upi_id
        FROM group_financial_participants p LEFT JOIN users u ON u.id=p.user_id LEFT JOIN guest_members g ON g.id=p.guest_member_id
        LEFT JOIN users linked ON linked.id=g.linked_user_id WHERE p.group_id=? AND p.id=?`).get(groupId,receiver.id) as any;
      const upiUri=buildDirectUpiUri({upiId:receiverRow.upi_id,recipientName:receiverRow.recipient_name,amountPaise:amount,reference:paymentReference});
      const claim=db.prepare(`WITH ${SETTLEMENT_BALANCE_CTES}
        INSERT INTO group_finance_write_operations(group_id,actor_user_id,idempotency_key,request_hash,attempt_token,operation_type)
        SELECT a.group_id,?,?,?,?,'settlement_create' FROM args a
        WHERE EXISTS(SELECT 1 FROM group_finance_write_control c WHERE c.group_id=a.group_id AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1)
          AND EXISTS(SELECT 1 FROM group_finance_backfill_state b WHERE b.group_id=a.group_id AND b.status='ready')
          AND EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=a.group_id AND gm.user_id=?)
          AND EXISTS(SELECT 1 FROM group_financial_participants p WHERE p.group_id=a.group_id AND p.id=a.payer_id)
          AND EXISTS(SELECT 1 FROM group_financial_participants p WHERE p.group_id=a.group_id AND p.id=a.receiver_id)
          AND a.payer_id<>a.receiver_id AND a.amount_paise<=${SETTLEMENT_AVAILABLE_PAISE}
          AND (EXISTS(SELECT 1 FROM group_financial_participants ap JOIN roots ar ON ar.id=ap.id WHERE ap.group_id=a.group_id AND ap.user_id=?
            AND ar.root_id IN (SELECT root_id FROM roots WHERE id IN (a.payer_id,a.receiver_id))) OR (
            EXISTS(SELECT 1 FROM group_financial_participants p JOIN guest_members g ON g.id=p.guest_member_id WHERE p.group_id=a.group_id AND p.id=a.payer_id AND g.linked_user_id IS NULL)
            AND EXISTS(SELECT 1 FROM group_financial_participants p JOIN guest_members g ON g.id=p.guest_member_id WHERE p.group_id=a.group_id AND p.id=a.receiver_id AND g.linked_user_id IS NULL)
            AND EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=a.group_id AND gm.user_id=? AND gm.role='admin')))
        ON CONFLICT(group_id,actor_user_id,idempotency_key) DO NOTHING`)
        .run(groupId,payer.id,receiver.id,amount,actorId,key,requestHash,attempt,actorId,actorId,actorId);
      if(claim.changes!==1)throw Object.assign(new Error("Settlement amount exceeds the current outstanding balance or the request is not authorized."),{code:"SETTLEMENT_NOT_ELIGIBLE"});
      const inserted=db.prepare(`INSERT INTO group_financial_settlements(group_id,payer_participant_id,receiver_participant_id,amount_paise,payment_method,payment_channel,
        reference_code,status,created_by_user_id,idempotency_key,notes,recipient_name_snapshot,recipient_upi_id_snapshot)
        VALUES(?,?,?, ?,?,'outside_manual',?,'pending',?,?,?,?,?)`).run(groupId,payer.id,receiver.id,amount,method,paymentReference,actorId,key,notes,receiverRow.recipient_name,receiverRow.upi_id);
      const settlementId=Number(inserted.lastInsertRowid);
      db.prepare(`INSERT INTO group_financial_settlement_events(group_id,settlement_id,event_type,event_key,actor_user_id,payment_reference,payment_method)
        VALUES(?,?,'created',?,?,?,?)`).run(groupId,settlementId,`settlement-created:${groupId}:${actorId}:${key}`,actorId,paymentReference,method);
      const response={settlementId,status:"pending",paymentReference,upiUri,amountPaise:amount,recipientName:receiverRow.recipient_name,recipientUpiId:receiverRow.upi_id??null};
      db.prepare("UPDATE group_finance_write_operations SET result_json=? WHERE group_id=? AND actor_user_id=? AND idempotency_key=? AND attempt_token=?")
        .run(JSON.stringify(response),groupId,actorId,key,attempt);
      return response;
    }).immediate();
    res.status(result.replayed?200:201).json(result);
  }catch(error){const e=error as any;const prior=db.prepare("SELECT request_hash,result_json FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?").get(groupId,actorId,key) as any;
    if(prior?.request_hash===requestHash&&prior.result_json){res.json({...JSON.parse(prior.result_json),replayed:true});return;}
    res.status(e.status??409).json({error:e.message??"Settlement was not created.",code:e.code??"SETTLEMENT_WRITE_FAILED"});}
});

groupFinanceRouter.post("/settlements/:id/report", requireAuth, (req: AuthedRequest, res) => {
  const settlementId=Number(req.params.id),actorId=req.user!.id,key=String(req.body?.idempotencyKey??"").trim(),reference=String(req.body?.paymentReference??"").trim().slice(0,160);
  if(!Number.isSafeInteger(settlementId)||settlementId<1||key.length<8||key.length>128){res.status(400).json({error:"A valid settlement and idempotency key are required."});return;}
  const eventKey=`settlement-report:${createHash("sha256").update(JSON.stringify([settlementId,actorId,key])).digest("hex")}`;
  try{const response=db.transaction(()=>{
    const s=db.prepare("SELECT * FROM group_financial_settlements WHERE id=?").get(settlementId) as any;if(!s)throw Object.assign(new Error("Settlement not found."),{status:404});
    const prior=db.prepare("SELECT * FROM group_financial_settlement_events WHERE event_key=?").get(eventKey) as any;
    if(prior){if(prior.settlement_id!==settlementId||prior.actor_user_id!==actorId||prior.event_type!=="outside_payment_reported"||String(prior.payment_reference??"")!==reference)throw Object.assign(new Error("This settlement idempotency key conflicts with a previous request."),{status:409});return {ok:true,status:s.status,replayed:true};}
    const actorMembership=getMembership(s.group_id,actorId);const control=db.prepare("SELECT phase,settlement_mode,balances_ready FROM group_finance_write_control WHERE group_id=?").get(s.group_id) as any;
    const roots=db.prepare("SELECT id,COALESCE(canonical_participant_id,id) root_id FROM group_financial_participants WHERE group_id=?").all(s.group_id) as any[];
    const root=(id:number)=>roots.find(row=>row.id===id)?.root_id;
    const actorParticipant=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=? AND user_id=?").get(s.group_id,actorId) as any;
    if(control?.phase!=="canonical"||control.settlement_mode!=="canonical"||control.balances_ready!==1||!actorMembership||s.status!=="pending"||root(actorParticipant?.id)!==root(s.payer_participant_id))throw Object.assign(new Error("Only the registered payer can report payment while canonical settlement writes are ready."),{status:409});
    db.prepare(`INSERT INTO group_financial_settlement_events(group_id,settlement_id,event_type,event_key,actor_user_id,payment_reference,payment_method)
      VALUES(?,?,'outside_payment_reported',?,?,?,?)`).run(s.group_id,settlementId,eventKey,actorId,reference,s.payment_method);
    const updated=db.prepare("UPDATE group_financial_settlements SET status='recorded',reference_code=? WHERE id=? AND group_id=? AND status='pending'").run(reference,settlementId,s.group_id);
    if(updated.changes!==1)throw Object.assign(new Error("Settlement changed before payment could be reported."),{status:409});
    return {ok:true,status:"recorded"};
  }).immediate();res.json(response);}catch(error){const e=error as any;res.status(e.status??409).json({error:e.message??"Payment report failed."});}
});

groupFinanceRouter.post("/settlements/:id/confirm", requireAuth, (req: AuthedRequest, res) => {
  const settlementId=Number(req.params.id),actorId=req.user!.id,key=String(req.body?.idempotencyKey??"").trim();
  const evidenceReference=String(req.body?.evidenceReference??"").trim().slice(0,500),evidenceDataUrl=typeof req.body?.evidenceDataUrl==="string"?req.body.evidenceDataUrl:"";
  if(!Number.isSafeInteger(settlementId)||settlementId<1||key.length<8||key.length>128||evidenceDataUrl.length>2_000_000){res.status(400).json({error:"A valid settlement, idempotency key and evidence are required."});return;}
  const eventKey=`settlement-confirm:${createHash("sha256").update(JSON.stringify([settlementId,actorId,key])).digest("hex")}`;
  try{const response=db.transaction(()=>{
    const s=db.prepare("SELECT * FROM group_financial_settlements WHERE id=?").get(settlementId) as any;if(!s)throw Object.assign(new Error("Settlement not found."),{status:404});
    const prior=db.prepare("SELECT * FROM group_financial_settlement_events WHERE event_key=?").get(eventKey) as any;
    if(prior){if(prior.settlement_id!==settlementId||prior.actor_user_id!==actorId||!(prior.event_type==="recipient_confirmed"||prior.event_type==="admin_evidence_verified")||String(prior.evidence_reference??"")!==evidenceReference||String(prior.evidence_data_url??"")!==evidenceDataUrl)throw Object.assign(new Error("This settlement idempotency key conflicts with a previous request."),{status:409});return {ok:true,status:s.status,replayed:true};}
    const control=db.prepare("SELECT phase,settlement_mode,balances_ready FROM group_finance_write_control WHERE group_id=?").get(s.group_id) as any;
    const membership=getMembership(s.group_id,actorId);const roots=db.prepare("SELECT id,COALESCE(canonical_participant_id,id) root_id FROM group_financial_participants WHERE group_id=?").all(s.group_id) as any[];
    const root=(id:number)=>roots.find(row=>row.id===id)?.root_id;const actorP=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=? AND user_id=?").get(s.group_id,actorId) as any;
    const payer=db.prepare("SELECT p.guest_member_id,g.linked_user_id FROM group_financial_participants p LEFT JOIN guest_members g ON g.id=p.guest_member_id WHERE p.group_id=? AND p.id=?").get(s.group_id,s.payer_participant_id) as any;
    const receiver=db.prepare("SELECT p.guest_member_id,g.linked_user_id FROM group_financial_participants p LEFT JOIN guest_members g ON g.id=p.guest_member_id WHERE p.group_id=? AND p.id=?").get(s.group_id,s.receiver_participant_id) as any;
    const bothUnregisteredGuests=Boolean(payer?.guest_member_id&&payer.linked_user_id===null&&receiver?.guest_member_id&&receiver.linked_user_id===null);
    const adminEvidence=bothUnregisteredGuests&&membership?.role==="admin"&&(evidenceReference!==""||evidenceDataUrl!=="");
    const recipientActor=Boolean(actorP&&root(actorP.id)===root(s.receiver_participant_id));
    const guestPayerPending=Boolean(s.status==="pending"&&payer?.guest_member_id);
    const recipientAllowed=recipientActor&&(s.status==="recorded"||guestPayerPending);
    if(control?.phase!=="canonical"||control.settlement_mode!=="canonical"||control.balances_ready!==1||!membership||s.status==="confirmed"||(!adminEvidence&&!recipientAllowed))throw Object.assign(new Error("Only the authorized recipient may confirm; admins may verify evidence only for two unregistered guests."),{status:403});
    const eventType=adminEvidence?"admin_evidence_verified":"recipient_confirmed";
    db.prepare(`INSERT INTO group_financial_settlement_events(group_id,settlement_id,event_type,event_key,actor_user_id,evidence_reference,evidence_data_url,payment_method)
      VALUES(?,?,?,?,?,?,?,?)`).run(s.group_id,settlementId,eventType,eventKey,actorId,evidenceReference,evidenceDataUrl||null,s.payment_method);
    const changed=db.prepare(`UPDATE group_financial_settlements SET status='confirmed',confirmed_by_user_id=?,confirmed_at=datetime('now'),confirmation_method=?,confirmation_evidence_reference=?,confirmation_evidence_data_url=?
      WHERE id=? AND group_id=? AND status IN ('pending','recorded')`).run(actorId,adminEvidence?"admin_evidence":"recipient",evidenceReference||null,evidenceDataUrl||null,settlementId,s.group_id);
    if(changed.changes!==1)throw Object.assign(new Error("Settlement changed before confirmation."),{status:409});
    return {ok:true,status:"confirmed"};
  }).immediate();res.json(response);}catch(error){const e=error as any;res.status(e.status??409).json({error:e.message??"Settlement confirmation failed."});}
});

function parseRef(value: unknown): FinanceParticipantRef | null {
  if (!value || typeof value !== "object") return null;
  const ref = value as Record<string, unknown>;
  if (ref.kind === "member" && Number.isSafeInteger(ref.userId) && Number(ref.userId) > 0) return { kind: "member", userId: Number(ref.userId) };
  if (ref.kind === "guest" && Number.isSafeInteger(ref.guestMemberId) && Number(ref.guestMemberId) > 0) return { kind: "guest", guestMemberId: Number(ref.guestMemberId) };
  return null;
}

function participantId(groupId: number, ref: FinanceParticipantRef): { id: number; normalized: FinanceParticipantRef } {
  if (ref.kind === "member") {
    const member = db.prepare("SELECT u.id,u.full_name FROM group_members gm JOIN users u ON u.id=gm.user_id WHERE gm.group_id=? AND gm.user_id=?").get(groupId, ref.userId) as { id: number; full_name: string } | undefined;
    if (!member) throw new Error("A selected registered participant is not a member of this group.");
    db.prepare(`INSERT INTO group_financial_participants(group_id,user_id,display_name_snapshot)
      VALUES (?,?,?) ON CONFLICT(group_id,user_id) WHERE user_id IS NOT NULL DO NOTHING`).run(groupId,member.id,member.full_name);
    const row = db.prepare("SELECT id FROM group_financial_participants WHERE group_id=? AND user_id=?").get(groupId,member.id) as { id: number };
    return { id: row.id, normalized: ref };
  }
  const guest = db.prepare("SELECT id,display_name,linked_user_id FROM guest_members WHERE id=? AND group_id=?").get(ref.guestMemberId,groupId) as { id: number; display_name: string; linked_user_id: number | null } | undefined;
  if (!guest) throw new Error("A selected guest is not part of this group.");
  if (guest.linked_user_id !== null) return participantId(groupId,{kind:"member",userId:guest.linked_user_id});
  db.prepare(`INSERT INTO group_financial_participants(group_id,guest_member_id,display_name_snapshot)
    VALUES (?,?,?) ON CONFLICT(group_id,guest_member_id) WHERE guest_member_id IS NOT NULL DO NOTHING`).run(groupId,guest.id,guest.display_name);
  const row = db.prepare("SELECT id FROM group_financial_participants WHERE group_id=? AND guest_member_id=?").get(groupId,guest.id) as { id: number };
  return { id: row.id, normalized: ref };
}

function normalizeRef(groupId: number, ref: FinanceParticipantRef): FinanceParticipantRef {
  if (ref.kind === "member") {
    const valid = db.prepare("SELECT 1 FROM group_members WHERE group_id=? AND user_id=?").get(groupId,ref.userId);
    if (!valid) throw new Error("A selected registered participant is not a member of this group.");
    return ref;
  }
  const guest = db.prepare("SELECT linked_user_id FROM guest_members WHERE id=? AND group_id=?").get(ref.guestMemberId,groupId) as {linked_user_id:number|null}|undefined;
  if (!guest) throw new Error("A selected guest is not part of this group.");
  if (guest.linked_user_id !== null) {
    if (!db.prepare("SELECT 1 FROM group_members WHERE group_id=? AND user_id=?").get(groupId,guest.linked_user_id)) throw new Error("The linked guest account is not a registered group member.");
    return {kind:"member",userId:guest.linked_user_id};
  }
  return ref;
}

groupFinanceRouter.post("/expenses", requireAuth, (req: AuthedRequest, res) => {
  const body = req.body as Record<string, any>;
  const groupId = Number(body.groupId);
  const actorId = req.user!.id;
  const membership = getMembership(groupId,actorId);
  if (!Number.isSafeInteger(groupId) || groupId <= 0 || !membership) return res.status(403).json({ error: "Only a registered group member may create an expense." });
  if (!(["equal", "exact", "percentage", "shares", "itemized"] as unknown[]).includes(body.splitMethod)) return res.status(400).json({ error: "Choose a supported split method." });
  const state = db.prepare("SELECT status FROM group_finance_backfill_state WHERE group_id=?").get(groupId) as {status:string} | undefined;
  if (state?.status !== "ready") return res.status(409).json({ error: "Group financial history has not been reconciled yet. Run the local or D1 backfill procedure before adding guest-aware expenses." });
  const control = db.prepare("SELECT phase,balances_ready FROM group_finance_write_control WHERE group_id=?").get(groupId) as {phase:string;balances_ready:number}|undefined;
  if (control?.phase !== 'canonical' || control.balances_ready !== 1) return res.status(409).json({error:"Canonical financial writes are not enabled for this group until every balance reader is verified.",code:"CANONICAL_FINANCE_NOT_READY"});
  const idempotencyKey = String(body.idempotencyKey ?? "").trim();
  if (idempotencyKey.length < 8 || idempotencyKey.length > 128) return res.status(400).json({ error: "A valid expense idempotency key is required." });
  const requestHash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const prior = db.prepare("SELECT id,total_paise,request_hash FROM group_financial_expenses WHERE group_id=? AND created_by_user_id=? AND idempotency_key=?").get(groupId,actorId,idempotencyKey) as {id:number;total_paise:number;request_hash:string} | undefined;
  if (prior) return prior.request_hash === requestHash
    ? res.json({ expenseId:`finance:${prior.id}`,totalPaise:prior.total_paise,replayed:true })
    : res.status(409).json({ error:"This idempotency key was already used for a different expense request." });
  const payerRef = parseRef(body.payer);
  if (!payerRef) return res.status(400).json({ error: "Choose a valid bill payer." });
  const rawParticipants = Array.isArray(body.participants) ? body.participants.map((entry: any) => ({ ...entry, participant: parseRef(entry.participant) })) : [];
  const rawItems = Array.isArray(body.items) ? body.items.map((item: any, index: number) => ({
    ...item, key: String(item.key ?? index), payer: parseRef(item.payer),
    consumers: Array.isArray(item.consumers) ? item.consumers.map(parseRef) : null,
  })) : [];
  if (rawParticipants.length > 200 || rawItems.length > 200 || rawItems.reduce((sum: number, item: any) => sum + (item.consumers?.length ?? 0), 0) > 2_000) {
    return res.status(400).json({ error: "Expense has too many participants or items." });
  }
  if (rawParticipants.some((row: any) => !row.participant) || rawItems.some((item: any) => !item.payer || !item.consumers || item.consumers.some((consumer: any) => !consumer))) return res.status(400).json({ error: "Expense contains an invalid member or guest reference." });
  let normalizedPayer: FinanceParticipantRef;
  let normalizedParticipants: any[];
  let normalizedItems: any[];
  let calculated: ReturnType<typeof calculateGroupFinanceExpense>;
  try {
    normalizedPayer = normalizeRef(groupId,payerRef);
    normalizedParticipants = rawParticipants.map((row: any) => ({ ...row, participant: normalizeRef(groupId,row.participant) }));
    normalizedItems = rawItems.map((item: any) => ({ ...item,
      payer: normalizeRef(groupId,item.payer),
      consumers: item.consumers.map((ref: FinanceParticipantRef) => normalizeRef(groupId,ref)),
    }));
    calculated = calculateGroupFinanceExpense({
      splitMethod: body.splitMethod,
      totalPaise: body.totalPaise,
      taxPaise: body.taxPaise,
      tipPaise: body.tipPaise,
      discountPaise: body.discountPaise,
      participants: normalizedParticipants,
      items: normalizedItems,
    });
    if (!Number.isSafeInteger(calculated.totalPaise) || calculated.totalPaise <= 0) throw new Error("Expense total must be greater than zero paise.");
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Invalid expense split." });
  }
  const title = String(body.title ?? "").trim();
  const date = String(body.expenseDate ?? "");
  if (title.length < 2 || title.length > 120 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: "Enter a valid expense title and date." });
  if (body.receiptDataUrl && (typeof body.receiptDataUrl !== "string" || body.receiptDataUrl.length > 2_000_000)) return res.status(400).json({ error: "Receipt attachment is too large." });
  let expenseId: number;
  try { expenseId = db.transaction(() => {
    const currentControl = db.prepare("SELECT phase,balances_ready FROM group_finance_write_control WHERE group_id=?").get(groupId) as {phase:string;balances_ready:number}|undefined;
    if (currentControl?.phase !== 'canonical' || currentControl.balances_ready !== 1) throw new Error('CANONICAL_FINANCE_NOT_READY');
    const billPayer = participantId(groupId,normalizedPayer);
    const result = db.prepare(`INSERT INTO group_financial_expenses
      (group_id,paid_by_participant_id,created_by_user_id,title,description,notes,category,split_method,subtotal_paise,tax_paise,tip_paise,discount_paise,total_paise,currency,expense_date,receipt_data_url,idempotency_key,request_hash)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'INR',?,?,?,?)`).run(
      groupId,billPayer.id,actorId,title,String(body.description??"").trim(),String(body.notes??"").trim(),String(body.category??"Other"),body.splitMethod,
      calculated.subtotalPaise,calculated.taxPaise,calculated.tipPaise,calculated.discountPaise,calculated.totalPaise,date,body.receiptDataUrl??null,idempotencyKey,requestHash);
    const id = Number(result.lastInsertRowid);
    const insertShare = db.prepare(`INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise,item_subtotal_paise,shared_charges_paise,share_meta)
      VALUES (?,?,?,?,?,?,?)`);
    for (const share of calculated.shares) {
      const resolved = participantId(groupId,share.participant);
      insertShare.run(groupId,id,resolved.id,share.owedPaise,share.itemSubtotalPaise,share.sharedChargesPaise,share.shareMeta);
    }
    const insertItem = db.prepare(`INSERT INTO group_financial_expense_items(group_id,expense_id,client_key,name,unit_price_paise,quantity,total_paise,category)
      VALUES (?,?,?,?,?,?,?,?)`);
    const insertConsumer = db.prepare(`INSERT INTO group_financial_item_consumers(group_id,item_id,participant_id,share_weight,allocated_paise,allocation_status)
      VALUES (?,?,?,1,?,'recorded')`);
    const insertPayer = db.prepare("INSERT INTO group_financial_item_payers(group_id,item_id,payer_participant_id) VALUES (?,?,?)");
    for (const item of normalizedItems) {
      const total = calculated.items.find(row => row.key === item.key)!.totalPaise;
      const itemId = Number(insertItem.run(groupId,id,item.key,item.name.trim(),item.unitPricePaise,item.quantity,total,item.category??detectItemCategory(item.name)).lastInsertRowid);
      insertPayer.run(groupId,itemId,participantId(groupId,item.payer).id);
      const allocations = calculated.items.find(row => row.key === item.key)!.consumerAllocations;
      for (const consumer of allocations) insertConsumer.run(groupId,itemId,participantId(groupId,consumer.participant).id,consumer.allocatedPaise);
    }
    db.prepare("UPDATE groups SET updated_at=datetime('now') WHERE id=?").run(groupId);
    db.prepare(`INSERT INTO activity_logs(group_id,user_id,action,entity_type,entity_id,summary)
      VALUES (?,?,'expense_created','finance_expense',?,?)`).run(groupId,actorId,id,`${req.user!.fullName} added "${title}" (${calculated.totalPaise} paise)`);
    return id;
  }).immediate(); } catch (error) {
    if (error instanceof Error && error.message === 'CANONICAL_FINANCE_NOT_READY') return res.status(409).json({error:"Canonical financial writes are not enabled for this group until every balance reader is verified.",code:"CANONICAL_FINANCE_NOT_READY"});
    const replay = db.prepare("SELECT id,total_paise,request_hash FROM group_financial_expenses WHERE group_id=? AND created_by_user_id=? AND idempotency_key=?").get(groupId,actorId,idempotencyKey) as {id:number;total_paise:number;request_hash:string} | undefined;
    if (replay?.request_hash === requestHash) return res.json({ expenseId:`finance:${replay.id}`,totalPaise:replay.total_paise,replayed:true });
    if (replay) return res.status(409).json({ error:"This idempotency key was already used for a different expense request." });
    throw error;
  }
  return res.status(201).json({ expenseId:`finance:${expenseId}`,computed:calculated });
});

groupFinanceRouter.put("/expenses/:id",requireAuth,(req:AuthedRequest,res)=>{
  const priorId=Number(req.params.id),actorId=req.user!.id,body=req.body as Record<string,any>;
  if(!Number.isSafeInteger(priorId)||priorId<1)return res.status(400).json({error:"Invalid expense."});
  const prior=db.prepare("SELECT * FROM group_financial_expenses WHERE id=?").get(priorId) as any;
  if(!prior)return res.status(404).json({error:"Expense not found."});
  const groupId=Number(prior.group_id),key=String(body.idempotencyKey??"").trim(),expectedVersion=Number(body.expectedVersion);
  if(!getMembership(groupId,actorId))return res.status(403).json({error:"Registered group membership is required."});
  if(key.length<8||key.length>128||!Number.isSafeInteger(expectedVersion)||expectedVersion<1)return res.status(400).json({error:"A valid idempotency key and expected expense version are required."});
  const requestHash=createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const replay=db.prepare("SELECT request_hash,result_json FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?").get(groupId,actorId,key) as any;
  if(replay)return replay.request_hash===requestHash&&replay.result_json?res.json({...JSON.parse(replay.result_json),replayed:true}):res.status(409).json({error:"This financial operation key conflicts with a previous request.",code:"IDEMPOTENCY_CONFLICT"});
  if(prior.archived_at||Number(prior.version)!==expectedVersion)return res.status(409).json({error:"Expense revision changed. Refresh and retry.",code:"STALE_EXPENSE_VERSION"});
  const payer=parseRef(body.payer),rawParticipants=Array.isArray(body.participants)?body.participants.map((row:any)=>({...row,participant:parseRef(row.participant)})):[];
  const rawItems=Array.isArray(body.items)?body.items.map((item:any,index:number)=>({...item,key:String(item.key??index),payer:parseRef(item.payer),consumers:Array.isArray(item.consumers)?item.consumers.map(parseRef):null})):[];
  if(!payer||rawParticipants.length>200||rawItems.length>200||rawParticipants.some((row:any)=>!row.participant)||rawItems.some((item:any)=>!item.payer||!item.consumers||item.consumers.some((ref:any)=>!ref)))return res.status(400).json({error:"Invalid participant references or too many expense rows."});
  let normalizedPayer:FinanceParticipantRef,participants:any[],items:any[],calculated:ReturnType<typeof calculateGroupFinanceExpense>;
  try{
    normalizedPayer=normalizeRef(groupId,payer);participants=rawParticipants.map((row:any)=>({...row,participant:normalizeRef(groupId,row.participant)}));
    items=rawItems.map((item:any)=>({...item,payer:normalizeRef(groupId,item.payer),consumers:item.consumers.map((ref:FinanceParticipantRef)=>normalizeRef(groupId,ref))}));
    calculated=calculateGroupFinanceExpense({splitMethod:body.splitMethod,totalPaise:body.totalPaise,taxPaise:body.taxPaise,tipPaise:body.tipPaise,discountPaise:body.discountPaise,participants,items});
  }catch(error){return res.status(400).json({error:error instanceof Error?error.message:"Invalid expense split."});}
  const title=String(body.title??"").trim(),date=String(body.expenseDate??"");
  if(title.length<2||title.length>120||!/^\d{4}-\d{2}-\d{2}$/.test(date)||calculated.totalPaise<=0)return res.status(400).json({error:"Enter a valid expense title, date and positive total."});
  const refsMap=new Map<string,FinanceParticipantRef>();[normalizedPayer,...participants.map(row=>row.participant),...items.flatMap(item=>[item.payer,...item.consumers])].forEach(ref=>refsMap.set(participantKey(ref),ref));
  const refs=[...refsMap.values()],attempt=randomUUID(),replacementKey=`revision:${key}`;
  try{
    const result=db.transaction(()=>{
      const existingOp=db.prepare("SELECT request_hash,result_json FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?").get(groupId,actorId,key) as any;
      if(existingOp){if(existingOp.request_hash!==requestHash)throw Object.assign(new Error("This financial operation key conflicts with a previous request."),{code:"IDEMPOTENCY_CONFLICT"});if(existingOp.result_json)return {...JSON.parse(existingOp.result_json),replayed:true};throw Object.assign(new Error("Financial operation needs reviewed recovery."),{code:"FINANCE_OPERATION_INCOMPLETE"});}
      const control=db.prepare("SELECT phase,balances_ready FROM group_finance_write_control WHERE group_id=?").get(groupId) as any;
      const backfill=db.prepare("SELECT status FROM group_finance_backfill_state WHERE group_id=?").get(groupId) as any;
      const current=db.prepare("SELECT version,archived_at FROM group_financial_expenses WHERE id=? AND group_id=?").get(priorId,groupId) as any;
      if(control?.phase!=="canonical"||control.balances_ready!==1||backfill?.status!=="ready")throw Object.assign(new Error("Canonical financial writes are not ready for this group."),{code:"CANONICAL_FINANCE_NOT_READY"});
      if(!getMembership(groupId,actorId))throw Object.assign(new Error("Registered group membership is required."),{status:403,code:"GROUP_MEMBERSHIP_REQUIRED"});
      if(!current||current.archived_at||Number(current.version)!==expectedVersion)throw Object.assign(new Error("Expense revision changed. Refresh and retry."),{code:"STALE_EXPENSE_VERSION"});
      const operation=db.prepare(`INSERT INTO group_finance_write_operations(group_id,actor_user_id,idempotency_key,request_hash,attempt_token,operation_type,target_expense_id,expected_version)
        VALUES(?,?,?,?,?,'expense_edit',?,?)`).run(groupId,actorId,key,requestHash,attempt,priorId,expectedVersion);
      for(const ref of refs)participantId(groupId,ref);
      const priorChanged=db.prepare(`UPDATE group_financial_expenses SET archived_at=datetime('now'),archived_by_user_id=?,archive_reason='Replaced by a newer revision',version=version+1,updated_at=datetime('now')
        WHERE id=? AND group_id=? AND version=? AND archived_at IS NULL`).run(actorId,priorId,groupId,expectedVersion);
      if(priorChanged.changes!==1)throw Object.assign(new Error("Expense revision changed during replacement."),{code:"STALE_EXPENSE_VERSION"});
      const billPayer=participantId(groupId,normalizedPayer);
      const inserted=db.prepare(`INSERT INTO group_financial_expenses(group_id,paid_by_participant_id,created_by_user_id,title,description,notes,category,split_method,subtotal_paise,tax_paise,tip_paise,discount_paise,total_paise,currency,expense_date,receipt_data_url,idempotency_key,request_hash)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'INR',?,?,?,?)`).run(groupId,billPayer.id,actorId,title,String(body.description??'').trim(),String(body.notes??'').trim(),String(body.category??'Other'),body.splitMethod,
        calculated.subtotalPaise,calculated.taxPaise,calculated.tipPaise,calculated.discountPaise,calculated.totalPaise,date,body.receiptDataUrl??null,replacementKey,requestHash);
      const replacementId=Number(inserted.lastInsertRowid);
      const insertShare=db.prepare(`INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise,item_subtotal_paise,shared_charges_paise,share_meta) VALUES(?,?,?,?,?,?,?)`);
      for(const share of calculated.shares){const resolved=participantId(groupId,share.participant);insertShare.run(groupId,replacementId,resolved.id,share.owedPaise,share.itemSubtotalPaise,share.sharedChargesPaise,share.shareMeta);}
      const insertItem=db.prepare(`INSERT INTO group_financial_expense_items(group_id,expense_id,client_key,name,unit_price_paise,quantity,total_paise,category) VALUES(?,?,?,?,?,?,?,?)`);
      const insertPayer=db.prepare("INSERT INTO group_financial_item_payers(group_id,item_id,payer_participant_id) VALUES(?,?,?)");
      const insertConsumer=db.prepare("INSERT INTO group_financial_item_consumers(group_id,item_id,participant_id,share_weight,allocated_paise,allocation_status) VALUES(?,?,?,1,?,'recorded')");
      for(const item of items){const computed=calculated.items.find(row=>row.key===item.key)!;const itemId=Number(insertItem.run(groupId,replacementId,item.key,item.name.trim(),item.unitPricePaise,item.quantity,computed.totalPaise,item.category??detectItemCategory(item.name)).lastInsertRowid);
        insertPayer.run(groupId,itemId,participantId(groupId,item.payer).id);for(const consumer of computed.consumerAllocations)insertConsumer.run(groupId,itemId,participantId(groupId,consumer.participant).id,consumer.allocatedPaise);}
      db.prepare("INSERT INTO group_financial_expense_revisions(group_id,prior_expense_id,replacement_expense_id,operation_id,actor_user_id) VALUES(?,?,?,?,?)").run(groupId,priorId,replacementId,Number(operation.lastInsertRowid),actorId);
      db.prepare("INSERT INTO activity_logs(group_id,user_id,action,entity_type,entity_id,summary) VALUES(?,?,'expense_replaced','finance_expense',?,?)").run(groupId,actorId,replacementId,`Replaced expense \"${prior.title}\" with revision ${expectedVersion+1}`);
      const response={expenseId:`finance:${replacementId}`,version:expectedVersion+1,totalPaise:calculated.totalPaise,computed:calculated};
      const saved=db.prepare("UPDATE group_finance_write_operations SET resulting_expense_id=?,result_json=? WHERE id=? AND attempt_token=?").run(replacementId,JSON.stringify(response),Number(operation.lastInsertRowid),attempt);
      if(saved.changes!==1)throw new Error("The financial operation result could not be committed.");
      return response;
    }).immediate();
    res.status((result as any).replayed?200:201).json(result);
  }catch(error){const e=error as any;const saved=db.prepare("SELECT request_hash,result_json FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?").get(groupId,actorId,key) as any;
    if(saved?.request_hash===requestHash&&saved.result_json){res.json({...JSON.parse(saved.result_json),replayed:true});return;}
    res.status(e.status??409).json({error:e.message??"Expense replacement failed; the prior revision is unchanged.",code:e.code??"EXPENSE_EDIT_RETRY"});}
});

groupFinanceRouter.delete("/expenses/:id", requireAuth, (req: AuthedRequest, res) => {
  const expenseId = Number(req.params.id);
  if (!Number.isSafeInteger(expenseId) || expenseId <= 0) return res.status(400).json({ error: "Invalid expense." });
  const actorId = req.user!.id;
  const existing = db.prepare("SELECT group_id,version,archived_at,title FROM group_financial_expenses WHERE id=?").get(expenseId) as
    { group_id: number; version: number; archived_at: string | null; title: string } | undefined;
  if (!existing) return res.status(404).json({ error: "Expense not found." });
  if (!getMembership(existing.group_id, actorId)) return res.status(403).json({ error: "Registered group membership is required." });
  const key = String(req.body?.idempotencyKey ?? req.get("Idempotency-Key") ?? "").trim();
  const expectedVersion = Number(req.body?.expectedVersion);
  if (key.length < 8 || key.length > 128 || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
    return res.status(400).json({ error: "A valid idempotency key and expense version are required." });
  }
  const reason = String(req.body?.reason ?? "").trim().slice(0, 500);
  const requestHash = createHash("sha256").update(JSON.stringify({ operation: "canonical_expense_archive", groupId: existing.group_id, expenseId, expectedVersion, reason })).digest("hex");
  const attemptToken = randomUUID();
  try {
    const result = db.transaction(() => {
      const prior = db.prepare("SELECT request_hash,result_json FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?")
        .get(existing.group_id, actorId, key) as { request_hash: string; result_json: string | null } | undefined;
      if (prior) {
        if (prior.request_hash !== requestHash) throw new Error("IDEMPOTENCY_CONFLICT");
        if (prior.result_json) return { ...JSON.parse(prior.result_json), replayed: true };
        throw new Error("INCOMPLETE_FINANCE_OPERATION");
      }
      const claim = db.prepare(`INSERT INTO group_finance_write_operations(group_id,actor_user_id,idempotency_key,request_hash,attempt_token,operation_type,target_expense_id,expected_version)
        SELECT ?,?,?,?,?,'expense_archive',?,? WHERE EXISTS(SELECT 1 FROM group_finance_write_control c WHERE c.group_id=? AND c.phase='canonical' AND c.balances_ready=1)
          AND EXISTS(SELECT 1 FROM group_finance_backfill_state b WHERE b.group_id=? AND b.status='ready')
          AND EXISTS(SELECT 1 FROM group_members WHERE group_id=? AND user_id=?)
          AND EXISTS(SELECT 1 FROM group_financial_expenses WHERE id=? AND group_id=? AND version=? AND archived_at IS NULL)
        ON CONFLICT(group_id,actor_user_id,idempotency_key) DO NOTHING`)
        .run(existing.group_id,actorId,key,requestHash,attemptToken,expenseId,expectedVersion,existing.group_id,existing.group_id,existing.group_id,actorId,expenseId,existing.group_id,expectedVersion);
      if (claim.changes !== 1) throw new Error("FINANCIAL_STATE_CHANGED");
      const changed = db.prepare(`UPDATE group_financial_expenses SET archived_at=datetime('now'),archived_by_user_id=?,archive_reason=?,version=version+1,updated_at=datetime('now')
        WHERE id=? AND group_id=? AND version=? AND archived_at IS NULL`).run(actorId,reason,expenseId,existing.group_id,expectedVersion);
      if (changed.changes !== 1) throw new Error("STALE_EXPENSE_VERSION");
      db.prepare("INSERT INTO activity_logs(group_id,user_id,action,entity_type,entity_id,summary) VALUES (?,?,'expense_archived','finance_expense',?,?)")
        .run(existing.group_id,actorId,expenseId,`Archived canonical expense "${existing.title}"`);
      db.prepare("UPDATE groups SET updated_at=datetime('now') WHERE id=?").run(existing.group_id);
      const payload = { ok: true, expenseId: `finance:${expenseId}`, archived: true, version: expectedVersion + 1 };
      db.prepare("UPDATE group_finance_write_operations SET result_json=? WHERE group_id=? AND actor_user_id=? AND idempotency_key=? AND attempt_token=?")
        .run(JSON.stringify(payload),existing.group_id,actorId,key,attemptToken);
      return payload;
    }).immediate();
    return res.json(result);
  } catch (error) {
    const prior = db.prepare("SELECT request_hash,result_json FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?")
      .get(existing.group_id,actorId,key) as { request_hash: string; result_json: string | null } | undefined;
    if (prior?.request_hash === requestHash && prior.result_json) return res.json({ ...JSON.parse(prior.result_json), replayed: true });
    if (error instanceof Error && error.message === "IDEMPOTENCY_CONFLICT") return res.status(409).json({ error: "This financial operation key conflicts with a previous request." });
    if (error instanceof Error && error.message === "STALE_EXPENSE_VERSION") return res.status(409).json({ error: "Expense changed or was already archived. Refresh and retry.", code: "STALE_EXPENSE_VERSION" });
    if (error instanceof Error && (error.message === "FINANCIAL_STATE_CHANGED" || error.message === "INCOMPLETE_FINANCE_OPERATION")) return res.status(409).json({ error: "Canonical financial writes are not ready or the operation outcome requires review.", code: "CANONICAL_FINANCE_NOT_READY" });
    return res.status(409).json({ error: "Expense was not archived. Retry with the same idempotency key.", code: "FINANCE_WRITE_RETRY" });
  }
});

groupFinanceRouter.get("/groups/:groupId/participants", requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  if (!getMembership(groupId,req.user!.id)) return res.status(403).json({ error: "Group membership required." });
  const members = db.prepare(`SELECT u.id AS user_id,u.full_name,gm.role,gm.joined_at
    FROM group_members gm JOIN users u ON u.id=gm.user_id WHERE gm.group_id=? ORDER BY gm.joined_at,u.id`).all(groupId);
  const guests = db.prepare(`SELECT id AS guest_member_id,display_name,joined_at FROM guest_members
    WHERE group_id=? AND linked_user_id IS NULL ORDER BY joined_at,id`).all(groupId);
  res.json({ participants:[...members.map((row:any)=>({ref:{kind:"member",userId:row.user_id},name:row.full_name,role:row.role,joinedAt:row.joined_at})),
    ...guests.map((row:any)=>({ref:{kind:"guest",guestMemberId:row.guest_member_id},name:row.display_name,role:"guest",readOnly:true,joinedAt:row.joined_at}))] });
});

groupFinanceRouter.get("/groups/:groupId/summary", requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  if (!getMembership(groupId,req.user!.id)) return res.status(403).json({ error: "Group membership required." });
  const state = db.prepare("SELECT status FROM group_finance_backfill_state WHERE group_id=?").get(groupId) as {status:string}|undefined;
  if (state?.status !== "ready") return res.status(409).json({ error: "Group financial backfill is not ready.", code: "CANONICAL_FINANCE_NOT_READY" });
  const control = db.prepare("SELECT phase,settlement_mode,balances_ready FROM group_finance_write_control WHERE group_id=?").get(groupId) as {phase:string;settlement_mode:string;balances_ready:number}|undefined;
  if (control?.phase !== 'canonical' || control.settlement_mode !== 'canonical' || control.balances_ready !== 1) return res.status(409).json({error:"Canonical balance readers are not enabled for this group.",code:"CANONICAL_FINANCE_NOT_READY"});
  try{return res.json(readCanonicalGroupFinance(groupId));}
  catch(error){return res.status(500).json({error:error instanceof Error?error.message:"Canonical financial reconciliation failed."});}
});

groupFinanceRouter.get("/overview",requireAuth,(req:AuthedRequest,res)=>{
  const userId=req.user!.id;
  const groups=db.prepare(`SELECT g.id,g.name,g.category,g.cover_color FROM groups g JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=?
    JOIN group_finance_write_control c ON c.group_id=g.id AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1
    JOIN group_finance_backfill_state b ON b.group_id=g.id AND b.status='ready' WHERE g.is_archived=0 ORDER BY g.id`).all(userId) as any[];
  const groupSummaries:any[]=[];const suggestedTransfers:any[]=[];let totalIOwePaise=0,totalOwedToMePaise=0,totalGroupExpenditurePaise=0,myTotalContributionsPaise=0,confirmedSettledPaise=0;
  try{
    for(const group of groups){
      const finance=readCanonicalGroupFinance(group.id);
      const me=finance.members.find((member:any)=>member.userId===userId);const myNet=me?.netPaise??0;
      if(myNet<0)totalIOwePaise+=-myNet;if(myNet>0)totalOwedToMePaise+=myNet;
      totalGroupExpenditurePaise+=finance.totalExpenditurePaise;myTotalContributionsPaise+=me?.paidPaise??0;confirmedSettledPaise+=finance.confirmedSettledPaise;
      groupSummaries.push({groupId:group.id,groupName:group.name,category:group.category,coverColor:group.cover_color,...finance});
      for(const transfer of finance.transfers)if(transfer.from.userId===userId||transfer.to.userId===userId)suggestedTransfers.push({groupId:group.id,groupName:group.name,...transfer});
    }
  }catch(error){return res.status(500).json({error:error instanceof Error?error.message:"Canonical financial reconciliation failed."});}
  return res.json({summary:{totalIOwePaise,totalOwedToMePaise,netBalancePaise:totalOwedToMePaise-totalIOwePaise,totalGroupExpenditurePaise,myTotalContributionsPaise,confirmedSettledPaise},groupSummaries,suggestedTransfers});
});

groupFinanceRouter.get("/expenses",requireAuth,(req:AuthedRequest,res)=>{
  const userId=req.user!.id;const requested=req.query.groupId?Number(req.query.groupId):null;
  if(requested!==null&&!getMembership(requested,userId))return res.status(403).json({error:"Group membership required."});
  const groups=requested!==null?[{id:requested}]:db.prepare(`SELECT g.id FROM groups g JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=?
    JOIN group_finance_write_control c ON c.group_id=g.id AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1
    JOIN group_finance_backfill_state b ON b.group_id=g.id AND b.status='ready' WHERE g.is_archived=0 ORDER BY g.id`).all(userId) as Array<{id:number}>;
  const output:any[]=[];
  try{for(const group of groups){const control=db.prepare(`SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
      WHERE c.group_id=? AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready'`).get(group.id);
    if(!control)continue;const summary=readCanonicalGroupFinance(group.id,true);const groupRow=db.prepare("SELECT name FROM groups WHERE id=?").get(group.id) as {name:string}|undefined;
    output.push(...summary.expenses.map((expense:any)=>({...expense,groupId:group.id,groupName:groupRow?.name??""})));}}
  catch(error){return res.status(500).json({error:error instanceof Error?error.message:"Canonical expense history could not be read."});}
  return res.json({expenses:output});
});

groupFinanceRouter.post("/expenses/:id/impact-preview",requireAuth,(req:AuthedRequest,res)=>{
  const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<=0)return res.status(400).json({error:"Invalid expense."});
  const prior=db.prepare("SELECT * FROM group_financial_expenses WHERE id=?").get(id) as any;
  if(!prior)return res.status(404).json({error:"Expense not found."});
  const groupId=Number(prior.group_id),userId=req.user!.id;
  if(!getMembership(groupId,userId))return res.status(403).json({error:"Group membership required."});
  const ready=db.prepare(`SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
    WHERE c.group_id=? AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready'`).get(groupId);
  if(!ready)return res.status(409).json({error:"Canonical finance is not ready for this group.",code:"CANONICAL_FINANCE_NOT_READY"});
  const expectedVersion=Number(req.body?.expectedVersion),mode=String(req.body?.mode??"");
  if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1||!(["replace","archive"] as string[]).includes(mode))return res.status(400).json({error:"A current version and replace/archive mode are required."});
  if(prior.archived_at||Number(prior.version)!==expectedVersion)return res.status(409).json({error:"Expense revision changed. Refresh before previewing.",code:"STALE_EXPENSE_VERSION"});
  try{
    const finance=readCanonicalGroupFinance(groupId,true),current=finance.expenses.find((row:any)=>row.canonicalId===id);
    if(!current)return res.status(404).json({error:"Expense not found."});
    const refForId=(participantId:number):FinanceParticipantRef=>{
      const row=db.prepare(`SELECT COALESCE(root.user_id,p.user_id) user_id,
        CASE WHEN COALESCE(root.user_id,p.user_id) IS NULL THEN COALESCE(root.guest_member_id,p.guest_member_id) END guest_member_id
        FROM group_financial_participants p LEFT JOIN group_financial_participants root ON root.id=p.canonical_participant_id WHERE p.group_id=? AND p.id=?`).get(groupId,participantId) as any;
      if(!row)throw new Error("Historical participant identity is missing.");
      return row.user_id!==null?{kind:"member",userId:Number(row.user_id)}:{kind:"guest",guestMemberId:Number(row.guest_member_id)};
    };
    const previous=expenseContributions({totalPaise:Number(current.total_paise),payer:refForId(Number(current.paid_by_participant_id)),
      itemPayers:(current.items??[]).filter((item:any)=>item.payer).map((item:any)=>({payer:refForId(Number(item.payer.payer_participant_id)),amountPaise:Number(item.total_paise)})),
      shares:(current.shares??[]).map((share:any)=>({participant:refForId(Number(share.participant_id)),owedPaise:Number(share.owed_paise)}))});
    let replacement:ExpenseContribution[]=[];let replacementTotal=0;
    if(mode==="replace"){
      const payer=parseRef(req.body?.payer),rows=Array.isArray(req.body?.participants)?req.body.participants.map((row:any)=>({...row,participant:parseRef(row.participant)})):[];
      const items=Array.isArray(req.body?.items)?req.body.items.map((item:any,index:number)=>({...item,key:String(item.key??index),payer:parseRef(item.payer),consumers:Array.isArray(item.consumers)?item.consumers.map(parseRef):null})):[];
      if(!payer||rows.length>200||items.length>200||rows.some((row:any)=>!row.participant)||items.some((item:any)=>!item.payer||!item.consumers||item.consumers.some((ref:any)=>!ref)))return res.status(400).json({error:"Invalid expense participants or too many items."});
      const normalizedPayer=normalizeRef(groupId,payer),participants=rows.map((row:any)=>({...row,participant:normalizeRef(groupId,row.participant)}));
      const normalizedItems=items.map((item:any)=>({...item,payer:normalizeRef(groupId,item.payer),consumers:item.consumers.map((ref:FinanceParticipantRef)=>normalizeRef(groupId,ref))}));
      const calculation=calculateGroupFinanceExpense({splitMethod:req.body?.splitMethod,totalPaise:req.body?.totalPaise,taxPaise:req.body?.taxPaise,tipPaise:req.body?.tipPaise,discountPaise:req.body?.discountPaise,participants,items:normalizedItems});
      const title=String(req.body?.title??"").trim(),date=String(req.body?.expenseDate??"");
      if(title.length<2||title.length>120||!/^\d{4}-\d{2}-\d{2}$/.test(date)||calculation.totalPaise<=0)return res.status(400).json({error:"Enter a valid title, date and positive expense total."});
      replacementTotal=calculation.totalPaise;
      const itemPayers=normalizedItems.map((item:any)=>({payer:item.payer,amountPaise:Number(calculation.items.find(row=>row.key===item.key)?.totalPaise??0)}));
      replacement=expenseContributions({totalPaise:calculation.totalPaise,payer:normalizedPayer,itemPayers,shares:calculation.shares.map(row=>({participant:row.participant,owedPaise:row.owedPaise}))});
    }
    const preview=previewExpenseBalanceImpact({members:finance.members as any,totalExpenditurePaise:finance.totalExpenditurePaise,previousTotalPaise:Number(current.total_paise),previous,replacementTotalPaise:replacementTotal,replacement});
    return res.json({expenseId:`finance:${id}`,expectedVersion,mode,preview});
  }catch(error){return res.status(400).json({error:error instanceof Error?error.message:"Balance impact could not be calculated."});}
});

groupFinanceRouter.get("/expenses/:id",requireAuth,(req:AuthedRequest,res)=>{
  const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<=0)return res.status(400).json({error:"Invalid canonical expense."});
  const row=db.prepare("SELECT group_id FROM group_financial_expenses WHERE id=?").get(id) as {group_id:number}|undefined;
  if(!row)return res.status(404).json({error:"Canonical expense not found."});
  if(!getMembership(row.group_id,req.user!.id))return res.status(403).json({error:"Group membership required."});
  const control=db.prepare(`SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
    WHERE c.group_id=? AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready'`).get(row.group_id);
  if(!control)return res.status(409).json({error:"Canonical expense readers are not ready for this group.",code:"CANONICAL_FINANCE_NOT_READY"});
  try{const expense=readCanonicalGroupFinance(row.group_id,true).expenses.find((item:any)=>item.canonicalId===id);return expense?res.json({expense}):res.status(404).json({error:"Canonical expense not found."});}
  catch(error){return res.status(500).json({error:error instanceof Error?error.message:"Canonical expense could not be read."});}
});

groupFinanceRouter.get("/groups/:groupId/recovery",requireAuth,(req:AuthedRequest,res)=>{
  const groupId=Number(req.params.groupId),actorId=req.user!.id;
  if(!Number.isSafeInteger(groupId)||groupId<=0)return res.status(400).json({error:"Invalid group."});
  if(getMembership(groupId,actorId)?.role!=="admin")return res.status(403).json({error:"Group administrator permission required."});
  try{
    const snapshot=db.transaction(()=>{
      const control=db.prepare("SELECT phase,settlement_mode,balances_ready,block_reason,generation,updated_at FROM group_finance_write_control WHERE group_id=?").get(groupId) as any;
      const backfillState=db.prepare("SELECT status,source_row_count,source_paise_checksum,completed_at,error_code FROM group_finance_backfill_state WHERE group_id=?").get(groupId) as any;
      const run=db.prepare(`SELECT phase,last_expense_id,last_settlement_id,fencing_generation,started_by_user_id,last_error_code,updated_at,
        CASE WHEN lease_token IS NULL THEN 0 ELSE 1 END lease_present,CASE WHEN lease_token IS NOT NULL AND lease_expires_at<=datetime('now') THEN 1 ELSE 0 END lease_expired FROM group_finance_backfill_runs WHERE group_id=?`).get(groupId) as any;
      const writerLease=db.prepare("SELECT token,actor_user_id,operation_type,started_at FROM group_finance_writer_leases WHERE group_id=?").get(groupId) as any;
      const operations=db.prepare(`SELECT id,actor_user_id,idempotency_key,operation_type,target_expense_id,result_expense_id,result_settlement_id,created_at,
        CASE WHEN completed_at IS NOT NULL AND result_json IS NOT NULL
          AND (result_expense_id IS NULL OR EXISTS(SELECT 1 FROM expenses e WHERE e.id=result_expense_id AND e.group_id=group_legacy_financial_operations.group_id))
          AND (result_settlement_id IS NULL OR EXISTS(SELECT 1 FROM settlements s WHERE s.id=result_settlement_id AND s.group_id=group_legacy_financial_operations.group_id))
          THEN 'complete' ELSE 'uncertain' END journal_state FROM group_legacy_financial_operations WHERE group_id=? ORDER BY id`).all(groupId) as any[];
      const counts=db.prepare(`SELECT (SELECT COUNT(*) FROM expenses WHERE group_id=?) legacy_expenses,(SELECT COUNT(*) FROM settlements WHERE group_id=?) legacy_settlements,
        (SELECT COUNT(*) FROM group_financial_expenses WHERE group_id=?) canonical_expenses,(SELECT COUNT(*) FROM group_financial_settlements WHERE group_id=?) canonical_settlements`).get(groupId,groupId,groupId,groupId) as any;
      const key=`inspect:${randomUUID()}`,requestHash=createHash("sha256").update(JSON.stringify({groupId,control,backfillState,run,writerLease,operations,counts})).digest("hex");
      const inspectToken=String(run?.lease_token??writerLease?.token??"");
      const inspectTokenHash=inspectToken?createHash("sha256").update(inspectToken).digest("hex"):null;
      db.prepare(`INSERT INTO group_finance_recovery_events(group_id,actor_user_id,action,idempotency_key,request_hash,inspected_phase,inspected_backfill_generation,inspected_lease_token_hash,inspected_operation_id,outcome)
        VALUES(?,?,'inspect',?,?,?,?,?,?,'inspection_recorded')`).run(groupId,actorId,key,requestHash,String(control?.phase??"unknown"),Number(run?.fencing_generation??0),inspectTokenHash,operations.find(row=>row.journal_state==="uncertain")?.id??null);
      const unresolvedOperationIds=operations.filter(row=>row.journal_state==="uncertain").map(row=>row.id);
      const recoverableBackfill=control?.phase==='backfill'&&Boolean(run?.lease_expired)&&!writerLease&&!unresolvedOperationIds.length;
      const safeWriterLease=writerLease?{...writerLease,token:undefined}:null;
      return {groupId,control:control??null,backfillState:backfillState??null,backfillRun:run?{...run,lease_token:undefined}:null,writerLease:safeWriterLease?{present:true,...safeWriterLease}:null,
        backfillRecoveryState:recoverableBackfill?'recoverable':'review_required_or_not_running',operations,counts,unresolvedOperationIds};
    }).immediate();
    return res.json(snapshot);
  }catch(error){return res.status(500).json({error:error instanceof Error?error.message:"Financial recovery inspection failed."});}
});

groupFinanceRouter.post("/groups/:groupId/recovery",requireAuth,(req:AuthedRequest,res)=>{
  const groupId=Number(req.params.groupId),actorId=req.user!.id,action=String(req.body?.action??""),key=String(req.body?.idempotencyKey??"").trim(),reason=String(req.body?.reason??"").trim().slice(0,500);
  if(!Number.isSafeInteger(groupId)||groupId<=0||!['fence_abandoned_backfill','mark_uncertain_blocked','block_legacy_writer_group'].includes(action)||key.length<8||key.length>128||reason.length<8)return res.status(400).json({error:"A valid group, supported recovery action, reason and idempotency key are required."});
  if(getMembership(groupId,actorId)?.role!=="admin")return res.status(403).json({error:"Group administrator permission required."});
  const requestHash=createHash("sha256").update(JSON.stringify({groupId,action,reason})).digest("hex");
  try{
    const result=db.transaction(()=>{
      const prior=db.prepare("SELECT request_hash,outcome FROM group_finance_recovery_events WHERE group_id=? AND actor_user_id=? AND idempotency_key=?").get(groupId,actorId,key) as any;
      if(prior){if(prior.request_hash!==requestHash)throw Object.assign(new Error("Recovery idempotency key conflicts with an earlier decision."),{status:409});return {ok:true,outcome:prior.outcome,replayed:true};}
      const control=db.prepare("SELECT phase FROM group_finance_write_control WHERE group_id=?").get(groupId) as any;
      const run=db.prepare("SELECT lease_token,fencing_generation FROM group_finance_backfill_runs WHERE group_id=?").get(groupId) as any;
      const writerLease=db.prepare("SELECT token FROM group_finance_writer_leases WHERE group_id=?").get(groupId) as any;
      const uncertain=db.prepare(`SELECT o.id FROM group_legacy_financial_operations o WHERE o.group_id=? AND (o.completed_at IS NULL OR o.result_json IS NULL
        OR (o.result_expense_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM expenses e WHERE e.id=o.result_expense_id AND e.group_id=o.group_id))
        OR (o.result_settlement_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM settlements s WHERE s.id=o.result_settlement_id AND s.group_id=o.group_id))) ORDER BY o.id LIMIT 1`).get(groupId) as any;
      if(action==='fence_abandoned_backfill'){
        if(control?.phase!=='backfill'||!run?.lease_token||uncertain)throw Object.assign(new Error("Backfill recovery requires an expired lease, completed journal, and backfill phase."),{status:409});
        const fenced=db.prepare(`UPDATE group_finance_backfill_runs SET fencing_generation=fencing_generation+1,lease_token=NULL,lease_expires_at=NULL,updated_at=datetime('now')
          WHERE group_id=? AND lease_token=? AND fencing_generation=? AND lease_expires_at<=datetime('now')
            AND EXISTS(SELECT 1 FROM group_finance_write_control c WHERE c.group_id=? AND c.phase='backfill')
            AND NOT EXISTS(SELECT 1 FROM group_finance_writer_leases WHERE group_id=?)
            AND NOT EXISTS(SELECT 1 FROM group_legacy_financial_operations o WHERE o.group_id=? AND (o.completed_at IS NULL OR o.result_json IS NULL))`).run(groupId,run.lease_token,run.fencing_generation,groupId,groupId,groupId);
        if(fenced.changes!==1)throw Object.assign(new Error("Backfill lease was not expired or its ownership changed."),{status:409});
        const leaseTokenHash=createHash("sha256").update(String(run.lease_token)).digest("hex");
        db.prepare(`INSERT INTO group_finance_recovery_events(group_id,actor_user_id,action,idempotency_key,request_hash,reason,inspected_phase,inspected_backfill_generation,inspected_lease_token_hash,outcome)
          VALUES(?,?,'fence_abandoned_backfill',?,?,?,?,?,?,'backfill_generation_fenced')`).run(groupId,actorId,key,requestHash,reason,control.phase,Number(run.fencing_generation),leaseTokenHash);
        return {ok:true,outcome:'backfill_generation_fenced'};
      }
      if(action==='block_legacy_writer_group'){
        if(control?.phase!=='legacy'||!writerLease)throw Object.assign(new Error("This action requires a legacy group with a recorded writer lease."),{status:409});
        db.prepare(`UPDATE group_finance_write_control SET phase='blocked',block_reason='legacy_writer_requires_review',generation=generation+1,updated_at=datetime('now')
          WHERE group_id=? AND phase='legacy' AND EXISTS(SELECT 1 FROM group_finance_writer_leases WHERE group_id=? AND token=?)`).run(groupId,groupId,writerLease.token);
        db.prepare(`INSERT INTO group_finance_backfill_state(group_id,status,error_code) VALUES(?,'blocked','legacy_writer_requires_review')
          ON CONFLICT(group_id) DO UPDATE SET status='blocked',error_code='legacy_writer_requires_review',completed_at=NULL`).run(groupId);
        if(run)db.prepare(`UPDATE group_finance_backfill_runs SET fencing_generation=fencing_generation+1,lease_token=NULL,lease_expires_at=NULL,last_error_code='legacy_writer_requires_review',updated_at=datetime('now') WHERE group_id=? AND fencing_generation=?`).run(groupId,run.fencing_generation);
        const leaseTokenHash=createHash("sha256").update(String(writerLease.token)).digest("hex");
        db.prepare(`INSERT INTO group_finance_recovery_events(group_id,actor_user_id,action,idempotency_key,request_hash,reason,inspected_phase,inspected_backfill_generation,inspected_lease_token_hash,inspected_writer_actor_user_id,inspected_writer_operation_type,inspected_writer_started_at,outcome)
          VALUES(?,?,'block_legacy_writer_group',?,?,?,?,?,?,?,?,?,'group_blocked_writer_lease_preserved')`).run(groupId,actorId,key,requestHash,reason,String(control.phase),run?Number(run.fencing_generation):null,leaseTokenHash,writerLease.actor_user_id,writerLease.operation_type,writerLease.started_at);
        return {ok:true,outcome:'group_blocked_writer_lease_preserved'};
      }
      if(!uncertain||control?.phase==='canonical')throw Object.assign(new Error("Only an unresolved operation outside canonical mode can be blocked for review."),{status:409});
      const blocked=db.prepare(`UPDATE group_finance_write_control SET phase='blocked',block_reason='uncertain_legacy_operation',generation=generation+1,updated_at=datetime('now')
        WHERE group_id=? AND phase IN ('legacy','backfill') AND EXISTS(SELECT 1 FROM group_legacy_financial_operations o WHERE o.group_id=? AND (o.completed_at IS NULL OR o.result_json IS NULL
          OR (o.result_expense_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM expenses e WHERE e.id=o.result_expense_id AND e.group_id=o.group_id))
          OR (o.result_settlement_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM settlements s WHERE s.id=o.result_settlement_id AND s.group_id=o.group_id))))`).run(groupId,groupId);
      if(blocked.changes!==1&&control?.phase!=='blocked')throw Object.assign(new Error("Group phase changed before recovery could block it."),{status:409});
      db.prepare(`INSERT INTO group_finance_backfill_state(group_id,status,error_code) VALUES(?,'blocked','uncertain_legacy_operation')
        ON CONFLICT(group_id) DO UPDATE SET status='blocked',error_code='uncertain_legacy_operation',completed_at=NULL`).run(groupId);
      if(run)db.prepare(`UPDATE group_finance_backfill_runs SET fencing_generation=fencing_generation+1,lease_token=NULL,lease_expires_at=NULL,last_error_code='uncertain_legacy_operation',updated_at=datetime('now') WHERE group_id=? AND fencing_generation=?`).run(groupId,run.fencing_generation);
      const leaseTokenHash=run?.lease_token?createHash("sha256").update(String(run.lease_token)).digest("hex"):null;
      db.prepare(`INSERT INTO group_finance_recovery_events(group_id,actor_user_id,action,idempotency_key,request_hash,reason,inspected_phase,inspected_backfill_generation,inspected_lease_token_hash,inspected_operation_id,outcome)
        VALUES(?,?,'mark_uncertain_blocked',?,?,?,?,?,?,?,'group_blocked_for_review')`).run(groupId,actorId,key,requestHash,reason,String(control?.phase??'unknown'),run?Number(run.fencing_generation):null,leaseTokenHash,uncertain.id);
      return {ok:true,outcome:'group_blocked_for_review'};
    }).immediate();
    return res.json(result);
  }catch(error){const e=error as any;return res.status(e.status??409).json({error:e.message??"Financial recovery was not committed."});}
});
