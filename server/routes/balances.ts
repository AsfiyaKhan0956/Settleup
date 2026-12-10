import { Router } from 'express';
import QRCode from 'qrcode';
import { db } from '../db.ts';
import { computeGroupBalances, getMembership, requireAuth, type AuthedRequest } from '../middleware.ts';
import { formatINR } from '../math.ts';
import { assertLegacyFinanceWritable } from '../financeWriteControl.ts';
import { createHash } from 'node:crypto';
import { readCanonicalGroupFinance } from '../groupFinanceRead.ts';

export const balancesRouter = Router();

balancesRouter.get('/overview', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;

  const userGroups = db
    .prepare(`
      SELECT g.id, g.name, g.category, g.cover_color, gm.role AS my_role
      FROM groups g
      JOIN group_members gm ON gm.group_id = g.id
      WHERE gm.user_id = ? AND g.is_archived = 0
    `)
    .all(userId) as Array<{ id: number; name: string; category: string; cover_color: string; my_role: string }>;

  let totalIOwePaise = 0;
  let totalOwedToMePaise = 0;
  let totalGroupExpenditurePaise = 0;
  let myTotalContributionsPaise = 0;

  const groupSummaries = [];
  const suggestedTransfers: Array<{
    groupId: number;
    groupName: string;
    fromUserId: number | null;
    fromGuestMemberId?: number | null;
    fromName: string;
    toUserId: number | null;
    toGuestMemberId?: number | null;
    toName: string;
    toUpiId: string | null;
    amountPaise: number;
    payer?: any;
    receiver?: any;
  }> = [];
  const canonicalGroups = new Map<number, ReturnType<typeof readCanonicalGroupFinance>>();

  for (const g of userGroups) {
    const ready=db.prepare(`SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
      WHERE c.group_id=? AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready'`).get(g.id);
    const finance=ready?readCanonicalGroupFinance(g.id):null;
    if(finance)canonicalGroups.set(g.id,finance);
    const { members, transfers, totalExpenditurePaise, confirmedSettledPaise } = finance
      ? {members:finance.members,transfers:finance.transfers.map((t:any)=>({fromUserId:t.from.userId,fromGuestMemberId:t.from.guestMemberId,fromName:t.from.name,
        toUserId:t.to.userId,toGuestMemberId:t.to.guestMemberId,toName:t.to.name,toUpiId:t.to.upiId??null,amountPaise:t.amountPaise,payer:t.from,receiver:t.to,canonical:true})),
        totalExpenditurePaise:finance.totalExpenditurePaise,confirmedSettledPaise:finance.confirmedSettledPaise}
      : computeGroupBalances(g.id);
    const me = members.find((m) => m.userId === userId);
    const myNet = me?.netPaise ?? 0;

    if (myNet < 0) totalIOwePaise += Math.abs(myNet);
    if (myNet > 0) totalOwedToMePaise += myNet;
    totalGroupExpenditurePaise += totalExpenditurePaise;
    myTotalContributionsPaise += me?.paidPaise ?? 0;

    groupSummaries.push({
      groupId: g.id,
      groupName: g.name,
      category: g.category,
      coverColor: g.cover_color,
      canonical: Boolean(finance),
      myRole: g.my_role,
      totalExpenditurePaise,
      confirmedSettledPaise,
      myPaidPaise: me?.paidPaise ?? 0,
      myOwedPaise: me?.owedPaise ?? 0,
      myNetPaise: myNet,
      members,
      transfers,
    });

    for (const t of transfers) {
      if (t.fromUserId === userId || t.toUserId === userId) {
        suggestedTransfers.push({
          groupId: g.id,
          groupName: g.name,
          ...t,
        });
      }
    }
  }

  const settlements = db
    .prepare(`
      SELECT s.*, g.name AS group_name, p.full_name AS payer_name, r.full_name AS receiver_name,
             r.upi_id AS receiver_upi_id
      FROM settlements s
      JOIN groups g ON g.id = s.group_id
      JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = ?
      JOIN users p ON p.id = s.payer_user_id
      JOIN users r ON r.id = s.receiver_user_id
      WHERE NOT EXISTS(SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
        WHERE c.group_id=s.group_id AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready')
      ORDER BY s.created_at DESC, s.id DESC
    `)
    .all(userId) as Array<{
    id: number;
    group_id: number;
    group_name: string;
    payer_user_id: number;
    payer_name: string;
    receiver_user_id: number;
    receiver_name: string;
    receiver_upi_id: string | null;
    amount_paise: number;
    payment_method: string;
    reference_code: string;
    status: string;
    notes: string;
    created_at: string;
    confirmed_at: string | null;
  }>;
  for(const [groupId,finance] of canonicalGroups){
    const groupRow=userGroups.find(group=>group.id===groupId);
    const groupName=groupRow?.name??'';
    for(const settlement of finance.settlements){
      const stored=settlement as any;
      settlements.push({id:settlement.canonicalId,group_id:groupId,group_name:groupName,payer_user_id:settlement.payer.userId,payer_guest_member_id:settlement.payer.guestMemberId,
        payer_name:settlement.payerName,receiver_user_id:settlement.receiver.userId,receiver_guest_member_id:settlement.receiver.guestMemberId,receiver_name:settlement.receiverName,
        receiver_upi_id:stored.recipient_upi_id_snapshot??null,amount_paise:settlement.amount_paise,payment_method:stored.payment_method,
        reference_code:stored.reference_code??stored.legacyDetails?.source_legacy_reference_code??'',upi_uri:stored.legacyDetails?.source_legacy_upi_uri??'',
        status:settlement.status,notes:stored.notes??'',created_at:stored.created_at,confirmed_at:stored.confirmed_at??stored.legacyDetails?.source_legacy_confirmed_at??null,
        confirmationProvenance:settlement.confirmationProvenance,canonical:true,
        canAdminVerify:groupRow?.my_role==='admin'&&settlement.payer.guestMemberId!=null&&settlement.receiver.guestMemberId!=null} as any);
    }
  }

  const pendingSettlementsCount = settlements.filter(
    (s) => s.status !== 'confirmed' && (s.payer_user_id === userId || s.receiver_user_id === userId)
  ).length;

  res.json({
    summary: {
      totalIOwePaise,
      totalOwedToMePaise,
      netBalancePaise: totalOwedToMePaise - totalIOwePaise,
      totalGroupExpenditurePaise,
      myTotalContributionsPaise,
      pendingSettlementsCount,
    },
    groupSummaries,
    suggestedTransfers,
    settlements,
  });
});

