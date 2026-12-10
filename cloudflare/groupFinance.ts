import type { CloudflareEnv } from "./db.ts";
import { dbAll, dbFirst } from "./db.ts";
import { hashToken, readSessionToken } from "./security.ts";
import { detectItemCategory } from "../shared/itemCategory.ts";
import { calculateGroupFinanceExpense, type FinanceExpenseInput } from "../shared/groupFinance.ts";
import { expenseContributions, previewExpenseBalanceImpact, type ExpenseContribution } from "../shared/groupFinanceImpact.ts";
import { participantKey, type FinanceParticipantRef } from "../shared/paise.ts";
import { buildDirectUpiUri, SETTLEMENT_AVAILABLE_PAISE, SETTLEMENT_BALANCE_CTES, settlementReference } from "../shared/groupFinanceSettlement.ts";
import { readCanonicalGroupFinance } from "./groupFinanceRead.ts";

interface FinanceEnv extends CloudflareEnv { SESSION_SECRET: string }

const json = (data: unknown, status = 200) => Response.json(data, {
  status,
  headers: { "Cache-Control": "no-store" },
});

async function authenticatedUser(request: Request, env: FinanceEnv): Promise<{ id: number; fullName: string } | null> {
  const token = readSessionToken(request);
  if (!token || !env.SESSION_SECRET) return null;
  const tokenHash = await hashToken(token, env.SESSION_SECRET);
  const session = await dbFirst<{ user_id: number }>(env.DB,
    "SELECT user_id FROM sessions WHERE token_hash=? AND datetime(expires_at)>datetime('now')", [tokenHash]);
  if (!session) return null;
  return await dbFirst<{ id: number; fullName: string }>(env.DB,
    "SELECT id,full_name AS fullName FROM users WHERE id=?", [session.user_id]);
}

function parseRef(value: unknown): FinanceParticipantRef | null {
  if (!value || typeof value !== "object") return null;
  const ref = value as Record<string, unknown>;
  if (ref.kind === "member" && Number.isSafeInteger(ref.userId) && Number(ref.userId) > 0) return { kind: "member", userId: Number(ref.userId) };
  if (ref.kind === "guest" && Number.isSafeInteger(ref.guestMemberId) && Number(ref.guestMemberId) > 0) return { kind: "guest", guestMemberId: Number(ref.guestMemberId) };
  return null;
}

