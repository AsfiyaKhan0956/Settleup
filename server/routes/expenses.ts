import { Router } from 'express';
import { createHash } from 'node:crypto';
import { db } from '../db.ts';
import { todayYmd } from '../date.ts';
import { getMembership, requireAuth, type AuthedRequest } from '../middleware.ts';
import { detectItemCategory } from '../../shared/itemCategory.ts';
import { assertLegacyFinanceWritable } from '../financeWriteControl.ts';
import {
  calculateSplits,
  formatINR,
  type ExpenseItemInput,
  type SplitMethod,
  type SplitParticipantInput,
} from '../math.ts';

export const expensesRouter = Router();

expensesRouter.get('/', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const groupIdParam = req.query.groupId ? Number(req.query.groupId) : null;
  const category = ((req.query.category as string) ?? '').trim();
  const search = ((req.query.search as string) ?? '').trim().toLowerCase();
  const sort = ((req.query.sort as string) ?? 'newest').trim();

  const rows = db
    .prepare(`
      SELECT e.*, g.name AS group_name, payer.full_name AS payer_name, creator.full_name AS creator_name
      FROM expenses e
      JOIN groups g ON g.id = e.group_id
      JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = ?
      JOIN users payer ON payer.id = e.paid_by_user_id
      JOIN users creator ON creator.id = e.created_by_user_id
      ORDER BY e.expense_date DESC, e.id DESC
    `)
    .all(userId) as Array<{
    id: number;
    group_id: number;
    group_name: string;
    paid_by_user_id: number;
    payer_name: string;
    created_by_user_id: number;
    creator_name: string;
    title: string;
    description: string;
    category: string;
    split_method: string;
    total_paise: number;
    expense_date: string;
    created_at: string;
  }>;

  const splitStmt = db.prepare(`
    SELECT es.user_id, u.full_name, es.owed_paise
    FROM expense_splits es
    JOIN users u ON u.id = es.user_id
    WHERE es.expense_id = ?
  `);

  let filtered = rows
    .filter((r) => (groupIdParam ? r.group_id === groupIdParam : true))
    .filter((r) => (!category || category === 'All' ? true : r.category === category))
    .filter((r) =>
      !search
        ? true
        : r.title.toLowerCase().includes(search) ||
          r.description.toLowerCase().includes(search) ||
          r.group_name.toLowerCase().includes(search) ||
          r.payer_name.toLowerCase().includes(search)
    )
    .map((r) => {
      const splits = splitStmt.all(r.id) as Array<{ user_id: number; full_name: string; owed_paise: number }>;
      const mySplit = splits.find((s) => s.user_id === userId);
      return {
        ...r,
        participantCount: splits.length,
        myOwedPaise: mySplit?.owed_paise ?? 0,
        splits,
      };
    });

  if (sort === 'oldest') {
    filtered = [...filtered].reverse();
  } else if (sort === 'highest') {
    filtered = [...filtered].sort((a, b) => b.total_paise - a.total_paise);
  } else if (sort === 'lowest') {
    filtered = [...filtered].sort((a, b) => a.total_paise - b.total_paise);
  }

  res.json({ expenses: filtered });
});