balancesRouter.post('/upi-qr', requireAuth, async (req: AuthedRequest, res) => {
  const { groupId, receiverUserId, amountPaise, note } = req.body as {
    groupId?: number;
    receiverUserId?: number;
    amountPaise?: number;
    note?: string;
  };

  const gId = Number(groupId);
  const rId = Number(receiverUserId);
  const amt = Math.round(Number(amountPaise ?? 0));

  if (!getMembership(gId, req.user!.id) || !getMembership(gId, rId)) {
    res.status(403).json({ error: 'Both payer and receiver must belong to the group.' });
    return;
  }

  const writeControl=db.prepare("SELECT phase,settlement_mode FROM group_finance_write_control WHERE group_id=?")
    .get(gId) as {phase:string;settlement_mode:string}|undefined;
  if(writeControl?.phase!=="legacy"||writeControl.settlement_mode!=="legacy"){
    res.status(409).json({error:"This group's settlement path is not in legacy mode; use its coordinated settlement flow."});
    return;
  }

  if (amt <= 0) {
    res.status(400).json({ error: 'Settlement amount must be greater than ₹0.' });
    return;
  }

  const receiver = db
    .prepare('SELECT id, full_name, upi_id FROM users WHERE id = ?')
    .get(rId) as { id: number; full_name: string; upi_id: string | null } | undefined;

  if (!receiver) {
    res.status(404).json({ error: 'Recipient not found.' });
    return;
  }

  if(!receiver.upi_id){res.status(409).json({error:'The recipient has not configured a UPI ID.'});return;}
  const upiVpa = receiver.upi_id;
  const amountRupees = (amt / 100).toFixed(2);
  const refTag = `SU-${gId}-${Date.now().toString().slice(-6)}`;
  const cleanNote = (note || `SettleUp ${refTag}`).slice(0, 50);

  const upiUri = `upi://pay?pa=${encodeURIComponent(upiVpa)}&pn=${encodeURIComponent(
    receiver.full_name
  )}&am=${amountRupees}&cu=INR&tn=${encodeURIComponent(cleanNote)}&tr=${encodeURIComponent(refTag)}`;

  const qrDataUrl = await QRCode.toDataURL(upiUri, {
    width: 260,
    margin: 1,
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });

  res.json({
    upiUri,
    upiVpa,
    hasConfiguredUpi: Boolean(receiver.upi_id),
    receiverName: receiver.full_name,
    amountPaise: amt,
    amountRupees,
    paymentReference: refTag,
    qrDataUrl,
  });
});