async function normalizeRef(env: FinanceEnv, groupId: number, ref: FinanceParticipantRef): Promise<FinanceParticipantRef> {
  if (ref.kind === "member") {
    const member = await dbFirst<{ user_id: number }>(env.DB,
      "SELECT user_id FROM group_members WHERE group_id=? AND user_id=?", [groupId, ref.userId]);
    if (!member) throw new Error("A selected registered participant is not a member of this group.");
    return ref;
  }
  const guest = await dbFirst<{ id: number; linked_user_id: number | null }>(env.DB,
    "SELECT id,linked_user_id FROM guest_members WHERE id=? AND group_id=?", [ref.guestMemberId, groupId]);
  if (!guest) throw new Error("A selected guest is not part of this group.");
  if (guest.linked_user_id !== null) {
    const member = await dbFirst<{ user_id: number }>(env.DB,
      "SELECT user_id FROM group_members WHERE group_id=? AND user_id=?", [groupId, guest.linked_user_id]);
    if (!member) throw new Error("The linked guest account is not a registered member of this group.");
    return { kind: "member", userId: guest.linked_user_id };
  }
  return ref;
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function canonicalSettlementReport(request: Request, env: FinanceEnv, settlementId: number): Promise<Response> {
  const user = await authenticatedUser(request,env);
  if (!user) return json({error:"Authentication required."},401);
  let body: Record<string,any>;
  try { body = await request.json() as Record<string,any>; } catch { return json({error:"Invalid JSON body."},400); }
  const key=String(body.idempotencyKey??"").trim(), reference=String(body.paymentReference??"").trim().slice(0,160);
  if (!Number.isSafeInteger(settlementId)||settlementId<1||key.length<8||key.length>128) return json({error:"A valid idempotency key is required."},400);
  const settlement=await dbFirst<any>(env.DB,"SELECT * FROM group_financial_settlements WHERE id=?",[settlementId]);
  if (!settlement) return json({error:"Settlement not found."},404);
  const eventKey=`settlement-report:${await sha256(JSON.stringify([settlement.group_id,settlementId,user.id,key]))}`;
  const eventSql=`WITH ${SETTLEMENT_BALANCE_CTES}
    INSERT INTO group_financial_settlement_events(group_id,settlement_id,event_type,event_key,actor_user_id,payment_reference,payment_method)
    SELECT s.group_id,s.id,'outside_payment_reported',?, ?, ?,s.payment_method FROM group_financial_settlements s
    WHERE s.id=? AND s.group_id=? AND s.status='pending'
      AND EXISTS(SELECT 1 FROM group_finance_write_control c WHERE c.group_id=s.group_id AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1)
      AND EXISTS(SELECT 1 FROM group_finance_backfill_state b WHERE b.group_id=s.group_id AND b.status='ready')
      AND EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=s.group_id AND gm.user_id=?)
      AND EXISTS(SELECT 1 FROM roots payer_root JOIN group_financial_participants payer ON payer.id=payer_root.id
        WHERE payer_root.root_id=(SELECT root_id FROM roots WHERE id=s.payer_participant_id) AND payer.user_id=?)
    ON CONFLICT(event_key) DO NOTHING`;
  const updateSql=`UPDATE group_financial_settlements SET status='recorded',reference_code=? WHERE id=? AND group_id=? AND status='pending'
    AND EXISTS(SELECT 1 FROM group_financial_settlement_events e WHERE e.event_key=? AND e.settlement_id=? AND e.actor_user_id=?
      AND e.event_type='outside_payment_reported' AND COALESCE(e.payment_reference,'')=?)`;
  try {
    await env.DB.batch([
      env.DB.prepare(eventSql).bind(settlement.group_id,settlement.payer_participant_id,settlement.receiver_participant_id,settlement.amount_paise,eventKey,user.id,reference,settlementId,settlement.group_id,user.id,user.id),
      env.DB.prepare(updateSql).bind(reference,settlementId,settlement.group_id,eventKey,settlementId,user.id,reference),
    ]);
  } catch { return await settlementEventReplay(env,settlementId,eventKey,user.id,"outside_payment_reported",reference,"",true); }
  return await settlementEventReplay(env,settlementId,eventKey,user.id,"outside_payment_reported",reference,"",false);
}

async function canonicalSettlementConfirm(request: Request, env: FinanceEnv, settlementId: number): Promise<Response> {
  const user=await authenticatedUser(request,env);
  if (!user) return json({error:"Authentication required."},401);
  let body:Record<string,any>;
  try { body=await request.json() as Record<string,any>; } catch { return json({error:"Invalid JSON body."},400); }
  const key=String(body.idempotencyKey??"").trim();
  const evidenceReference=String(body.evidenceReference??"").trim().slice(0,500);
  const evidenceDataUrl=typeof body.evidenceDataUrl==="string"?body.evidenceDataUrl:"";
  if (!Number.isSafeInteger(settlementId)||settlementId<1||key.length<8||key.length>128||evidenceDataUrl.length>2_000_000) return json({error:"A valid idempotency key and evidence payload are required."},400);
  const settlement=await dbFirst<any>(env.DB,"SELECT * FROM group_financial_settlements WHERE id=?",[settlementId]);
  if (!settlement) return json({error:"Settlement not found."},404);
  const eventKey=`settlement-confirm:${await sha256(JSON.stringify([settlement.group_id,settlementId,user.id,key]))}`;
  const eventSql=`WITH ${SETTLEMENT_BALANCE_CTES}
    INSERT INTO group_financial_settlement_events(group_id,settlement_id,event_type,event_key,actor_user_id,evidence_reference,evidence_data_url,payment_method)
    SELECT s.group_id,s.id,CASE WHEN (EXISTS(SELECT 1 FROM group_financial_participants p JOIN guest_members g ON g.id=p.guest_member_id
        WHERE p.group_id=s.group_id AND p.id=s.payer_participant_id AND g.linked_user_id IS NULL)
      AND EXISTS(SELECT 1 FROM group_financial_participants p JOIN guest_members g ON g.id=p.guest_member_id
        WHERE p.group_id=s.group_id AND p.id=s.receiver_participant_id AND g.linked_user_id IS NULL)) THEN 'admin_evidence_verified' ELSE 'recipient_confirmed' END,?, ?, ?, ?,s.payment_method
    FROM group_financial_settlements s
    WHERE s.id=? AND s.group_id=?
      AND EXISTS(SELECT 1 FROM group_finance_write_control c WHERE c.group_id=s.group_id AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1)
      AND EXISTS(SELECT 1 FROM group_finance_backfill_state b WHERE b.group_id=s.group_id AND b.status='ready')
      AND EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=s.group_id AND gm.user_id=?)
      AND (((EXISTS(SELECT 1 FROM group_financial_participants p JOIN guest_members g ON g.id=p.guest_member_id
          WHERE p.group_id=s.group_id AND p.id=s.payer_participant_id AND g.linked_user_id IS NULL)
          AND EXISTS(SELECT 1 FROM group_financial_participants p JOIN guest_members g ON g.id=p.guest_member_id
          WHERE p.group_id=s.group_id AND p.id=s.receiver_participant_id AND g.linked_user_id IS NULL))
        AND s.status IN ('pending','recorded') AND EXISTS(SELECT 1 FROM group_members admin_member WHERE admin_member.group_id=s.group_id AND admin_member.user_id=? AND admin_member.role='admin')
        AND (?<>'' OR ?<>''))
        OR ((NOT EXISTS(SELECT 1 FROM group_financial_participants p JOIN guest_members g ON g.id=p.guest_member_id WHERE p.group_id=s.group_id AND p.id=s.payer_participant_id AND g.linked_user_id IS NULL)
          OR NOT EXISTS(SELECT 1 FROM group_financial_participants p JOIN guest_members g ON g.id=p.guest_member_id WHERE p.group_id=s.group_id AND p.id=s.receiver_participant_id AND g.linked_user_id IS NULL))
        AND (s.status='recorded' OR (s.status='pending' AND EXISTS(
          SELECT 1 FROM group_financial_participants p JOIN guest_members g ON g.id=p.guest_member_id
          WHERE p.group_id=s.group_id AND p.id=s.payer_participant_id)))
          AND EXISTS(SELECT 1 FROM roots rr JOIN group_financial_participants rp ON rp.id=rr.id
            WHERE rr.root_id=(SELECT root_id FROM roots WHERE id=s.receiver_participant_id) AND rp.user_id=?)))
    ON CONFLICT(event_key) DO NOTHING`;
  const confirmSql=`UPDATE group_financial_settlements SET status='confirmed',confirmed_by_user_id=?,confirmed_at=datetime('now'),
      confirmation_method=CASE WHEN EXISTS(SELECT 1 FROM group_financial_settlement_events e WHERE e.event_key=? AND e.event_type='admin_evidence_verified') THEN 'admin_evidence' ELSE 'recipient' END,
      confirmation_evidence_reference=?,confirmation_evidence_data_url=?
    WHERE id=? AND group_id=? AND status IN ('pending','recorded')
      AND EXISTS(SELECT 1 FROM group_financial_settlement_events e WHERE e.event_key=? AND e.settlement_id=? AND e.actor_user_id=?
        AND e.event_type IN ('recipient_confirmed','admin_evidence_verified') AND COALESCE(e.evidence_reference,'')=? AND COALESCE(e.evidence_data_url,'')=?)`;
  try {
    await env.DB.batch([
      env.DB.prepare(eventSql).bind(settlement.group_id,settlement.payer_participant_id,settlement.receiver_participant_id,settlement.amount_paise,eventKey,user.id,evidenceReference,evidenceDataUrl,settlementId,settlement.group_id,user.id,user.id,evidenceReference,evidenceDataUrl,user.id),
      env.DB.prepare(confirmSql).bind(user.id,eventKey,evidenceReference,evidenceDataUrl||null,settlementId,settlement.group_id,eventKey,settlementId,user.id,evidenceReference,evidenceDataUrl),
    ]);
  } catch { return await settlementEventReplay(env,settlementId,eventKey,user.id,"confirmation",evidenceReference,evidenceDataUrl,true); }
  return await settlementEventReplay(env,settlementId,eventKey,user.id,"confirmation",evidenceReference,evidenceDataUrl,false);
}

async function settlementEventReplay(env: FinanceEnv, settlementId:number,eventKey:string,userId:number,eventType:string,reference:string,dataUrl="",replayed=true):Promise<Response> {
  const event=await dbFirst<any>(env.DB,"SELECT * FROM group_financial_settlement_events WHERE event_key=?",[eventKey]);
  if (!event) return json({error:"Settlement changed, is not ready, or this actor is not authorized."},409);
  const typeMatches=eventType==="confirmation"?event.event_type==="recipient_confirmed"||event.event_type==="admin_evidence_verified":event.event_type===eventType;
  if (event.settlement_id!==settlementId||event.actor_user_id!==userId||!typeMatches||String(event.payment_reference??event.evidence_reference??"")!==reference||String(event.evidence_data_url??"")!==dataUrl) return json({error:"This settlement idempotency key conflicts with a previous request."},409);
  const settlement=await dbFirst<any>(env.DB,"SELECT status FROM group_financial_settlements WHERE id=?",[settlementId]);
  return settlement?json({ok:true,status:settlement.status,replayed}):json({error:"Settlement not found."},404);
}

function participantJson(refs: FinanceParticipantRef[]): string {
  return JSON.stringify(refs.map(ref => ref.kind === "member"
    ? { kind: ref.kind, userId: ref.userId }
    : { kind: ref.kind, guestMemberId: ref.guestMemberId }));
}

async function createExpense(request: Request, env: FinanceEnv): Promise<Response> {
  const user = await authenticatedUser(request, env);
  if (!user) return json({ error: "Authentication required." }, 401);
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 4_000_000) return json({ error: "Expense request is too large." }, 413);
  let body: Record<string, any>;
  try {
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > 4_000_000) return json({ error: "Expense request is too large." }, 413);
    body = JSON.parse(rawBody) as Record<string, any>;
  }
  catch { return json({ error: "Invalid request body." }, 400); }
  const groupId = Number(body.groupId);
  if (!Number.isSafeInteger(groupId) || groupId <= 0) return json({ error: "Choose a valid group." }, 400);
  if (!(["equal", "exact", "percentage", "shares", "itemized"] as unknown[]).includes(body.splitMethod)) {
    return json({ error: "Choose a supported split method." }, 400);
  }
  const membership = await dbFirst<{ role: string }>(env.DB,
    "SELECT role FROM group_members WHERE group_id=? AND user_id=?", [groupId, user.id]);
  if (!membership) return json({ error: "Only a registered group member may create a group expense." }, 403);
  const financeState = await dbFirst<{ status: string }>(env.DB,
    "SELECT status FROM group_finance_backfill_state WHERE group_id=?", [groupId]);
  if (financeState?.status !== "ready") return json({ error: "Group financial history has not been reconciled yet." }, 409);
  const writeControl = await dbFirst<{ phase: string; balances_ready: number }>(env.DB,
    "SELECT phase,balances_ready FROM group_finance_write_control WHERE group_id=?", [groupId]);
  if (writeControl?.phase !== "canonical" || writeControl.balances_ready !== 1) {
    return json({ error: "Canonical financial writes are not enabled for this group until every balance reader is verified.", code: "CANONICAL_FINANCE_NOT_READY" }, 409);
  }

  const idempotencyKey = String(body.idempotencyKey ?? "").trim();
  if (idempotencyKey.length < 8 || idempotencyKey.length > 128) return json({ error: "A valid expense idempotency key is required." }, 400);
  const requestHash = await sha256(JSON.stringify(body));
  const prior = await dbFirst<{ id: number; total_paise: number; request_hash: string }>(env.DB,
    "SELECT id,total_paise,request_hash FROM group_financial_expenses WHERE group_id=? AND created_by_user_id=? AND idempotency_key=?",
    [groupId, user.id, idempotencyKey]);
  if (prior) return prior.request_hash === requestHash
    ? json({ expenseId: `finance:${prior.id}`, totalPaise: prior.total_paise, replayed: true })
    : json({ error: "This idempotency key was already used for a different expense request." }, 409);

  const payer = parseRef(body.payer);
  const rawShares = Array.isArray(body.participants) ? body.participants.map((entry: any) => ({
    ...entry, participant: parseRef(entry?.participant),
  })) : [];
  const rawItems = Array.isArray(body.items) ? body.items.map((item: any, index: number) => ({
    ...item, key: String(item?.key ?? index), payer: parseRef(item?.payer),
    consumers: Array.isArray(item?.consumers) ? item.consumers.map(parseRef) : null,
  })) : [];
  if (rawShares.length > 200 || rawItems.length > 200 || rawItems.reduce((sum: number, item: any) => sum + (item.consumers?.length ?? 0), 0) > 2_000) {
    return json({ error: "Expense has too many participants or items." }, 400);
  }
  if (!payer || rawShares.some((entry: any) => !entry.participant) || rawItems.some((item: any) =>
    !item.payer || !item.consumers || item.consumers.some((consumer: unknown) => !consumer))) {
    return json({ error: "Expense contains an invalid member or guest reference." }, 400);
  }

  let normalizedPayer: FinanceParticipantRef;
  let participants: FinanceExpenseInput["participants"];
  let items: FinanceExpenseInput["items"];
  let calculated: ReturnType<typeof calculateGroupFinanceExpense>;
  try {
    normalizedPayer = await normalizeRef(env, groupId, payer);
    participants = await Promise.all(rawShares.map(async (entry: any) => ({
      ...entry, participant: await normalizeRef(env, groupId, entry.participant),
    })));
    items = await Promise.all(rawItems.map(async (item: any) => ({
      ...item,
      payer: await normalizeRef(env, groupId, item.payer),
      consumers: await Promise.all(item.consumers.map((ref: FinanceParticipantRef) => normalizeRef(env, groupId, ref))),
    })));
    calculated = calculateGroupFinanceExpense({
      splitMethod: body.splitMethod, totalPaise: body.totalPaise, taxPaise: body.taxPaise,
      tipPaise: body.tipPaise, discountPaise: body.discountPaise, participants, items,
    });
    if (calculated.totalPaise <= 0) throw new Error("Expense total must be greater than zero paise.");
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Invalid expense split." }, 400);
  }

  const title = String(body.title ?? "").trim();
  const expenseDate = String(body.expenseDate ?? "");
  if (title.length < 2 || title.length > 120 || !validDate(expenseDate)) return json({ error: "Enter a valid expense title and date." }, 400);
  if (body.receiptDataUrl != null && (typeof body.receiptDataUrl !== "string" || body.receiptDataUrl.length > 2_000_000)) {
    return json({ error: "Receipt attachment is too large." }, 400);
  }

  const allRefs = new Map<string, FinanceParticipantRef>();
  [normalizedPayer, ...participants.map(row => row.participant), ...items.flatMap(item => [item.payer, ...item.consumers])]
    .forEach(ref => allRefs.set(participantKey(ref), ref));
  const refs = [...allRefs.values()].sort((a, b) => participantKey(a).localeCompare(participantKey(b)));
  const refsJson = participantJson(refs);
  const normalizedPayerJson = JSON.stringify([normalizedPayer]);
  const sharesJson = JSON.stringify(calculated.shares.map(share => ({
    participant: share.participant, owedPaise: share.owedPaise, itemSubtotalPaise: share.itemSubtotalPaise,
    sharedChargesPaise: share.sharedChargesPaise, shareMeta: share.shareMeta,
  })));
  const itemsJson = JSON.stringify(items.map((item, index) => ({
    key: item.key || String(index), name: item.name.trim(), unitPricePaise: item.unitPricePaise,
    quantity: item.quantity, totalPaise: calculated.items.find(row => row.key === item.key)?.totalPaise,
    category: item.category ?? detectItemCategory(item.name), payer: item.payer,
    consumers: calculated.items.find(row => row.key === item.key)?.consumerAllocations.map(row => ({
      participant: row.participant, allocatedPaise: row.allocatedPaise,
    })),
  })));
  if (body.receiptDataUrl && body.receiptDataUrl.length > 2_000_000) return json({ error: "Receipt attachment is too large." }, 400);

  const expenseIdSql = `SELECT id FROM group_financial_expenses WHERE group_id=? AND created_by_user_id=? AND idempotency_key=?`;
  const statements: D1PreparedStatement[] = [];
  statements.push(env.DB.prepare(`INSERT OR IGNORE INTO group_financial_participants(group_id,user_id,display_name_snapshot)
    SELECT ?,u.id,u.full_name FROM json_each(?) j JOIN group_members gm ON gm.group_id=? AND gm.user_id=json_extract(j.value,'$.userId')
    JOIN users u ON u.id=gm.user_id WHERE json_extract(j.value,'$.kind')='member'
      AND EXISTS(SELECT 1 FROM group_finance_write_control c WHERE c.group_id=? AND c.phase='canonical' AND c.balances_ready=1)`)
    .bind(groupId, refsJson, groupId,groupId));
  statements.push(env.DB.prepare(`INSERT OR IGNORE INTO group_financial_participants(group_id,guest_member_id,display_name_snapshot)
    SELECT ?,g.id,g.display_name FROM json_each(?) j JOIN guest_members g ON g.group_id=? AND g.id=json_extract(j.value,'$.guestMemberId')
    WHERE json_extract(j.value,'$.kind')='guest' AND g.linked_user_id IS NULL
      AND EXISTS(SELECT 1 FROM group_finance_write_control c WHERE c.group_id=? AND c.phase='canonical' AND c.balances_ready=1)`)
    .bind(groupId, refsJson, groupId,groupId));
  statements.push(env.DB.prepare(`INSERT INTO group_financial_expenses
    (group_id,paid_by_participant_id,created_by_user_id,title,description,notes,category,split_method,subtotal_paise,tax_paise,tip_paise,discount_paise,total_paise,currency,expense_date,receipt_data_url,idempotency_key,request_hash)
    SELECT ?,p.id,?,?,?,?,?,?,?,?,?,?,?,'INR',?,?,?,?
    FROM json_each(?) j JOIN group_financial_participants p ON p.group_id=? AND
      ((json_extract(j.value,'$.kind')='member' AND p.user_id=json_extract(j.value,'$.userId')) OR
       (json_extract(j.value,'$.kind')='guest' AND p.guest_member_id=json_extract(j.value,'$.guestMemberId')))
      AND EXISTS(SELECT 1 FROM group_finance_write_control c WHERE c.group_id=? AND c.phase='canonical' AND c.balances_ready=1)`)
    .bind(groupId, user.id, title, String(body.description ?? "").trim(), String(body.notes ?? "").trim(),
      String(body.category ?? "Other"), body.splitMethod, calculated.subtotalPaise, calculated.taxPaise, calculated.tipPaise,
      calculated.discountPaise, calculated.totalPaise, expenseDate, body.receiptDataUrl ?? null, idempotencyKey, requestHash,
      normalizedPayerJson, groupId,groupId));
  statements.push(env.DB.prepare(`INSERT INTO group_financial_expense_shares
    (group_id,expense_id,participant_id,owed_paise,item_subtotal_paise,shared_charges_paise,share_meta)
    SELECT ?,e.id,p.id,json_extract(s.value,'$.owedPaise'),json_extract(s.value,'$.itemSubtotalPaise'),
      json_extract(s.value,'$.sharedChargesPaise'),json_extract(s.value,'$.shareMeta')
    FROM json_each(?) s JOIN group_financial_expenses e ON e.group_id=? AND e.created_by_user_id=? AND e.idempotency_key=?
    JOIN group_financial_participants p ON p.group_id=e.group_id AND
      ((json_extract(s.value,'$.participant.kind')='member' AND p.user_id=json_extract(s.value,'$.participant.userId')) OR
       (json_extract(s.value,'$.participant.kind')='guest' AND p.guest_member_id=json_extract(s.value,'$.participant.guestMemberId')))`)
    .bind(groupId, sharesJson, groupId, user.id, idempotencyKey));
  statements.push(env.DB.prepare(`INSERT INTO group_financial_expense_items
    (group_id,expense_id,client_key,name,unit_price_paise,quantity,total_paise,category)
    SELECT ?,e.id,json_extract(i.value,'$.key'),json_extract(i.value,'$.name'),json_extract(i.value,'$.unitPricePaise'),
      json_extract(i.value,'$.quantity'),json_extract(i.value,'$.totalPaise'),json_extract(i.value,'$.category')
    FROM json_each(?) i JOIN group_financial_expenses e ON e.group_id=? AND e.created_by_user_id=? AND e.idempotency_key=?`)
    .bind(groupId, itemsJson, groupId, user.id, idempotencyKey));
  statements.push(env.DB.prepare(`INSERT INTO group_financial_item_payers(group_id,item_id,payer_participant_id)
    SELECT ?,i.id,p.id FROM json_each(?) x JOIN group_financial_expenses e ON e.group_id=? AND e.created_by_user_id=? AND e.idempotency_key=?
    JOIN group_financial_expense_items i ON i.group_id=e.group_id AND i.expense_id=e.id AND i.client_key=json_extract(x.value,'$.key')
    JOIN group_financial_participants p ON p.group_id=e.group_id AND
      ((json_extract(x.value,'$.payer.kind')='member' AND p.user_id=json_extract(x.value,'$.payer.userId')) OR
       (json_extract(x.value,'$.payer.kind')='guest' AND p.guest_member_id=json_extract(x.value,'$.payer.guestMemberId')))`)
    .bind(groupId, itemsJson, groupId, user.id, idempotencyKey));
  statements.push(env.DB.prepare(`INSERT INTO group_financial_item_consumers(group_id,item_id,participant_id,share_weight,allocated_paise,allocation_status)
    SELECT ?,i.id,p.id,1,json_extract(c.value,'$.allocatedPaise'),'recorded'
    FROM json_each(?) x JOIN group_financial_expenses e ON e.group_id=? AND e.created_by_user_id=? AND e.idempotency_key=?
    JOIN group_financial_expense_items i ON i.group_id=e.group_id AND i.expense_id=e.id AND i.client_key=json_extract(x.value,'$.key')
    JOIN json_each(x.value,'$.consumers') c JOIN group_financial_participants p ON p.group_id=e.group_id AND
      ((json_extract(c.value,'$.participant.kind')='member' AND p.user_id=json_extract(c.value,'$.participant.userId')) OR
       (json_extract(c.value,'$.participant.kind')='guest' AND p.guest_member_id=json_extract(c.value,'$.participant.guestMemberId')))`)
    .bind(groupId, itemsJson, groupId, user.id, idempotencyKey));
  statements.push(env.DB.prepare(`UPDATE groups SET updated_at=datetime('now') WHERE id=? AND EXISTS (${expenseIdSql})`)
    .bind(groupId, groupId, user.id, idempotencyKey));
  statements.push(env.DB.prepare(`INSERT INTO activity_logs(group_id,user_id,action,entity_type,entity_id,summary)
    SELECT ?,?,'expense_created','finance_expense',e.id,? FROM group_financial_expenses e
    WHERE e.group_id=? AND e.created_by_user_id=? AND e.idempotency_key=?`)
    .bind(groupId, user.id, `${user.fullName} added "${title}" (${calculated.totalPaise} paise)`, groupId, user.id, idempotencyKey));

  try {
    await env.DB.batch(statements);
  } catch {
    const replay = await dbFirst<{ id: number; total_paise: number; request_hash: string }>(env.DB,
      "SELECT id,total_paise,request_hash FROM group_financial_expenses WHERE group_id=? AND created_by_user_id=? AND idempotency_key=?",
      [groupId, user.id, idempotencyKey]);
    if (replay?.request_hash === requestHash) return json({ expenseId: `finance:${replay.id}`, totalPaise: replay.total_paise, replayed: true });
    if (replay) return json({ error: "This idempotency key was already used for a different expense request." }, 409);
    return json({ error: "Expense was not saved. No financial records were committed." }, 400);
  }
  const saved = await dbFirst<{ id: number }>(env.DB,
    "SELECT id FROM group_financial_expenses WHERE group_id=? AND created_by_user_id=? AND idempotency_key=? AND request_hash=?",
    [groupId, user.id, idempotencyKey, requestHash]);
  if (!saved) return json({ error: "Expense was not saved. Participant identities changed during submission; retry after refreshing the group." }, 409);
  return json({ expenseId: `finance:${saved.id}`, computed: calculated }, 201);
}