expensesRouter.get('/:id', requireAuth, (req: AuthedRequest, res) => {
  const expenseId = Number(req.params.id);
  const userId = req.user!.id;

  const expense = db
    .prepare(`
      SELECT e.*, g.name AS group_name, payer.full_name AS payer_name, creator.full_name AS creator_name
      FROM expenses e
      JOIN groups g ON g.id = e.group_id
      JOIN users payer ON payer.id = e.paid_by_user_id
      JOIN users creator ON creator.id = e.created_by_user_id
      WHERE e.id = ?
    `)
    .get(expenseId) as
    | {
        id: number;
        group_id: number;
        group_name: string;
        paid_by_user_id: number;
        payer_name: string;
        created_by_user_id: number;
        creator_name: string;
        title: string;
        description: string;
        notes: string;
        category: string;
        split_method: SplitMethod;
        subtotal_paise: number;
        tax_paise: number;
        tip_paise: number;
        discount_paise: number;
        total_paise: number;
        currency: string;
        expense_date: string;
        receipt_data_url: string | null;
        created_at: string;
        updated_at: string;
        archived_at: string | null;
      }
    | undefined;

  if (!expense) {
    res.status(404).json({ error: 'Expense not found.' });
    return;
  }

  const membership = getMembership(expense.group_id, userId);
  if (!membership) {
    res.status(403).json({ error: 'Access denied. You do not belong to this expense group.' });
    return;
  }

  const splits = db
    .prepare(`
      SELECT es.user_id, u.full_name, u.avatar_url, es.owed_paise, es.item_subtotal_paise, es.shared_charges_paise, es.share_meta
      FROM expense_splits es
      JOIN users u ON u.id = es.user_id
      WHERE es.expense_id = ?
      ORDER BY es.owed_paise DESC
    `)
    .all(expenseId);

  const itemsRaw = db
    .prepare(`SELECT ei.*, ep.paid_by_user_id FROM expense_items ei
      LEFT JOIN expense_item_payers ep ON ep.item_id = ei.id
      WHERE ei.expense_id = ? ORDER BY ei.id ASC`)
    .all(expenseId) as Array<{
    id: number;
    name: string;
    unit_price_paise: number;
    quantity: number;
    total_paise: number;
  }>;

  const consumerStmt = db.prepare(`
    SELECT ic.user_id, u.full_name
    FROM item_consumers ic
    JOIN users u ON u.id = ic.user_id
    WHERE ic.item_id = ?
  `);

  const items = itemsRaw.map((item) => ({
    ...item,
    consumers: consumerStmt.all(item.id) as Array<{ user_id: number; full_name: string }>,
  }));

  res.json({
    expense,
    splits,
    items,
    canEdit: !expense.archived_at,
    canDelete: !expense.archived_at,
  });
});

interface ExpenseWritePayload {
  groupId: number;
  paidByUserId: number;
  title: string;
  description?: string;
  notes?: string;
  category: string;
  splitMethod: SplitMethod;
  totalPaise?: number;
  taxPaise?: number;
  tipPaise?: number;
  discountPaise?: number;
  expenseDate: string;
  receiptDataUrl?: string | null;
  participants: SplitParticipantInput[];
  items?: ExpenseItemInput[];
  idempotencyKey?: string;
  expectedUpdatedAt?: string;
  expectedVersion?: number;
}


function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validateGroupUsers(groupId: number, userIds: number[]): boolean {
  const placeholders = userIds.map(() => '?').join(',');
  if (!placeholders) return false;
  const rows = db
    .prepare(`SELECT user_id FROM group_members WHERE group_id = ? AND user_id IN (${placeholders})`)
    .all(groupId, ...userIds) as Array<{ user_id: number }>;
  const validSet = new Set(rows.map((r) => r.user_id));
  return userIds.every((id) => validSet.has(id));
}