balancesRouter.post('/settlements', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const { groupId, payerUserId, receiverUserId, amountPaise, paymentMethod, referenceCode, notes, upiUri, idempotencyKey } =
    req.body as {
      groupId?: number;
      payerUserId?: number;
      receiverUserId?: number;
      amountPaise?: number;
      paymentMethod?: string;
      referenceCode?: string;
      notes?: string;
      upiUri?: string;
      idempotencyKey?: string;
    };

  const gId = Number(groupId);
  const pId = Number(payerUserId);
  const rId = Number(receiverUserId);
  const amt = Number(amountPaise ?? 0);

  if (!getMembership(gId, userId) || !getMembership(gId, pId) || !getMembership(gId, rId)) {
    res.status(403).json({ error: 'All settlement participants must belong to the selected group.' });
    return;
  }
  if(userId!==pId){res.status(403).json({error:'Only the payer can report a legacy settlement payment.'});return;}
  if (pId === rId) {
    res.status(400).json({ error: 'Payer and receiver cannot be the same person.' });
    return;
  }
  if (!Number.isSafeInteger(amt) || amt <= 0) {
    res.status(400).json({ error: 'Settlement amount must be greater than ₹0.' });
    return;
  }

  const payer = db.prepare('SELECT full_name FROM users WHERE id = ?').get(pId) as { full_name: string };
  const receiver = db.prepare('SELECT full_name FROM users WHERE id = ?').get(rId) as { full_name: string };

  const initialStatus = 'recorded';
  const key=String(idempotencyKey??'').trim();
  if(key.length<8||key.length>128){res.status(400).json({error:'A settlement idempotency key is required.'});return;}
  const requestData={groupId:gId,payerId:pId,receiverId:rId,amountPaise:amt,paymentMethod:paymentMethod||'UPI',referenceCode:(referenceCode??'').trim(),notes:(notes??'').trim(),upiUri:(upiUri??'').trim(),status:initialStatus};
  const requestHash=createHash('sha256').update(JSON.stringify(requestData)).digest('hex');
  const settlementResult = db.transaction(() => {
    assertLegacyFinanceWritable(gId);
    const prior=db.prepare('SELECT request_hash,result_json FROM group_legacy_financial_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?')
      .get(gId,userId,key) as {request_hash:string;result_json:string|null}|undefined;
    if(prior){
      if(prior.request_hash!==requestHash)throw Object.assign(new Error('This settlement idempotency key was reused with different details.'),{status:409,code:'IDEMPOTENCY_CONFLICT'});
      return {...JSON.parse(prior.result_json??'{}'),replayed:true};
    }
    const balances=computeGroupBalances(gId).members;
    const payerBalance=balances.find((member)=>member.userId===pId);
    const receiverBalance=balances.find((member)=>member.userId===rId);
    const availablePaise=Math.max(0,Math.min(-(payerBalance?.netPaise??0)-(payerBalance?.pendingOutgoingPaise??0),
      (receiverBalance?.netPaise??0)-(receiverBalance?.pendingIncomingPaise??0)));
    if(amt>availablePaise)throw Object.assign(new Error('Settlement amount exceeds the remaining outstanding balance.'),{status:409,code:'SETTLEMENT_OVERPAYMENT'});
    db.prepare(`INSERT INTO group_legacy_financial_operations(group_id,actor_user_id,idempotency_key,request_hash,operation_type,planned_settlement_id)
      VALUES(?,?,?,?,'settlement_create',NULL)`).run(gId,userId,key,requestHash);
    const inserted=db.prepare(`
          INSERT INTO settlements (
            id, group_id, payer_user_id, receiver_user_id, amount_paise,
            payment_method, reference_code, upi_uri, status, notes, created_by, confirmed_at, idempotency_key
          ) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
        `)
        .run(
          gId,
          pId,
          rId,
          amt,
          paymentMethod || 'UPI',
          (referenceCode ?? '').trim(),
          (upiUri ?? '').trim(),
          initialStatus,
          (notes ?? '').trim(),
          userId,
          key
        );
    const id=Number(inserted.lastInsertRowid);

    db.prepare(`
      INSERT INTO activity_logs (group_id, user_id, action, entity_type, entity_id, summary)
      VALUES (?, ?, ?, 'settlement', ?, ?)
    `).run(
      gId,
      userId,
      'settlement_recorded',
      id,
      `${payer.full_name} reported payment of ${formatINR(amt)} to ${receiver.full_name}`
    );

    db.prepare(`
        INSERT INTO notifications (user_id, group_id, type, title, message, link_path)
        VALUES (?, ?, 'settlement_recorded', 'Confirm received payment', ?, '/settlements')
    `).run(
        rId,
        gId,
        `${payer.full_name} recorded a ${formatINR(amt)} ${paymentMethod || 'UPI'} payment${
          referenceCode ? ` (Ref: ${referenceCode.trim()})` : ''
        }. Please confirm once received.`
      );
    const result={settlementId:id,status:initialStatus};
    db.prepare(`UPDATE group_legacy_financial_operations SET result_settlement_id=?,result_json=?,completed_at=datetime('now')
      WHERE group_id=? AND actor_user_id=? AND idempotency_key=? AND request_hash=?`).run(id,JSON.stringify(result),gId,userId,key,requestHash);
    return result;
  }).immediate();
  res.status(settlementResult.replayed?200:201).json(settlementResult);
});