async function archiveCanonicalExpense(request: Request, env: FinanceEnv, expenseId: number): Promise<Response> {
  const user = await authenticatedUser(request, env);
  if (!user) return json({ error: "Authentication required." }, 401);
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; }
  catch { return json({ error: "Invalid archive request." }, 400); }
  const existing = await dbFirst<any>(env.DB, "SELECT group_id,version,archived_at,title FROM group_financial_expenses WHERE id=?", [expenseId]);
  if (!existing) return json({ error: "Expense not found." }, 404);
  const groupId = Number(existing.group_id);
  const member = await dbFirst(env.DB, "SELECT 1 AS ok FROM group_members WHERE group_id=? AND user_id=?", [groupId, user.id]);
  if (!member) return json({ error: "Registered group membership is required." }, 403);
  const key = String(body.idempotencyKey ?? request.headers.get("Idempotency-Key") ?? "").trim();
  const expectedVersion = Number(body.expectedVersion);
  if (key.length < 8 || key.length > 128 || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
    return json({ error: "A valid idempotency key and expense version are required." }, 400);
  }
  const reason = String(body.reason ?? "").trim().slice(0, 500);
  const requestHash = await sha256(JSON.stringify({ operation: "canonical_expense_archive", groupId, expenseId, expectedVersion, reason }));
  const prior = await dbFirst<any>(env.DB, `SELECT request_hash,result_json FROM group_finance_write_operations
    WHERE group_id=? AND actor_user_id=? AND idempotency_key=?`, [groupId, user.id, key]);
  if (prior) return prior.request_hash === requestHash && prior.result_json
    ? json({ ...JSON.parse(prior.result_json), replayed: true })
    : json({ error: "This financial operation key conflicts with a previous request." }, 409);
  if (existing.archived_at || Number(existing.version) !== expectedVersion) {
    return json({ error: "Expense changed or was already archived. Refresh before retrying.", code: "STALE_EXPENSE_VERSION" }, 409);
  }

  const attemptToken = crypto.randomUUID();
  const operationWhere = "group_id=? AND actor_user_id=? AND idempotency_key=? AND request_hash=? AND attempt_token=? AND operation_type='expense_archive'";
  const resultJson = JSON.stringify({ ok: true, expenseId: `finance:${expenseId}`, archived: true, version: expectedVersion + 1 });
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO group_finance_write_operations(group_id,actor_user_id,idempotency_key,request_hash,attempt_token,operation_type,target_expense_id,expected_version)
        SELECT ?,?,?,?,?, 'expense_archive',?,? WHERE EXISTS(SELECT 1 FROM group_finance_write_control c WHERE c.group_id=? AND c.phase='canonical' AND c.balances_ready=1)
          AND EXISTS(SELECT 1 FROM group_finance_backfill_state b WHERE b.group_id=? AND b.status='ready')
          AND EXISTS(SELECT 1 FROM group_members WHERE group_id=? AND user_id=?)
          AND EXISTS(SELECT 1 FROM group_financial_expenses WHERE id=? AND group_id=? AND version=? AND archived_at IS NULL)
        ON CONFLICT(group_id,actor_user_id,idempotency_key) DO NOTHING`)
        .bind(groupId,user.id,key,requestHash,attemptToken,expenseId,expectedVersion,groupId,groupId,groupId,user.id,expenseId,groupId,expectedVersion),
      env.DB.prepare(`UPDATE group_financial_expenses SET archived_at=datetime('now'),archived_by_user_id=?,archive_reason=?,version=version+1,updated_at=datetime('now')
        WHERE id=? AND group_id=? AND version=? AND archived_at IS NULL AND EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${operationWhere})`)
        .bind(user.id,reason,expenseId,groupId,expectedVersion,groupId,user.id,key,requestHash,attemptToken),
      env.DB.prepare(`INSERT INTO activity_logs(group_id,user_id,action,entity_type,entity_id,summary)
        SELECT ?,?,'expense_archived','finance_expense',?,? WHERE EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${operationWhere})`)
        .bind(groupId,user.id,expenseId,`Archived canonical expense "${existing.title}"`,groupId,user.id,key,requestHash,attemptToken),
      env.DB.prepare(`UPDATE groups SET updated_at=datetime('now') WHERE id=? AND EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${operationWhere})`)
        .bind(groupId,groupId,user.id,key,requestHash,attemptToken),
      env.DB.prepare(`UPDATE group_finance_write_operations SET result_json=? WHERE ${operationWhere}`)
        .bind(resultJson,groupId,user.id,key,requestHash,attemptToken),
    ]);
  } catch {
    const outcome = await dbFirst<any>(env.DB, "SELECT request_hash,result_json FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?", [groupId,user.id,key]);
    if (outcome?.request_hash === requestHash && outcome.result_json) return json({ ...JSON.parse(outcome.result_json), replayed: true });
    if (outcome) return json({ error: "This financial operation key conflicts with a previous request." }, 409);
    return json({ error: "Expense was not archived. Retry using the same idempotency key.", code: "FINANCE_WRITE_RETRY" }, 409);
  }
  const outcome = await dbFirst<any>(env.DB, "SELECT request_hash,result_json FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?", [groupId,user.id,key]);
  if (outcome?.request_hash === requestHash && outcome.result_json) return json(JSON.parse(outcome.result_json));
  return json({ error: "Financial phase changed before archival. Refresh and retry.", code: "CANONICAL_FINANCE_NOT_READY" }, 409);
}

/** Canonical replacement is one D1 batch: claim, archive predecessor, create revision, link, audit, result. */
async function replaceCanonicalExpense(request: Request, env: FinanceEnv, priorId: number): Promise<Response> {
  const user = await authenticatedUser(request, env);
  if (!user) return json({ error: "Authentication required." }, 401);
  let body: Record<string, any>;
  try { body = await request.json() as Record<string, any>; } catch { return json({ error: "Invalid request body." }, 400); }
  const prior = await dbFirst<any>(env.DB, "SELECT * FROM group_financial_expenses WHERE id=?", [priorId]);
  if (!prior) return json({ error: "Expense not found." }, 404);
  const groupId = Number(prior.group_id), version = Number(body.expectedVersion);
  if (!await dbFirst(env.DB, "SELECT 1 FROM group_members WHERE group_id=? AND user_id=?", [groupId,user.id])) return json({error:"Group membership required."},403);
  const key = String(body.idempotencyKey ?? "").trim();
  if (key.length < 8 || key.length > 128 || !Number.isSafeInteger(version) || version < 1) return json({error:"Idempotency key and expected version are required."},400);
  const requestHash = await sha256(JSON.stringify(body));
  const replay = await dbFirst<any>(env.DB,"SELECT request_hash,result_json FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?",[groupId,user.id,key]);
  if (replay) return replay.request_hash===requestHash&&replay.result_json?json({...JSON.parse(replay.result_json),replayed:true}):json({error:"Idempotency key conflict."},409);
  if (prior.archived_at || prior.version!==version) return json({error:"Expense revision changed. Refresh and retry.",code:"STALE_EXPENSE_VERSION"},409);
  // Validate and calculate before the transaction; identity, membership and version are revalidated in it.
  const payer=parseRef(body.payer), shares=Array.isArray(body.participants)?body.participants.map((x:any)=>({...x,participant:parseRef(x.participant)})):[];
  const items=Array.isArray(body.items)?body.items.map((x:any,i:number)=>({...x,key:String(x.key??i),payer:parseRef(x.payer),consumers:Array.isArray(x.consumers)?x.consumers.map(parseRef):null})):[];
  if(!payer||shares.some((x:any)=>!x.participant)||items.some((x:any)=>!x.payer||!x.consumers||x.consumers.some((r:any)=>!r)))return json({error:"Invalid participant references."},400);
  let normalizedPayer:FinanceParticipantRef, participants:any[], normalizedItems:any[], calc:ReturnType<typeof calculateGroupFinanceExpense>;
  try {
    normalizedPayer=await normalizeRef(env,groupId,payer);
    participants=await Promise.all(shares.map(async(x:any)=>({...x,participant:await normalizeRef(env,groupId,x.participant)})));
    normalizedItems=await Promise.all(items.map(async(x:any)=>({...x,payer:await normalizeRef(env,groupId,x.payer),consumers:await Promise.all(x.consumers.map((r:FinanceParticipantRef)=>normalizeRef(env,groupId,r)))})));
    calc=calculateGroupFinanceExpense({splitMethod:body.splitMethod,totalPaise:body.totalPaise,taxPaise:body.taxPaise,tipPaise:body.tipPaise,discountPaise:body.discountPaise,participants,items:normalizedItems});
  } catch(e) { return json({error:e instanceof Error?e.message:"Invalid expense."},400); }
  const title=String(body.title??"").trim(), date=String(body.expenseDate??"");
  if(title.length<2||title.length>120||!validDate(date))return json({error:"Enter a valid title and date."},400);
  const refsMap=new Map<string,FinanceParticipantRef>();
  [normalizedPayer,...participants.map(x=>x.participant),...normalizedItems.flatMap(x=>[x.payer,...x.consumers])].forEach(r=>refsMap.set(participantKey(r),r));
  const refs=[...refsMap.values()].sort((a,b)=>participantKey(a).localeCompare(participantKey(b)));
  const refsJson=participantJson(refs), payerJson=JSON.stringify([normalizedPayer]);
  const sharesJson=JSON.stringify(calc.shares.map(s=>({participant:s.participant,owedPaise:s.owedPaise,itemSubtotalPaise:s.itemSubtotalPaise,sharedChargesPaise:s.sharedChargesPaise,shareMeta:s.shareMeta})));
  const itemsJson=JSON.stringify(normalizedItems.map((it,i)=>({key:it.key||String(i),name:it.name.trim(),unitPricePaise:it.unitPricePaise,quantity:it.quantity,totalPaise:calc.items.find(x=>x.key===it.key)?.totalPaise,category:it.category??detectItemCategory(it.name),payer:it.payer,consumers:calc.items.find(x=>x.key===it.key)?.consumerAllocations.map(c=>({participant:c.participant,allocatedPaise:c.allocatedPaise}))})));
  const attempt=crypto.randomUUID(), replacementKey=`revision:${key}`;
  const op=`group_id=? AND actor_user_id=? AND idempotency_key=? AND request_hash=? AND attempt_token=? AND operation_type='expense_edit'`;
  const output=JSON.stringify({totalPaise:calc.totalPaise,computed:calc});
  const statements:D1PreparedStatement[]=[];
  statements.push(env.DB.prepare(`INSERT INTO group_finance_write_operations(group_id,actor_user_id,idempotency_key,request_hash,attempt_token,operation_type,target_expense_id,expected_version)
    SELECT ?,?,?,?,?, 'expense_edit',?,? WHERE EXISTS(SELECT 1 FROM group_finance_write_control WHERE group_id=? AND phase='canonical' AND balances_ready=1)
    AND EXISTS(SELECT 1 FROM group_finance_backfill_state WHERE group_id=? AND status='ready')
    AND EXISTS(SELECT 1 FROM group_members WHERE group_id=? AND user_id=?)
    AND EXISTS(SELECT 1 FROM group_financial_expenses WHERE id=? AND group_id=? AND version=? AND archived_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE
      (json_extract(j.value,'$.kind')='member' AND NOT EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=? AND gm.user_id=json_extract(j.value,'$.userId'))) OR
      (json_extract(j.value,'$.kind')='guest' AND NOT EXISTS(SELECT 1 FROM guest_members g WHERE g.group_id=? AND g.id=json_extract(j.value,'$.guestMemberId') AND g.linked_user_id IS NULL)))
    ON CONFLICT(group_id,actor_user_id,idempotency_key) DO NOTHING`)
    .bind(groupId,user.id,key,requestHash,attempt,priorId,version,groupId,groupId,groupId,user.id,priorId,groupId,version,refsJson,groupId,groupId));
  // D1 batch commits no-op statements. This deliberate NOT NULL violation aborts the transaction if claim failed.
  statements.push(env.DB.prepare(`INSERT INTO group_finance_write_operations(group_id,actor_user_id,idempotency_key,request_hash,attempt_token,operation_type)
    SELECT NULL,?,?,?,?,'expense_edit' WHERE NOT EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${op})`)
    .bind(user.id,key,requestHash,attempt,groupId,user.id,key,requestHash,attempt));
  statements.push(env.DB.prepare(`INSERT OR IGNORE INTO group_financial_participants(group_id,user_id,display_name_snapshot)
    SELECT ?,u.id,u.full_name FROM json_each(?) j JOIN group_members gm ON gm.group_id=? AND gm.user_id=json_extract(j.value,'$.userId') JOIN users u ON u.id=gm.user_id WHERE json_extract(j.value,'$.kind')='member' AND EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${op})`)
    .bind(groupId,refsJson,groupId,groupId,user.id,key,requestHash,attempt));
  statements.push(env.DB.prepare(`INSERT OR IGNORE INTO group_financial_participants(group_id,guest_member_id,display_name_snapshot)
    SELECT ?,g.id,g.display_name FROM json_each(?) j JOIN guest_members g ON g.group_id=? AND g.id=json_extract(j.value,'$.guestMemberId') AND g.linked_user_id IS NULL WHERE json_extract(j.value,'$.kind')='guest' AND EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${op})`)
    .bind(groupId,refsJson,groupId,groupId,user.id,key,requestHash,attempt));
  statements.push(env.DB.prepare(`UPDATE group_financial_expenses SET archived_at=datetime('now'),archived_by_user_id=?,archive_reason='Replaced by a newer revision',version=version+1,updated_at=datetime('now')
    WHERE id=? AND group_id=? AND version=? AND archived_at IS NULL AND EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${op})`)
    .bind(user.id,priorId,groupId,version,groupId,user.id,key,requestHash,attempt));
  statements.push(env.DB.prepare(`INSERT INTO group_financial_expenses(group_id,paid_by_participant_id,created_by_user_id,title,description,notes,category,split_method,subtotal_paise,tax_paise,tip_paise,discount_paise,total_paise,currency,expense_date,receipt_data_url,idempotency_key,request_hash)
    SELECT ?,p.id,?,?,?,?,?,?,?,?,?,?,?,'INR',?,?,?,? FROM json_each(?) j JOIN group_financial_participants p ON p.group_id=? AND ((json_extract(j.value,'$.kind')='member' AND p.user_id=json_extract(j.value,'$.userId')) OR (json_extract(j.value,'$.kind')='guest' AND p.guest_member_id=json_extract(j.value,'$.guestMemberId')))
    WHERE EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${op})`)
    .bind(groupId,user.id,title,String(body.description??'').trim(),String(body.notes??'').trim(),String(body.category??'Other'),body.splitMethod,calc.subtotalPaise,calc.taxPaise,calc.tipPaise,calc.discountPaise,calc.totalPaise,date,body.receiptDataUrl??null,replacementKey,requestHash,payerJson,groupId,groupId,user.id,key,requestHash,attempt));
  const replacement=`SELECT id FROM group_financial_expenses WHERE group_id=? AND created_by_user_id=? AND idempotency_key=?`;
  statements.push(env.DB.prepare(`INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise,item_subtotal_paise,shared_charges_paise,share_meta)
    SELECT ?,e.id,p.id,json_extract(s.value,'$.owedPaise'),json_extract(s.value,'$.itemSubtotalPaise'),json_extract(s.value,'$.sharedChargesPaise'),json_extract(s.value,'$.shareMeta') FROM json_each(?) s JOIN group_financial_expenses e ON e.id IN (${replacement}) JOIN group_financial_participants p ON p.group_id=e.group_id AND ((json_extract(s.value,'$.participant.kind')='member' AND p.user_id=json_extract(s.value,'$.participant.userId')) OR (json_extract(s.value,'$.participant.kind')='guest' AND p.guest_member_id=json_extract(s.value,'$.participant.guestMemberId'))) WHERE EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${op})`)
    .bind(groupId,sharesJson,groupId,user.id,replacementKey,groupId,user.id,key,requestHash,attempt));
  statements.push(env.DB.prepare(`INSERT INTO group_financial_expense_items(group_id,expense_id,client_key,name,unit_price_paise,quantity,total_paise,category)
    SELECT ?,e.id,json_extract(i.value,'$.key'),json_extract(i.value,'$.name'),json_extract(i.value,'$.unitPricePaise'),json_extract(i.value,'$.quantity'),json_extract(i.value,'$.totalPaise'),json_extract(i.value,'$.category') FROM json_each(?) i JOIN group_financial_expenses e ON e.id IN (${replacement}) WHERE EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${op})`)
    .bind(groupId,itemsJson,groupId,user.id,replacementKey,groupId,user.id,key,requestHash,attempt));
  statements.push(env.DB.prepare(`INSERT INTO group_financial_item_payers(group_id,item_id,payer_participant_id)
    SELECT ?,i.id,p.id FROM json_each(?) x JOIN group_financial_expenses e ON e.id IN (${replacement}) JOIN group_financial_expense_items i ON i.expense_id=e.id AND i.client_key=json_extract(x.value,'$.key') JOIN group_financial_participants p ON p.group_id=e.group_id AND ((json_extract(x.value,'$.payer.kind')='member' AND p.user_id=json_extract(x.value,'$.payer.userId')) OR (json_extract(x.value,'$.payer.kind')='guest' AND p.guest_member_id=json_extract(x.value,'$.payer.guestMemberId'))) WHERE EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${op})`)
    .bind(groupId,itemsJson,groupId,user.id,replacementKey,groupId,user.id,key,requestHash,attempt));
  statements.push(env.DB.prepare(`INSERT INTO group_financial_item_consumers(group_id,item_id,participant_id,share_weight,allocated_paise,allocation_status)
    SELECT ?,i.id,p.id,1,json_extract(c.value,'$.allocatedPaise'),'recorded' FROM json_each(?) x JOIN group_financial_expenses e ON e.id IN (${replacement}) JOIN group_financial_expense_items i ON i.expense_id=e.id AND i.client_key=json_extract(x.value,'$.key') JOIN json_each(x.value,'$.consumers') c JOIN group_financial_participants p ON p.group_id=e.group_id AND ((json_extract(c.value,'$.participant.kind')='member' AND p.user_id=json_extract(c.value,'$.participant.userId')) OR (json_extract(c.value,'$.participant.kind')='guest' AND p.guest_member_id=json_extract(c.value,'$.participant.guestMemberId'))) WHERE EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${op})`)
    .bind(groupId,itemsJson,groupId,user.id,replacementKey,groupId,user.id,key,requestHash,attempt));
  statements.push(env.DB.prepare(`INSERT INTO group_financial_expense_revisions(group_id,prior_expense_id,replacement_expense_id,operation_id,actor_user_id)
    SELECT ?,?,?,id,? FROM group_finance_write_operations WHERE ${op}`)
    .bind(groupId,priorId,0,user.id,groupId,user.id,key,requestHash,attempt));
  // Replace the placeholder id used above with the inserted replacement via a follow-up delete/insert is unsafe; use a single SELECT-based revision insert instead.
  statements.pop();
  statements.push(env.DB.prepare(`INSERT INTO group_financial_expense_revisions(group_id,prior_expense_id,replacement_expense_id,operation_id,actor_user_id)
    SELECT ?,?,e.id,o.id,? FROM group_finance_write_operations o JOIN group_financial_expenses e ON e.group_id=o.group_id AND e.created_by_user_id=o.actor_user_id AND e.idempotency_key=?
    WHERE o.group_id=? AND o.actor_user_id=? AND o.idempotency_key=? AND o.request_hash=? AND o.attempt_token=? AND o.operation_type='expense_edit'`)
    .bind(groupId,priorId,user.id,replacementKey,groupId,user.id,key,requestHash,attempt));
  statements.push(env.DB.prepare(`INSERT INTO activity_logs(group_id,user_id,action,entity_type,entity_id,summary) SELECT ?,?,'expense_replaced','finance_expense',id,? FROM group_financial_expenses WHERE group_id=? AND created_by_user_id=? AND idempotency_key=?`)
    .bind(groupId,user.id,`Replaced expense "${prior.title}" with revision ${version+1}`,groupId,user.id,replacementKey));
  statements.push(env.DB.prepare(`UPDATE group_finance_write_operations SET resulting_expense_id=(SELECT id FROM group_financial_expenses WHERE group_id=? AND created_by_user_id=? AND idempotency_key=?),
    result_json=(SELECT json_object('expenseId','finance:'||id,'version',?,'computed',json(?)) FROM group_financial_expenses WHERE group_id=? AND created_by_user_id=? AND idempotency_key=?) WHERE ${op}`)
    .bind(groupId,user.id,replacementKey,version+1,JSON.stringify(calc),groupId,user.id,replacementKey,groupId,user.id,key,requestHash,attempt));
  try { await env.DB.batch(statements); }
  catch {
    const result=await dbFirst<any>(env.DB,"SELECT request_hash,result_json FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?",[groupId,user.id,key]);
    if(result?.request_hash===requestHash&&result.result_json)return json({...JSON.parse(result.result_json),replayed:true});
    return json({error:result?"Idempotency key conflict.":"Replacement failed; the prior revision is unchanged. Retry with the same key.",code:"EXPENSE_EDIT_RETRY"},409);
  }
  const saved=await dbFirst<any>(env.DB,"SELECT resulting_expense_id,result_json FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=? AND attempt_token=?",[groupId,user.id,key,attempt]);
  return saved?.result_json?json(JSON.parse(saved.result_json),201):json({error:"Replacement was not committed.",code:"EXPENSE_EDIT_RETRY"},409);
}

async function previewCanonicalExpenseImpact(request:Request,env:FinanceEnv,expenseId:number):Promise<Response>{
  const user=await authenticatedUser(request,env);if(!user)return json({error:"Authentication required."},401);
  let body:Record<string,any>;try{body=await request.json() as Record<string,any>;}catch{return json({error:"Invalid preview request."},400);}
  const prior=await dbFirst<any>(env.DB,"SELECT * FROM group_financial_expenses WHERE id=?",[expenseId]);
  if(!prior)return json({error:"Expense not found."},404);
  const groupId=Number(prior.group_id);
  if(!await dbFirst(env.DB,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=?",[groupId,user.id]))return json({error:"Group membership required."},403);
  const ready=await dbFirst(env.DB,`SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
    WHERE c.group_id=? AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready'`,[groupId]);
  if(!ready)return json({error:"Canonical finance is not ready for this group.",code:"CANONICAL_FINANCE_NOT_READY"},409);
  const expectedVersion=Number(body.expectedVersion),mode=String(body.mode??"");
  if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1||!(["replace","archive"] as string[]).includes(mode))return json({error:"A current version and replace/archive mode are required."},400);
  if(prior.archived_at||Number(prior.version)!==expectedVersion)return json({error:"Expense revision changed. Refresh before previewing.",code:"STALE_EXPENSE_VERSION"},409);
  try{
    const finance=await readCanonicalGroupFinance(env.DB,groupId,true),current=finance.expenses.find((row:any)=>row.canonicalId===expenseId);
    if(!current)return json({error:"Expense not found."},404);
    const refForId=async(id:number):Promise<FinanceParticipantRef>=>{
      const row=await dbFirst<any>(env.DB,`SELECT COALESCE(root.user_id,p.user_id) user_id,
        CASE WHEN COALESCE(root.user_id,p.user_id) IS NULL THEN COALESCE(root.guest_member_id,p.guest_member_id) END guest_member_id
        FROM group_financial_participants p LEFT JOIN group_financial_participants root ON root.id=p.canonical_participant_id WHERE p.group_id=? AND p.id=?`,[groupId,id]);
      if(!row)throw new Error("Historical participant identity is missing.");
      return row.user_id!==null?{kind:"member",userId:Number(row.user_id)}:{kind:"guest",guestMemberId:Number(row.guest_member_id)};
    };
    const previous=expenseContributions({totalPaise:Number(current.total_paise),payer:await refForId(Number(current.paid_by_participant_id)),
      itemPayers:await Promise.all((current.items??[]).filter((item:any)=>item.payer).map(async(item:any)=>({payer:await refForId(Number(item.payer.payer_participant_id)),amountPaise:Number(item.total_paise)}))),
      shares:await Promise.all((current.shares??[]).map(async(share:any)=>({participant:await refForId(Number(share.participant_id)),owedPaise:Number(share.owed_paise)})))});
    let replacement:ExpenseContribution[]=[];let replacementTotal=0;
    if(mode==="replace"){
      const payer=parseRef(body.payer),rows=Array.isArray(body.participants)?body.participants.map((row:any)=>({...row,participant:parseRef(row.participant)})):[];
      const items=Array.isArray(body.items)?body.items.map((item:any,index:number)=>({...item,key:String(item.key??index),payer:parseRef(item.payer),consumers:Array.isArray(item.consumers)?item.consumers.map(parseRef):null})):[];
      if(!payer||rows.length>200||items.length>200||rows.some((row:any)=>!row.participant)||items.some((item:any)=>!item.payer||!item.consumers||item.consumers.some((ref:any)=>!ref)))return json({error:"Invalid expense participants or too many items."},400);
      const normalizedPayer=await normalizeRef(env,groupId,payer),participants=await Promise.all(rows.map(async(row:any)=>({...row,participant:await normalizeRef(env,groupId,row.participant)})));
      const normalizedItems=await Promise.all(items.map(async(item:any)=>({...item,payer:await normalizeRef(env,groupId,item.payer),consumers:await Promise.all(item.consumers.map((ref:FinanceParticipantRef)=>normalizeRef(env,groupId,ref)))})));
      const calculation=calculateGroupFinanceExpense({splitMethod:body.splitMethod,totalPaise:body.totalPaise,taxPaise:body.taxPaise,tipPaise:body.tipPaise,discountPaise:body.discountPaise,participants,items:normalizedItems});
      const title=String(body.title??"").trim(),date=String(body.expenseDate??"");
      if(title.length<2||title.length>120||!validDate(date)||calculation.totalPaise<=0)return json({error:"Enter a valid title, date and positive expense total."},400);
      replacementTotal=calculation.totalPaise;
      const itemPayers=normalizedItems.map((item:any)=>({payer:item.payer,amountPaise:Number(calculation.items.find(row=>row.key===item.key)?.totalPaise??0)}));
      replacement=expenseContributions({totalPaise:calculation.totalPaise,payer:normalizedPayer,itemPayers,
        shares:calculation.shares.map(row=>({participant:row.participant,owedPaise:row.owedPaise}))});
    }
    const preview=previewExpenseBalanceImpact({members:finance.members as any,totalExpenditurePaise:finance.totalExpenditurePaise,previousTotalPaise:Number(current.total_paise),previous,replacementTotalPaise:replacementTotal,replacement});
    return json({expenseId:`finance:${expenseId}`,expectedVersion,mode,preview});
  }catch(error){return json({error:error instanceof Error?error.message:"Balance impact could not be calculated."},400);}
}