expensesRouter.post('/', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const body = req.body as ExpenseWritePayload;

  const groupId = Number(body.groupId);
  const membership = getMembership(groupId, userId);
  if (!membership) {
    res.status(403).json({ error: 'You are not a member of the selected group.' });
    return;
  }

  const title = (body.title ?? '').trim();
  const expenseDate = body.expenseDate || todayYmd();
  if (!isValidIsoDate(expenseDate)) {
    res.status(400).json({ error: 'Please enter a valid expense date.' });
    return;
  }
  if (title.length < 2 || title.length > 120) {
    res.status(400).json({ error: 'Expense title must be between 2 and 120 characters.' });
    return;
  }

  const paidByUserId = Number(body.paidByUserId);
  const participantIds = Array.from(
    new Set([
      paidByUserId,
      ...(body.participants ?? []).map((p) => Number(p.userId)),
      ...(body.items ?? []).flatMap((i) => i.consumerUserIds.map(Number)),
      ...(body.items ?? []).map((item) => Number(item.paidByUserId ?? paidByUserId)),
    ])
  );

  if (!validateGroupUsers(groupId, participantIds)) {
    res.status(400).json({ error: 'Payer and all split participants must belong to this group.' });
    return;
  }

  if (body.receiptDataUrl && body.receiptDataUrl.length > 2_000_000) {
    res.status(400).json({ error: 'Receipt attachment is too large (max ~1.5 MB).' });
    return;
  }

  let computed;
  try {
    computed = calculateSplits({
      splitMethod: body.splitMethod,
      totalPaise: body.totalPaise,
      participants: body.participants,
      items: body.items,
      taxPaise: body.taxPaise,
      tipPaise: body.tipPaise,
      discountPaise: body.discountPaise,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid split calculation.' });
    return;
  }

  const expenseId = db.transaction(() => {
    assertLegacyFinanceWritable(groupId);
    const expId = Number(
      db
        .prepare(`
          INSERT INTO expenses (
            group_id, paid_by_user_id, created_by_user_id, title, description, notes,
            category, split_method, subtotal_paise, tax_paise, tip_paise, discount_paise,
            total_paise, expense_date, receipt_data_url
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          groupId,
          paidByUserId,
          userId,
          title,
          (body.description ?? '').trim(),
          (body.notes ?? '').trim(),
          body.category || 'Food',
          body.splitMethod,
          computed.subtotalPaise,
          computed.taxPaise,
          computed.tipPaise,
          computed.discountPaise,
          computed.totalPaise,
          expenseDate,
          body.receiptDataUrl ?? null
        ).lastInsertRowid
    );

    if (body.splitMethod === 'itemized' && body.items) {
      const insertItem = db.prepare(`
        INSERT INTO expense_items (expense_id, name, unit_price_paise, quantity, total_paise, category)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      const insertPayer = db.prepare('INSERT INTO expense_item_payers (item_id, paid_by_user_id) VALUES (?, ?)');
      const insertConsumer = db.prepare(`
        INSERT INTO item_consumers (item_id, user_id, share_weight) VALUES (?, ?, 1)
      `);

      for (const item of body.items) {
        const itemTotal = Math.round(item.unitPricePaise) * Math.round(item.quantity);
        const itemId = Number(
          insertItem.run(expId, item.name.trim(), Math.round(item.unitPricePaise), Math.round(item.quantity), itemTotal, detectItemCategory(item.name))
            .lastInsertRowid
        );
        insertPayer.run(itemId, Number(item.paidByUserId ?? paidByUserId));
        for (const cid of Array.from(new Set(item.consumerUserIds))) {
          insertConsumer.run(itemId, cid);
        }
      }
    }

    const insertSplit = db.prepare(`
      INSERT INTO expense_splits (expense_id, user_id, owed_paise, item_subtotal_paise, shared_charges_paise, share_meta)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const s of computed.splits) {
      insertSplit.run(expId, s.userId, s.owedPaise, s.itemSubtotalPaise, s.sharedChargesPaise, s.shareMeta);
    }

    db.prepare("UPDATE groups SET updated_at = datetime('now') WHERE id = ?").run(groupId);
    db.prepare(`
      INSERT INTO activity_logs (group_id, user_id, action, entity_type, entity_id, summary)
      VALUES (?, ?, 'expense_created', 'expense', ?, ?)
    `).run(groupId, userId, expId, `${req.user!.fullName} added "${title}" (${formatINR(computed.totalPaise)})`);

    // Notify involved participants other than the creator
    const notifStmt = db.prepare(`
      INSERT INTO notifications (user_id, group_id, type, title, message, link_path)
      VALUES (?, ?, 'expense_added', ?, ?, '/expenses')
    `);
    for (const s of computed.splits) {
      if (s.userId !== userId && s.owedPaise > 0) {
        notifStmt.run(
          s.userId,
          groupId,
          `New expense: ${title}`,
          `${req.user!.fullName} logged "${title}". Your share is ${formatINR(s.owedPaise)}.`
        );
      }
    }

    return expId;
  }).immediate();

  res.status(201).json({ expenseId, computed });
});

expensesRouter.put('/:id', requireAuth, (req: AuthedRequest, res) => {
  const expenseId = Number(req.params.id);
  const userId = req.user!.id;
  const body = req.body as ExpenseWritePayload;

  const existing = db.prepare('SELECT * FROM expenses WHERE id = ?').get(expenseId) as
    | { group_id: number; created_by_user_id: number; title: string; version: number; updated_at: string; archived_at: string | null }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Expense not found.' });
    return;
  }

  const membership = getMembership(existing.group_id, userId);
  if (!membership) {
    res.status(403).json({ error: 'Only registered members of this group can edit its expenses.' });
    return;
  }

  const updatedPayerId = Number(body.paidByUserId);
  const updatedParticipantIds = Array.from(new Set([
    updatedPayerId,
    ...(body.participants ?? []).map((participant) => Number(participant.userId)),
    ...(body.items ?? []).flatMap((item) => (item.consumerUserIds ?? []).map(Number)),
    ...(body.items ?? []).map((item) => Number(item.paidByUserId ?? updatedPayerId)),
  ]));
  if (!validateGroupUsers(existing.group_id, updatedParticipantIds)) {
    res.status(400).json({ error: 'Payer and all split participants must belong to this group.' });
    return;
  }
  if (body.receiptDataUrl && body.receiptDataUrl.length > 2_000_000) {
    res.status(400).json({ error: 'Receipt attachment is too large (max ~1.5 MB).' });
    return;
  }

  const title = (body.title ?? '').trim();
  const expenseDate = body.expenseDate || todayYmd();
  if (!isValidIsoDate(expenseDate)) {
    res.status(400).json({ error: 'Please enter a valid expense date.' });
    return;
  }
  if (title.length < 2 || title.length > 120) {
    res.status(400).json({ error: 'Expense title must be between 2 and 120 characters.' });
    return;
  }

  let computed;
  try {
    computed = calculateSplits({
      splitMethod: body.splitMethod,
      totalPaise: body.totalPaise,
      participants: body.participants,
      items: body.items,
      taxPaise: body.taxPaise,
      tipPaise: body.tipPaise,
      discountPaise: body.discountPaise,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid split calculation.' });
    return;
  }

  const key=String(body.idempotencyKey??'').trim();
  if(key.length<8||key.length>128){res.status(400).json({error:'An expense edit idempotency key is required.'});return;}
  const expectedVersion=Number(body.expectedVersion??existing.version??1);
  if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1){res.status(400).json({error:'A valid expense version is required.'});return;}
  const requestHash=createHash('sha256').update(JSON.stringify({operation:'expense_edit',groupId:existing.group_id,expenseId,expectedVersion,body})).digest('hex');
  const itemKeys=(body.items??[]).map((item,index)=>String((item as any).key??index));
  if(new Set(itemKeys).size!==itemKeys.length){res.status(400).json({error:'Each expense item must have a unique key.'});return;}
  try{
    const result=db.transaction(()=>{
      assertLegacyFinanceWritable(existing.group_id);
      const prior=db.prepare('SELECT request_hash,result_json FROM group_legacy_financial_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?')
        .get(existing.group_id,userId,key) as {request_hash:string;result_json:string|null}|undefined;
      if(prior){
        if(prior.request_hash!==requestHash)throw Object.assign(new Error('This expense idempotency key was reused with different details.'),{status:409,code:'IDEMPOTENCY_CONFLICT'});
        if(prior.result_json)return {...JSON.parse(prior.result_json),replayed:true};
        throw Object.assign(new Error('This expense edit requires reviewed recovery.'),{status:409,code:'FINANCE_OPERATION_INCOMPLETE'});
      }
      const current=db.prepare('SELECT * FROM expenses WHERE id=? AND group_id=?').get(expenseId,existing.group_id) as any;
      if(!current||current.archived_at||Number(current.version)!==expectedVersion||
        (body.expectedUpdatedAt&&body.expectedUpdatedAt!==current.updated_at)||Number(current.version)!==Number(existing.version))
        throw Object.assign(new Error('Expense changed since it was loaded or is archived. Refresh and try again.'),{status:409,code:'STALE_EXPENSE_VERSION'});
      const journal=db.prepare(`INSERT INTO group_legacy_financial_operations(group_id,actor_user_id,idempotency_key,request_hash,operation_type,target_expense_id)
        VALUES(?,?,?,?,'expense_edit',?)`).run(existing.group_id,userId,key,requestHash,expenseId);
      const operationId=Number(journal.lastInsertRowid);
      const previousItems=db.prepare('SELECT * FROM expense_items WHERE expense_id=? ORDER BY id').all(expenseId) as any[];
      const children={items:previousItems.map((item:any)=>({
        id:item.id,expense_id:item.expense_id,client_key:item.client_key??null,name:item.name,unit_price_paise:item.unit_price_paise,quantity:item.quantity,total_paise:item.total_paise,category:item.category??'Other',
        payers:db.prepare('SELECT item_id,paid_by_user_id FROM expense_item_payers WHERE item_id=? ORDER BY paid_by_user_id').all(item.id),
        consumers:db.prepare('SELECT id,item_id,user_id,share_weight FROM item_consumers WHERE item_id=? ORDER BY id').all(item.id),
      })),splits:db.prepare('SELECT * FROM expense_splits WHERE expense_id=? ORDER BY id').all(expenseId)};
      db.prepare(`INSERT INTO legacy_expense_revision_snapshots(group_id,expense_id,prior_version,operation_id,actor_user_id,expense_json,children_json)
        VALUES(?,?,?,?,?,?,?)`).run(existing.group_id,expenseId,expectedVersion,operationId,userId,JSON.stringify(current),JSON.stringify(children));
      const changed=db.prepare(`UPDATE expenses SET paid_by_user_id=?,title=?,description=?,notes=?,category=?,split_method=?,subtotal_paise=?,tax_paise=?,tip_paise=?,discount_paise=?,total_paise=?,expense_date=?,receipt_data_url=COALESCE(?,receipt_data_url),updated_at=datetime('now'),version=version+1
        WHERE id=? AND group_id=? AND version=? AND archived_at IS NULL`).run(Number(body.paidByUserId),title,(body.description??'').trim(),(body.notes??'').trim(),body.category||'Food',body.splitMethod,
          computed.subtotalPaise,computed.taxPaise,computed.tipPaise,computed.discountPaise,computed.totalPaise,expenseDate,body.receiptDataUrl??null,expenseId,existing.group_id,expectedVersion);
      if(changed.changes!==1)throw Object.assign(new Error('Expense changed before the revision could be written.'),{status:409,code:'STALE_EXPENSE_VERSION'});
      db.prepare('DELETE FROM item_consumers WHERE item_id IN (SELECT id FROM expense_items WHERE expense_id=?)').run(expenseId);
      db.prepare('DELETE FROM expense_item_payers WHERE item_id IN (SELECT id FROM expense_items WHERE expense_id=?)').run(expenseId);
      db.prepare('DELETE FROM expense_items WHERE expense_id=?').run(expenseId);
      db.prepare('DELETE FROM expense_splits WHERE expense_id=?').run(expenseId);
      if(body.splitMethod==='itemized'&&body.items){
        const insertItem=db.prepare('INSERT INTO expense_items(expense_id,client_key,name,unit_price_paise,quantity,total_paise,category) VALUES(?,?,?,?,?,?,?)');
        const insertPayer=db.prepare('INSERT INTO expense_item_payers(item_id,paid_by_user_id) VALUES(?,?)');
        const insertConsumer=db.prepare('INSERT INTO item_consumers(item_id,user_id,share_weight) VALUES(?,?,1)');
        for(let index=0;index<body.items.length;index++){
          const item=body.items[index],itemKey=itemKeys[index],itemTotal=Math.round(item.unitPricePaise)*Math.round(item.quantity);
          const itemId=Number(insertItem.run(expenseId,itemKey,item.name.trim(),Math.round(item.unitPricePaise),Math.round(item.quantity),itemTotal,detectItemCategory(item.name)).lastInsertRowid);
          insertPayer.run(itemId,Number(item.paidByUserId??updatedPayerId));
          for(const consumerId of [...new Set(item.consumerUserIds??[])])insertConsumer.run(itemId,consumerId);
        }
      }
      const insertSplit=db.prepare('INSERT INTO expense_splits(expense_id,user_id,owed_paise,item_subtotal_paise,shared_charges_paise,share_meta) VALUES(?,?,?,?,?,?)');
      for(const split of computed.splits)insertSplit.run(expenseId,split.userId,split.owedPaise,split.itemSubtotalPaise,split.sharedChargesPaise,split.shareMeta);
      db.prepare(`INSERT INTO activity_logs(group_id,user_id,action,entity_type,entity_id,summary) VALUES(?,?,'expense_updated','expense',?,?)`)
        .run(existing.group_id,userId,expenseId,`${req.user!.fullName} updated "${title}" (${formatINR(computed.totalPaise)})`);
      const response={ok:true,expenseId,version:expectedVersion+1,computed};
      db.prepare(`UPDATE group_legacy_financial_operations SET result_expense_id=?,result_json=?,completed_at=datetime('now') WHERE id=? AND request_hash=?`)
        .run(expenseId,JSON.stringify(response),operationId,requestHash);
      return response;
    }).immediate();
    res.status(result.replayed?200:200).json(result);
  }catch(error){const failure=error as any;res.status(failure.status??409).json({error:failure.message??'Expense edit failed; retry with the same idempotency key.',code:failure.code??'EXPENSE_EDIT_FAILED'});}
});

expensesRouter.delete('/:id', requireAuth, (req: AuthedRequest, res) => {
  const expenseId = Number(req.params.id);
  const userId = req.user!.id;

  const existing = db.prepare('SELECT group_id, title, updated_at, archived_at, version FROM expenses WHERE id = ?').get(expenseId) as
    | { group_id: number; title: string; updated_at: string; archived_at: string | null; version: number }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Expense not found.' });
    return;
  }

  const membership = getMembership(existing.group_id, userId);
  if (!membership) {
    res.status(403).json({ error: 'Only registered group members can archive or delete expenses.' });
    return;
  }

  const body = (req.body ?? {}) as { idempotencyKey?: string; expectedUpdatedAt?: string; expectedVersion?: number; reason?: string };
  const key = String(body.idempotencyKey ?? '').trim();
  const expected = String(body.expectedUpdatedAt ?? '');
  if (key.length < 8 || key.length > 128) {
    res.status(400).json({ error: 'An expense archive idempotency key is required.' });
    return;
  }
  const expectedVersion=Number(body.expectedVersion??existing.version??1);
  const requestHash = createHash('sha256').update(JSON.stringify({ operation: 'expense_archive', groupId: existing.group_id, expenseId, expected, expectedVersion, reason: String(body.reason ?? '').trim() })).digest('hex');
  try {
    const outcome = db.transaction(() => {
      const prior = db.prepare('SELECT request_hash,result_json FROM group_legacy_financial_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?')
        .get(existing.group_id, userId, key) as { request_hash: string; result_json: string | null } | undefined;
      if (prior) {
        if (prior.request_hash !== requestHash) throw new Error('IDEMPOTENCY_CONFLICT');
        if (prior.result_json) return JSON.parse(prior.result_json);
        throw new Error('INCOMPLETE_OPERATION');
      }
      assertLegacyFinanceWritable(existing.group_id);
      const current = db.prepare('SELECT updated_at,archived_at,version FROM expenses WHERE id=? AND group_id=?').get(expenseId, existing.group_id) as { updated_at: string; archived_at: string | null; version:number } | undefined;
      if (!current || current.archived_at || current.updated_at !== expected || current.version!==expectedVersion || current.version!==existing.version) throw new Error('STALE_EXPENSE_VERSION');
      db.prepare(`INSERT INTO group_legacy_financial_operations(group_id,actor_user_id,idempotency_key,request_hash,operation_type,target_expense_id)
        VALUES (?,?,?,?, 'expense_archive',?)`).run(existing.group_id, userId, key, requestHash, expenseId);
      const updated = db.prepare(`UPDATE expenses SET archived_at=datetime('now'),archived_by_user_id=?,archive_reason=?,updated_at=datetime('now'),version=version+1
        WHERE id=? AND group_id=? AND updated_at=? AND version=? AND archived_at IS NULL`).run(userId, String(body.reason ?? '').trim().slice(0, 500), expenseId, existing.group_id, expected,expectedVersion);
      if (updated.changes !== 1) throw new Error('STALE_EXPENSE_VERSION');
    db.prepare(`
      INSERT INTO activity_logs (group_id, user_id, action, entity_type, entity_id, summary)
      VALUES (?, ?, 'expense_archived', 'expense', ?, ?)
    `).run(existing.group_id, userId, expenseId, `${req.user!.fullName} archived expense "${existing.title}"`);
      const result = { ok: true, expenseId, archived: true };
      db.prepare(`UPDATE group_legacy_financial_operations SET result_json=?,completed_at=datetime('now') WHERE group_id=? AND actor_user_id=? AND idempotency_key=?`)
        .run(JSON.stringify(result), existing.group_id, userId, key);
      return result;
    }).immediate();
    res.json(outcome);
  } catch (error) {
    if (error instanceof Error && error.message === 'IDEMPOTENCY_CONFLICT') return res.status(409).json({ error: 'This expense operation key conflicts with a prior request.' });
    if (error instanceof Error && error.message === 'STALE_EXPENSE_VERSION') return res.status(409).json({ error: 'Expense changed since it was loaded or was already archived. Refresh and try again.', code: 'STALE_EXPENSE_VERSION' });
    throw error;
  }
});