balancesRouter.post('/settlements/:id/confirm', requireAuth, (req: AuthedRequest, res) => {
  const settlementId = Number(req.params.id);
  const userId = req.user!.id;

  const st = db.prepare('SELECT * FROM settlements WHERE id = ?').get(settlementId) as
    | {
        id: number;
        group_id: number;
        payer_user_id: number;
        receiver_user_id: number;
        amount_paise: number;
        status: string;
      }
    | undefined;

  if (!st) {
    res.status(404).json({ error: 'Settlement record not found.' });
    return;
  }

  const membership = getMembership(st.group_id, userId);
  if (!membership || st.receiver_user_id !== userId) {
    res.status(403).json({
      error: 'Only the payment recipient or a group admin can confirm receipt of this settlement.',
    });
    return;
  }

  if (st.status === 'confirmed') {
    res.json({ ok: true, status: 'confirmed' });
    return;
  }
  if(st.status!=='recorded'){res.status(409).json({error:'The payer must report payment before receipt can be confirmed.'});return;}

  const payer = db.prepare('SELECT full_name FROM users WHERE id = ?').get(st.payer_user_id) as {
    full_name: string;
  };
  const receiver = db.prepare('SELECT full_name FROM users WHERE id = ?').get(st.receiver_user_id) as {
    full_name: string;
  };

  const confirmed = db.transaction(() => {
    assertLegacyFinanceWritable(st.group_id);
    const current=db.prepare('SELECT status,payer_user_id,receiver_user_id FROM settlements WHERE id=? AND group_id=?').get(settlementId,st.group_id) as {status:string;payer_user_id:number;receiver_user_id:number}|undefined;
    if(!current)return false;
    const actorMembership=db.prepare('SELECT role FROM group_members WHERE group_id=? AND user_id=?').get(st.group_id,userId) as {role:string}|undefined;
    if(!actorMembership||current.receiver_user_id!==userId)throw Object.assign(new Error('Only the payment recipient can confirm receipt of this settlement.'),{status:403,code:'SETTLEMENT_CONFIRM_FORBIDDEN'});
    if(current.status==='confirmed')return false;
    const changed=db.prepare("UPDATE settlements SET status = 'confirmed', confirmed_at = datetime('now') WHERE id = ? AND group_id=? AND status='recorded'").run(settlementId,st.group_id);
    if(changed.changes!==1)return false;
    db.prepare(`
      INSERT INTO activity_logs (group_id, user_id, action, entity_type, entity_id, summary)
      VALUES (?, ?, 'settlement_confirmed', 'settlement', ?, ?)
    `).run(
      st.group_id,
      userId,
      settlementId,
      `${receiver.full_name} confirmed ${formatINR(st.amount_paise)} settlement from ${payer.full_name}`
    );
    db.prepare(`
      INSERT INTO notifications (user_id, group_id, type, title, message, link_path)
      VALUES (?, ?, 'settlement_confirmed', 'Payment confirmed', ?, '/settlements')
    `).run(
      st.payer_user_id,
      st.group_id,
      `${receiver.full_name} confirmed receipt of ${formatINR(st.amount_paise)}.`
    );
    return true;
  }).immediate();

  if(!confirmed){
    const current=db.prepare('SELECT status FROM settlements WHERE id=? AND group_id=?').get(settlementId,st.group_id) as {status:string}|undefined;
    if(current?.status!=='confirmed'){res.status(409).json({error:'The payer report is not ready for confirmation.'});return;}
  }
  res.json({ ok: true, status: 'confirmed', replayed: !confirmed });
});