async function canonicalSettlementCreate(request: Request, env: FinanceEnv, groupId: number): Promise<Response> {
  const user = await authenticatedUser(request, env);
  if (!user) return json({ error: "Authentication required." }, 401);
  let body: Record<string, any>;
  try { body = await request.json() as Record<string, any>; } catch { return json({ error: "Invalid JSON body." }, 400); }
  const payerRef = parseRef(body.payer), receiverRef = parseRef(body.receiver);
  const amount = Number(body.amountPaise);
  const key = String(body.idempotencyKey ?? "").trim();
  if (!Number.isSafeInteger(groupId) || groupId < 1 || !payerRef || !receiverRef || !Number.isSafeInteger(amount) || amount < 1 || key.length < 8 || key.length > 128) {
    return json({ error: "A valid group, typed participants, positive paise amount and idempotency key are required." }, 400);
  }
  const payerId = await settlementParticipantId(env, groupId, payerRef);
  const receiverId = await settlementParticipantId(env, groupId, receiverRef);
  if (!payerId || !receiverId) return json({ error: "Both participants must have canonical identities in this group." }, 400);
  if (payerId === receiverId) return json({ error: "Payer and recipient must be different participants." }, 400);
  const method = String(body.paymentMethod ?? "UPI").trim().slice(0, 40) || "UPI";
  const notes = String(body.notes ?? "").trim().slice(0, 500);
  const requestHash = await sha256(JSON.stringify({ groupId, payerId, receiverId, amount, method, notes }));
  const attempt = crypto.randomUUID();
  const paymentReference = settlementReference(groupId, attempt);
  const recipient = await dbFirst<{ display_name_snapshot: string; recipient_name: string; upi_id: string | null }>(env.DB,
    `SELECT p.display_name_snapshot,COALESCE(u.full_name,linked.full_name,p.display_name_snapshot) AS recipient_name,COALESCE(u.upi_id,linked.upi_id) AS upi_id
     FROM group_financial_participants p
     LEFT JOIN users u ON u.id=p.user_id
     LEFT JOIN guest_members g ON g.id=p.guest_member_id
     LEFT JOIN users linked ON linked.id=g.linked_user_id
     WHERE p.group_id=? AND p.id=?`, [groupId, receiverId]);
  if (!recipient) return json({ error: "Recipient identity was not found in this group." }, 400);
  const upiUri = buildDirectUpiUri({ upiId: recipient.upi_id, recipientName: recipient.recipient_name, amountPaise: amount, reference: paymentReference });
  const claimSql = `WITH ${SETTLEMENT_BALANCE_CTES}
    INSERT INTO group_finance_write_operations(group_id,actor_user_id,idempotency_key,request_hash,attempt_token,operation_type)
    SELECT a.group_id,?,?,?,?,'settlement_create' FROM args a
    WHERE EXISTS(SELECT 1 FROM group_finance_write_control c WHERE c.group_id=a.group_id AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1)
      AND EXISTS(SELECT 1 FROM group_finance_backfill_state b WHERE b.group_id=a.group_id AND b.status='ready')
      AND EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=a.group_id AND gm.user_id=?)
      AND EXISTS(SELECT 1 FROM group_financial_participants p WHERE p.group_id=a.group_id AND p.id=a.payer_id)
      AND EXISTS(SELECT 1 FROM group_financial_participants p WHERE p.group_id=a.group_id AND p.id=a.receiver_id)
      AND a.payer_id<>a.receiver_id AND a.amount_paise<=${SETTLEMENT_AVAILABLE_PAISE}
      AND (EXISTS(
        SELECT 1 FROM group_financial_participants actor_p JOIN roots actor_r ON actor_r.id=actor_p.id
        WHERE actor_p.group_id=a.group_id AND actor_p.user_id=? AND actor_r.root_id IN
          (SELECT root_id FROM roots WHERE id IN (a.payer_id,a.receiver_id))
      ) OR (
        EXISTS(SELECT 1 FROM group_financial_participants p JOIN guest_members g ON g.id=p.guest_member_id
          WHERE p.group_id=a.group_id AND p.id=a.payer_id AND g.linked_user_id IS NULL)
        AND EXISTS(SELECT 1 FROM group_financial_participants p JOIN guest_members g ON g.id=p.guest_member_id
          WHERE p.group_id=a.group_id AND p.id=a.receiver_id AND g.linked_user_id IS NULL)
        AND EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=a.group_id AND gm.user_id=? AND gm.role='admin')
      ))
    ON CONFLICT(group_id,actor_user_id,idempotency_key) DO NOTHING`;
  const createSql = `WITH args(group_id,payer_id,receiver_id,amount_paise) AS (VALUES(?,?,?,?))
    INSERT INTO group_financial_settlements(group_id,payer_participant_id,receiver_participant_id,amount_paise,payment_method,payment_channel,
      reference_code,status,created_by_user_id,idempotency_key,notes,recipient_name_snapshot,recipient_upi_id_snapshot)
    SELECT a.group_id,a.payer_id,a.receiver_id,a.amount_paise,?,'outside_manual',?,'pending',?,?,?, ?,?
    FROM args a WHERE EXISTS(SELECT 1 FROM group_finance_write_operations o WHERE o.group_id=a.group_id AND o.actor_user_id=? AND o.idempotency_key=? AND o.request_hash=? AND o.attempt_token=?)`;
  const eventKey = `settlement-created:${groupId}:${user.id}:${key}`;
  const eventSql = `INSERT INTO group_financial_settlement_events(group_id,settlement_id,event_type,event_key,actor_user_id,payment_reference,payment_method)
    SELECT ?,COALESCE((SELECT id FROM group_financial_settlements WHERE group_id=? AND created_by_user_id=? AND idempotency_key=?),0),
      'created',?,?,?,? WHERE EXISTS(SELECT 1 FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=? AND request_hash=? AND attempt_token=?)`;
  const resultSql = `UPDATE group_finance_write_operations SET result_json=json_object(
      'settlementId',(SELECT id FROM group_financial_settlements WHERE group_id=? AND created_by_user_id=? AND idempotency_key=?),
      'status','pending','paymentReference',?,'upiUri',?,'amountPaise',?,'recipientName',?,'recipientUpiId',?)
    WHERE group_id=? AND actor_user_id=? AND idempotency_key=? AND request_hash=? AND attempt_token=?`;
  try {
    await env.DB.batch([
      env.DB.prepare(claimSql).bind(groupId,payerId,receiverId,amount,user.id,key,requestHash,attempt,user.id,user.id,user.id),
      env.DB.prepare(createSql).bind(groupId,payerId,receiverId,amount,method,paymentReference,user.id,key,notes,recipient.recipient_name,recipient.upi_id,user.id,key,requestHash,attempt),
      env.DB.prepare(eventSql).bind(groupId,groupId,user.id,key,eventKey,user.id,paymentReference,method,groupId,user.id,key,requestHash,attempt),
      env.DB.prepare(resultSql).bind(groupId,user.id,key,paymentReference,upiUri,amount,recipient.recipient_name,recipient.upi_id,groupId,user.id,key,requestHash,attempt),
    ]);
  } catch {
    const prior = await dbFirst<any>(env.DB,"SELECT request_hash,result_json FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?",[groupId,user.id,key]);
    if (prior?.request_hash === requestHash && prior.result_json) return json({ ...JSON.parse(prior.result_json), replayed: true });
    if (prior) return json({ error: "This settlement idempotency key conflicts with a prior request." },409);
    return json({ error: "Settlement was not created. The amount may exceed the current outstanding balance or the group is not ready." },409);
  }
  const result = await dbFirst<any>(env.DB,"SELECT request_hash,result_json,attempt_token FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?",[groupId,user.id,key]);
  if (result?.request_hash === requestHash && result.result_json) return json(result.attempt_token===attempt?JSON.parse(result.result_json):{...JSON.parse(result.result_json),replayed:true},result.attempt_token===attempt?201:200);
  if (result) return json({ error: "This settlement idempotency key conflicts with a prior request." },409);
  return json({ error: "Settlement was not created because the group state or outstanding amount changed." },409);
}

async function settlementParticipantId(env: FinanceEnv, groupId: number, ref: FinanceParticipantRef): Promise<number | null> {
  const sql = ref.kind === "member"
    ? "SELECT id FROM group_financial_participants WHERE group_id=? AND user_id=?"
    : "SELECT id FROM group_financial_participants WHERE group_id=? AND guest_member_id=?";
  const row = await dbFirst<{ id: number }>(env.DB,sql,[groupId,ref.kind === "member" ? ref.userId : ref.guestMemberId]);
  return row?.id ?? null;
}

/** Registered members can read typed identities; this endpoint never grants guests write access. */
export async function handleGroupFinance(request: Request, env: FinanceEnv): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if(path==="/api/group-finance/overview"&&request.method==="GET"){
    const user=await authenticatedUser(request,env);if(!user)return json({error:"Authentication required."},401);
    const groups=await dbAll<any>(env.DB,`SELECT g.id,g.name,g.category,g.cover_color FROM groups g JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=?
      JOIN group_finance_write_control c ON c.group_id=g.id AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1
      JOIN group_finance_backfill_state b ON b.group_id=g.id AND b.status='ready' WHERE g.is_archived=0 ORDER BY g.id`,[user.id]);
    const groupSummaries:any[]=[],suggestedTransfers:any[]=[];let totalIOwePaise=0,totalOwedToMePaise=0,totalGroupExpenditurePaise=0,myTotalContributionsPaise=0,confirmedSettledPaise=0;
    try{for(const group of groups){const finance=await readCanonicalGroupFinance(env.DB,group.id);const me=finance.members.find((member:any)=>member.userId===user.id);const myNet=me?.netPaise??0;
      if(myNet<0)totalIOwePaise+=-myNet;if(myNet>0)totalOwedToMePaise+=myNet;totalGroupExpenditurePaise+=finance.totalExpenditurePaise;myTotalContributionsPaise+=me?.paidPaise??0;confirmedSettledPaise+=finance.confirmedSettledPaise;
      groupSummaries.push({groupId:group.id,groupName:group.name,category:group.category,coverColor:group.cover_color,...finance});
      for(const transfer of finance.transfers)if(transfer.from.userId===user.id||transfer.to.userId===user.id)suggestedTransfers.push({groupId:group.id,groupName:group.name,...transfer});
    }}catch(error){return json({error:error instanceof Error?error.message:"Canonical financial reconciliation failed."},500);}
    return json({summary:{totalIOwePaise,totalOwedToMePaise,netBalancePaise:totalOwedToMePaise-totalIOwePaise,totalGroupExpenditurePaise,myTotalContributionsPaise,confirmedSettledPaise},groupSummaries,suggestedTransfers});
  }
  if(path==="/api/group-finance/expenses"&&request.method==="GET"){
    const user=await authenticatedUser(request,env);if(!user)return json({error:"Authentication required."},401);
    const url=new URL(request.url),requested=url.searchParams.has("groupId")?Number(url.searchParams.get("groupId")):null;
    if(requested!==null){const member=await dbFirst<any>(env.DB,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=?",[requested,user.id]);if(!member)return json({error:"Group membership required."},403);}
    const groups=requested!==null?[{id:requested}]:await dbAll<any>(env.DB,`SELECT g.id FROM groups g JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=?
      JOIN group_finance_write_control c ON c.group_id=g.id AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1
      JOIN group_finance_backfill_state b ON b.group_id=g.id AND b.status='ready' WHERE g.is_archived=0 ORDER BY g.id`,[user.id]);
    const expenses:any[]=[];
    try{for(const group of groups){const ready=await dbFirst<any>(env.DB,`SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
        WHERE c.group_id=? AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready'`,[group.id]);
      if(!ready)continue;const finance=await readCanonicalGroupFinance(env.DB,group.id,true);const groupRow=await dbFirst<any>(env.DB,"SELECT name FROM groups WHERE id=?",[group.id]);
      expenses.push(...finance.expenses.map((expense:any)=>({...expense,groupId:group.id,groupName:groupRow?.name??""})));}}
    catch(error){return json({error:error instanceof Error?error.message:"Canonical expense history could not be read."},500);}
    return json({expenses});
  }
  const readExpenseMatch=path.match(/^\/api\/group-finance\/expenses\/(\d+)$/);
  if(readExpenseMatch&&request.method==="GET"){
    const id=Number(readExpenseMatch[1]);const user=await authenticatedUser(request,env);if(!user)return json({error:"Authentication required."},401);
    if(!Number.isSafeInteger(id)||id<=0)return json({error:"Invalid canonical expense."},400);
    const row=await dbFirst<any>(env.DB,"SELECT group_id FROM group_financial_expenses WHERE id=?",[id]);if(!row)return json({error:"Canonical expense not found."},404);
    const member=await dbFirst<any>(env.DB,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=?",[row.group_id,user.id]);if(!member)return json({error:"Group membership required."},403);
    const ready=await dbFirst<any>(env.DB,`SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
      WHERE c.group_id=? AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready'`,[row.group_id]);
    if(!ready)return json({error:"Canonical expense readers are not ready for this group.",code:"CANONICAL_FINANCE_NOT_READY"},409);
    try{const finance=await readCanonicalGroupFinance(env.DB,row.group_id,true);const expense=finance.expenses.find((item:any)=>item.canonicalId===id);return expense?json({expense}):json({error:"Canonical expense not found."},404);}
    catch(error){return json({error:error instanceof Error?error.message:"Canonical expense could not be read."},500);}
  }
  const settlementCreateMatch=path.match(/^\/api\/group-finance\/groups\/(\d+)\/settlements$/);
  if(settlementCreateMatch&&request.method==="POST")return canonicalSettlementCreate(request,env,Number(settlementCreateMatch[1]));
  const settlementReportMatch=path.match(/^\/api\/group-finance\/settlements\/(\d+)\/report$/);
  if(settlementReportMatch&&request.method==="POST")return canonicalSettlementReport(request,env,Number(settlementReportMatch[1]));
  const settlementConfirmMatch=path.match(/^\/api\/group-finance\/settlements\/(\d+)\/confirm$/);
  if(settlementConfirmMatch&&request.method==="POST")return canonicalSettlementConfirm(request,env,Number(settlementConfirmMatch[1]));
  const impactMatch=path.match(/^\/api\/group-finance\/expenses\/(\d+)\/impact-preview$/);
  if(impactMatch&&request.method==="POST")return previewCanonicalExpenseImpact(request,env,Number(impactMatch[1]));
  if (path === "/api/group-finance/expenses" && request.method === "POST") return createExpense(request, env);
  const replacementMatch=path.match(/^\/api\/group-finance\/expenses\/(\d+)$/);
  if(replacementMatch&&request.method==="PUT")return replaceCanonicalExpense(request,env,Number(replacementMatch[1]));
  const expenseMatch = path.match(/^\/api\/group-finance\/expenses\/(\d+)$/);
  if (expenseMatch && request.method === "DELETE") {
    const expenseId = Number(expenseMatch[1]);
    if (!Number.isSafeInteger(expenseId) || expenseId <= 0) return json({ error: "Invalid expense." }, 400);
    return archiveCanonicalExpense(request, env, expenseId);
  }
  const replaceMatch=path.match(/^\/api\/group-finance\/expenses\/(\d+)$/);
  if(replaceMatch&&request.method==="PUT")return replaceCanonicalExpense(request,env,Number(replaceMatch[1]));
  const match = path.match(/^\/api\/group-finance\/groups\/(\d+)\/participants$/);
  const summaryMatch=path.match(/^\/api\/group-finance\/groups\/(\d+)\/summary$/);
  if(summaryMatch&&request.method==="GET"){
    const groupId=Number(summaryMatch[1]);const user=await authenticatedUser(request,env);if(!user)return json({error:"Authentication required."},401);
    if(!Number.isSafeInteger(groupId)||groupId<=0)return json({error:"Invalid group."},400);
    const member=await dbFirst<any>(env.DB,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=?",[groupId,user.id]);if(!member)return json({error:"Group membership required."},403);
    const ready=await dbFirst<any>(env.DB,`SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
      WHERE c.group_id=? AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready'`,[groupId]);
    if(!ready)return json({error:"Canonical balance readers are not enabled for this group.",code:"CANONICAL_FINANCE_NOT_READY"},409);
    try{return json(await readCanonicalGroupFinance(env.DB,groupId));}catch(error){return json({error:error instanceof Error?error.message:"Canonical financial reconciliation failed."},500);}
  }
  if (!match || request.method !== "GET") return null;
  const groupId = Number(match[1]);
  if (!Number.isSafeInteger(groupId) || groupId <= 0) return json({ error: "Invalid group." }, 400);
  const user = await authenticatedUser(request, env);
  if (!user) return json({ error: "Authentication required." }, 401);
  const membership = await dbFirst<{ role: string }>(env.DB,
    "SELECT role FROM group_members WHERE group_id=? AND user_id=?", [groupId, user.id]);
  if (!membership) return json({ error: "Group membership required." }, 403);

  const members = await dbAll<{ user_id: number; full_name: string; role: string; joined_at: string }>(env.DB,
    `SELECT u.id AS user_id,u.full_name,gm.role,gm.joined_at FROM group_members gm
     JOIN users u ON u.id=gm.user_id WHERE gm.group_id=? ORDER BY gm.joined_at,u.id`, [groupId]);
  const guests = await dbAll<{ id: number; display_name: string; joined_at: string }>(env.DB,
    `SELECT id,display_name,joined_at FROM guest_members
     WHERE group_id=? AND linked_user_id IS NULL ORDER BY joined_at,id`, [groupId]);
  return json({ participants: [
    ...members.map(row => ({ ref: { kind: "member" as const, userId: row.user_id }, name: row.full_name, role: row.role, joinedAt: row.joined_at })),
    ...guests.map(row => ({ ref: { kind: "guest" as const, guestMemberId: row.id }, name: row.display_name, role: "guest", readOnly: true, joinedAt: row.joined_at })),
  ] });
}
