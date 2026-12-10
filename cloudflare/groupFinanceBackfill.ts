import type { CloudflareEnv } from "./db.ts";
import { readSessionToken, hashToken } from "./security.ts";

interface BackfillEnv extends CloudflareEnv { SESSION_SECRET: string }
type Phase = "participants" | "expenses" | "settlements" | "reconcile" | "complete";
type Run = { group_id: number; phase: Phase; last_expense_id: number; last_settlement_id: number; lease_token: string | null; fencing_generation: number };
type Expense = { id: number; paid_by_user_id: number; created_by_user_id: number; total_paise: number; subtotal_paise: number; tax_paise: number; tip_paise: number; discount_paise: number };

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fail = (code: string): Error => Object.assign(new Error(code), { code });
async function sha256Text(value:string):Promise<string>{const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,"0")).join("");}

async function userFor(request: Request, env: BackfillEnv): Promise<{ id: number } | null> {
  const token = readSessionToken(request);
  if (!token || !env.SESSION_SECRET) return null;
  const tokenHash = await hashToken(token, env.SESSION_SECRET);
  return env.DB.prepare(`SELECT u.id FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND datetime(s.expires_at)>datetime('now')`).bind(tokenHash).first<{ id: number }>();
}

async function tableExists(db: D1Database, name: string): Promise<boolean> {
  return !!await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").bind(name).first();
}

async function columnExists(db: D1Database, table: string, column: string): Promise<boolean> {
  const result = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  return (result.results ?? []).some(row => row.name === column);
}

async function requireSchema(db: D1Database): Promise<{ itemPayers: boolean; itemCategory: boolean; expenseArchive: boolean }> {
  for (const name of ["group_financial_participants", "group_financial_expenses", "group_financial_expense_items",
    "group_financial_expense_shares", "group_financial_item_consumers", "group_financial_item_payers",
    "group_financial_settlements", "group_finance_backfill_state", "group_finance_backfill_runs", "group_finance_write_control", "group_finance_writer_leases",
    "group_financial_settlement_legacy_details",
    "expenses", "expense_items", "expense_splits", "item_consumers", "settlements", "guest_members", "group_legacy_financial_operations"]) {
    if (!await tableExists(db, name)) throw fail("required_migration_missing");
  }
  return { itemPayers: await tableExists(db, "expense_item_payers"), itemCategory: await columnExists(db, "expense_items", "category"), expenseArchive: await columnExists(db,"expenses","archived_at") };
}

async function acquire(db: D1Database, groupId: number, userId: number, token: string): Promise<Run | null> {
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO group_finance_write_control(group_id,phase)
      SELECT id,'legacy' FROM groups WHERE id=?`).bind(groupId),
    db.prepare(`UPDATE group_finance_write_control SET phase='blocked',block_reason='uncertain_legacy_operation',generation=generation+1,updated_at=datetime('now')
      WHERE group_id=? AND phase IN ('legacy','backfill') AND EXISTS(SELECT 1 FROM group_legacy_financial_operations o WHERE o.group_id=?
        AND (o.completed_at IS NULL OR o.result_json IS NULL
          OR (o.result_expense_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM expenses e WHERE e.id=o.result_expense_id AND e.group_id=o.group_id))
          OR (o.result_settlement_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM settlements s WHERE s.id=o.result_settlement_id AND s.group_id=o.group_id))))`).bind(groupId,groupId),
    db.prepare(`INSERT INTO group_finance_backfill_state(group_id,status,error_code)
      SELECT ?, 'blocked','uncertain_legacy_operation' WHERE EXISTS(SELECT 1 FROM group_finance_write_control WHERE group_id=? AND phase='blocked' AND block_reason='uncertain_legacy_operation')
      ON CONFLICT(group_id) DO UPDATE SET status='blocked',error_code='uncertain_legacy_operation',completed_at=NULL`).bind(groupId,groupId),
    db.prepare(`UPDATE group_finance_write_control SET phase='backfill',generation=generation+1,updated_at=datetime('now')
      WHERE group_id=? AND phase='legacy' AND settlement_mode='legacy' AND NOT EXISTS(SELECT 1 FROM group_finance_writer_leases w WHERE w.group_id=?)
        AND NOT EXISTS(SELECT 1 FROM group_legacy_financial_operations o WHERE o.group_id=? AND (o.completed_at IS NULL OR o.result_json IS NULL))`).bind(groupId,groupId,groupId),
    db.prepare(`INSERT OR IGNORE INTO group_finance_backfill_runs(group_id,phase)
      SELECT ?,'participants' WHERE EXISTS(SELECT 1 FROM group_finance_write_control WHERE group_id=? AND phase='backfill')`).bind(groupId,groupId),
    db.prepare(`UPDATE group_finance_backfill_runs SET lease_token=?,lease_expires_at=datetime('now','+3 minutes'),fencing_generation=fencing_generation+1,
      started_by_user_id=COALESCE(started_by_user_id,?),updated_at=datetime('now')
      WHERE group_id=? AND EXISTS(SELECT 1 FROM group_finance_write_control c WHERE c.group_id=? AND c.phase='backfill' AND c.settlement_mode='legacy')
      AND NOT EXISTS(SELECT 1 FROM group_finance_backfill_state s WHERE s.group_id=? AND s.status='blocked')
      AND NOT EXISTS(SELECT 1 FROM group_legacy_financial_operations o WHERE o.group_id=? AND (o.completed_at IS NULL OR o.result_json IS NULL))
      AND lease_token IS NULL`).bind(token, userId, groupId,groupId,groupId,groupId),
    db.prepare(`INSERT INTO group_finance_backfill_state(group_id,status) SELECT ?,'running'
      WHERE EXISTS(SELECT 1 FROM group_finance_backfill_runs WHERE group_id=? AND lease_token=?)
      ON CONFLICT(group_id) DO UPDATE SET status='running',error_code=NULL,completed_at=NULL
      WHERE group_finance_backfill_state.status<>'blocked'`).bind(groupId,groupId,token),
  ]);
  const run = await db.prepare("SELECT * FROM group_finance_backfill_runs WHERE group_id=?").bind(groupId).first<Run>();
  return run?.lease_token === token ? run : null;
}

function ownsLeaseSql(alias = "r"): string { return `EXISTS(SELECT 1 FROM group_finance_backfill_runs ${alias} WHERE ${alias}.group_id=? AND ${alias}.lease_token=? AND ${alias}.fencing_generation=? AND ${alias}.lease_expires_at>datetime('now'))`; }
function renewLease(db:D1Database,groupId:number,token:string,generation:number):D1PreparedStatement {
  return db.prepare(`UPDATE group_finance_backfill_runs SET lease_expires_at=datetime('now','+3 minutes'),updated_at=datetime('now')
    WHERE group_id=? AND lease_token=? AND fencing_generation=? AND lease_expires_at>datetime('now')`).bind(groupId,token,generation);
}
async function assertLease(db: D1Database, groupId: number, token: string, generation: number): Promise<void> {
  const row=await db.prepare("SELECT 1 AS owned FROM group_finance_backfill_runs WHERE group_id=? AND lease_token=? AND fencing_generation=? AND lease_expires_at>datetime('now')").bind(groupId,token,generation).first();
  if(!row)throw fail("backfill_lease_lost");
}

async function mapParticipants(db: D1Database, groupId: number, token: string, generation:number): Promise<void> {
  const invalidLinkedGuest = await db.prepare(`SELECT 1 FROM guest_members g WHERE g.group_id=? AND g.linked_user_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id=g.group_id AND gm.user_id=g.linked_user_id) LIMIT 1`).bind(groupId).first();
  if (invalidLinkedGuest) throw fail("unmappable_identity");
  const userQueries = [
    "SELECT user_id AS id FROM group_members WHERE group_id=?",
    "SELECT paid_by_user_id AS id FROM expenses WHERE group_id=? UNION SELECT created_by_user_id AS id FROM expenses WHERE group_id=?",
    "SELECT s.user_id AS id FROM expense_splits s JOIN expenses e ON e.id=s.expense_id WHERE e.group_id=?",
    "SELECT c.user_id AS id FROM item_consumers c JOIN expense_items i ON i.id=c.item_id JOIN expenses e ON e.id=i.expense_id WHERE e.group_id=?",
    "SELECT payer_user_id AS id FROM settlements WHERE group_id=? UNION SELECT receiver_user_id AS id FROM settlements WHERE group_id=? UNION SELECT created_by AS id FROM settlements WHERE group_id=?",
    "SELECT linked_user_id AS id FROM guest_members WHERE group_id=? AND linked_user_id IS NOT NULL",
  ];
  if (await tableExists(db,"expense_item_payers")) userQueries.push("SELECT p.paid_by_user_id AS id FROM expense_item_payers p JOIN expense_items i ON i.id=p.item_id JOIN expenses e ON e.id=i.expense_id WHERE e.group_id=?");
  const users = new Set<number>();
  for (const query of userQueries) {
    const placeholders = query.match(/\?/g)?.length ?? 0;
    const result = await db.prepare(query).bind(...Array(placeholders).fill(groupId)).all<{id:number}>();
    for (const row of result.results ?? []) users.add(Number(row.id));
  }
  const insertUsers: D1PreparedStatement[] = [];
  for (const id of [...users].sort((a,b)=>a-b)) {
    if (!Number.isSafeInteger(id) || id <= 0) throw fail("unmappable_identity");
    insertUsers.push(db.prepare(`INSERT OR IGNORE INTO group_financial_participants(group_id,user_id,display_name_snapshot)
      SELECT ?,id,full_name FROM users WHERE id=? AND ${ownsLeaseSql()}`).bind(groupId,id,groupId,token,generation));
  }
  for (let offset=0;offset<insertUsers.length;offset+=100) await db.batch([renewLease(db,groupId,token,generation),...insertUsers.slice(offset,offset+100)]);
  await db.batch([
    renewLease(db,groupId,token,generation),
    db.prepare(`INSERT OR IGNORE INTO group_financial_participants(group_id,guest_member_id,display_name_snapshot,canonical_participant_id)
      SELECT ?,g.id,g.display_name,p.id FROM guest_members g LEFT JOIN group_financial_participants p
        ON p.group_id=g.group_id AND p.user_id=g.linked_user_id
      WHERE g.group_id=? AND (g.linked_user_id IS NULL OR p.id IS NOT NULL) AND ${ownsLeaseSql()}`)
      .bind(groupId,groupId,groupId,token,generation),
    db.prepare(`UPDATE group_financial_participants SET canonical_participant_id=(SELECT p.id FROM guest_members g
        JOIN group_financial_participants p ON p.group_id=g.group_id AND p.user_id=g.linked_user_id
        WHERE g.id=group_financial_participants.guest_member_id)
      WHERE group_id=? AND guest_member_id IN (SELECT id FROM guest_members WHERE group_id=? AND linked_user_id IS NOT NULL)
        AND canonical_participant_id IS NULL AND ${ownsLeaseSql()}`).bind(groupId,groupId,groupId,token,generation),
    db.prepare(`UPDATE group_finance_backfill_runs SET phase='expenses',last_expense_id=0,last_settlement_id=0,
      lease_expires_at=datetime('now','+3 minutes'),updated_at=datetime('now') WHERE group_id=? AND lease_token=? AND fencing_generation=? AND phase='participants' AND lease_expires_at>datetime('now')`)
      .bind(groupId,token,generation),
  ]);
  await assertLease(db,groupId,token,generation);
  const badUser = await db.prepare(`SELECT 1 FROM group_financial_participants p LEFT JOIN users u ON u.id=p.user_id
    WHERE p.group_id=? AND p.user_id IS NOT NULL AND u.id IS NULL LIMIT 1`).bind(groupId).first();
  const missingMember = await db.prepare(`SELECT 1 FROM group_members gm LEFT JOIN group_financial_participants p
    ON p.group_id=gm.group_id AND p.user_id=gm.user_id WHERE gm.group_id=? AND p.id IS NULL LIMIT 1`).bind(groupId).first();
  const missingGuest = await db.prepare(`SELECT 1 FROM guest_members g LEFT JOIN group_financial_participants p
    ON p.group_id=g.group_id AND p.guest_member_id=g.id WHERE g.group_id=? AND p.id IS NULL LIMIT 1`).bind(groupId).first();
  const badGuest = await db.prepare(`SELECT 1 FROM guest_members g WHERE g.group_id=? AND g.linked_user_id IS NOT NULL
    AND (NOT EXISTS (SELECT 1 FROM group_financial_participants p WHERE p.group_id=g.group_id AND p.user_id=g.linked_user_id)
      OR NOT EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id=g.group_id AND gm.user_id=g.linked_user_id)
      OR NOT EXISTS (SELECT 1 FROM group_financial_participants gp JOIN group_financial_participants up ON up.id=gp.canonical_participant_id
        WHERE gp.group_id=g.group_id AND gp.guest_member_id=g.id AND up.user_id=g.linked_user_id)) LIMIT 1`).bind(groupId).first();
  if (badUser || missingMember || missingGuest || badGuest) throw fail("unmappable_identity");
}

async function validateExpense(db: D1Database, groupId: number, expenseId: number, itemPayers: boolean): Promise<void> {
  const expense = await db.prepare("SELECT * FROM expenses WHERE id=? AND group_id=?").bind(expenseId,groupId).first<Expense>();
  if (!expense) throw fail("source_expense_missing");
  for (const key of ["paid_by_user_id", "created_by_user_id"] as const) {
    if (!Number.isSafeInteger(expense[key]) || expense[key] <= 0) throw fail("unmappable_identity");
  }
  for (const key of ["total_paise", "subtotal_paise", "tax_paise", "tip_paise", "discount_paise"] as const) {
    if (!Number.isSafeInteger(expense[key]) || expense[key] < 0) throw fail("invalid_source_amount");
  }
  if (BigInt(expense.subtotal_paise) + BigInt(expense.tax_paise) + BigInt(expense.tip_paise) - BigInt(expense.discount_paise) !== BigInt(expense.total_paise)) {
    throw fail("expense_amount_mismatch");
  }
  const splits = await db.prepare("SELECT owed_paise FROM expense_splits WHERE expense_id=? ORDER BY id").bind(expenseId).all<{owed_paise:number}>();
  const splitRows = splits.results ?? [];
  if (!splitRows.length || splitRows.some(row=>!Number.isSafeInteger(row.owed_paise)||row.owed_paise<0) ||
    splitRows.reduce((sum,row)=>sum+BigInt(row.owed_paise),0n) !== BigInt(expense.total_paise)) throw fail("participant_total_mismatch");
  const itemRows = await db.prepare("SELECT total_paise FROM expense_items WHERE expense_id=? ORDER BY id").bind(expenseId).all<{total_paise:number}>();
  const items = itemRows.results ?? [];
  if (items.some(row=>!Number.isSafeInteger(row.total_paise)||row.total_paise<=0) ||
    (items.length > 0 && items.reduce((sum,row)=>sum+BigInt(row.total_paise),0n)!==BigInt(expense.subtotal_paise))) throw fail("item_total_mismatch");
  if (itemPayers) {
    const payers = await db.prepare(`SELECT i.total_paise FROM expense_items i JOIN expense_item_payers p ON p.item_id=i.id WHERE i.expense_id=? ORDER BY i.id`).bind(expenseId).all<{total_paise:number}>();
    const paid = payers.results ?? [];
    if (paid.some(row=>!Number.isSafeInteger(row.total_paise)||row.total_paise<=0) ||
      paid.reduce((sum,row)=>sum+BigInt(row.total_paise),0n)>BigInt(expense.total_paise)) throw fail("payer_total_mismatch");
  }
  const missing = await db.prepare(`SELECT 1 FROM expense_splits s LEFT JOIN group_financial_participants p
    ON p.group_id=? AND p.user_id=s.user_id WHERE s.expense_id=? AND p.id IS NULL LIMIT 1`).bind(groupId,expenseId).first();
  const missingConsumer = await db.prepare(`SELECT 1 FROM item_consumers c JOIN expense_items i ON i.id=c.item_id
    LEFT JOIN group_financial_participants p ON p.group_id=? AND p.user_id=c.user_id
    WHERE i.expense_id=? AND p.id IS NULL LIMIT 1`).bind(groupId,expenseId).first();
  const missingPayer = itemPayers ? await db.prepare(`SELECT 1 FROM expense_item_payers ep JOIN expense_items i ON i.id=ep.item_id
    LEFT JOIN group_financial_participants p ON p.group_id=? AND p.user_id=ep.paid_by_user_id
    WHERE i.expense_id=? AND p.id IS NULL LIMIT 1`).bind(groupId,expenseId).first() : null;
  if (missing || missingConsumer || missingPayer) throw fail("unmappable_identity");
}

async function backfillExpense(db: D1Database, groupId: number, exp: Expense, token: string, generation:number, itemPayers: boolean, itemCategory: boolean, expenseArchive: boolean): Promise<void> {
  await validateExpense(db,groupId,exp.id,itemPayers);
  const sourceCategory = itemCategory ? "i.category" : "'Other'";
  const archiveColumns=expenseArchive?",archived_at,archived_by_user_id,archive_reason":"";
  const archiveValues=expenseArchive?",e.archived_at,e.archived_by_user_id,e.archive_reason":"";
  const statements: D1PreparedStatement[] = [
    renewLease(db,groupId,token,generation),
    db.prepare(`INSERT OR IGNORE INTO group_financial_expenses
      (group_id,paid_by_participant_id,created_by_user_id,title,description,notes,category,split_method,subtotal_paise,tax_paise,tip_paise,discount_paise,total_paise,currency,expense_date,receipt_data_url,source_legacy_expense_id,idempotency_key,request_hash,created_at,updated_at${archiveColumns})
      SELECT e.group_id,p.id,e.created_by_user_id,e.title,COALESCE(e.description,''),COALESCE(e.notes,''),COALESCE(e.category,'Other'),e.split_method,e.subtotal_paise,e.tax_paise,e.tip_paise,e.discount_paise,e.total_paise,e.currency,e.expense_date,e.receipt_data_url,e.id,'legacy-expense:'||e.id,'legacy-expense:'||e.id,e.created_at,e.updated_at${archiveValues}
      FROM expenses e JOIN group_financial_participants p ON p.group_id=e.group_id AND p.user_id=e.paid_by_user_id WHERE e.id=? AND e.group_id=? AND ${ownsLeaseSql()}`)
      .bind(exp.id,groupId,groupId,token,generation),
    db.prepare(`INSERT OR IGNORE INTO group_financial_expense_items(group_id,expense_id,source_legacy_item_id,client_key,name,unit_price_paise,quantity,total_paise,category)
      SELECT e.group_id,fe.id,i.id,'legacy-item:'||i.id,i.name,i.unit_price_paise,i.quantity,i.total_paise,${sourceCategory}
      FROM expense_items i JOIN expenses e ON e.id=i.expense_id JOIN group_financial_expenses fe ON fe.source_legacy_expense_id=e.id
      WHERE e.id=? AND e.group_id=? AND ${ownsLeaseSql()}`).bind(exp.id,groupId,groupId,token,generation),
    db.prepare(`INSERT OR IGNORE INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise,item_subtotal_paise,shared_charges_paise,share_meta,source_legacy_split_id)
      SELECT e.group_id,fe.id,p.id,s.owed_paise,s.item_subtotal_paise,s.shared_charges_paise,COALESCE(s.share_meta,''),s.id
      FROM expense_splits s JOIN expenses e ON e.id=s.expense_id JOIN group_financial_expenses fe ON fe.source_legacy_expense_id=e.id
      JOIN group_financial_participants p ON p.group_id=e.group_id AND p.user_id=s.user_id WHERE e.id=? AND e.group_id=? AND ${ownsLeaseSql()}`).bind(exp.id,groupId,groupId,token,generation),
    db.prepare(`INSERT OR IGNORE INTO group_financial_item_consumers(group_id,item_id,participant_id,share_weight,allocated_paise,allocation_status,source_legacy_consumer_id)
      SELECT e.group_id,fi.id,p.id,c.share_weight,NULL,'legacy_not_recorded',c.id
      FROM item_consumers c JOIN expense_items i ON i.id=c.item_id JOIN expenses e ON e.id=i.expense_id
      JOIN group_financial_expense_items fi ON fi.source_legacy_item_id=i.id
      JOIN group_financial_participants p ON p.group_id=e.group_id AND p.user_id=c.user_id WHERE e.id=? AND e.group_id=? AND ${ownsLeaseSql()}`).bind(exp.id,groupId,groupId,token,generation),
  ];
  if (itemPayers) statements.push(db.prepare(`INSERT OR IGNORE INTO group_financial_item_payers(group_id,item_id,payer_participant_id,source_legacy_item_id)
    SELECT e.group_id,fi.id,p.id,li.id FROM expense_item_payers i JOIN expense_items li ON li.id=i.item_id
    JOIN expenses e ON e.id=li.expense_id JOIN group_financial_expense_items fi ON fi.source_legacy_item_id=li.id
    JOIN group_financial_participants p ON p.group_id=e.group_id AND p.user_id=i.paid_by_user_id
    WHERE e.id=? AND e.group_id=? AND ${ownsLeaseSql()}`).bind(exp.id,groupId,groupId,token,generation));
  statements.push(db.prepare(`UPDATE group_finance_backfill_runs SET last_expense_id=?,lease_expires_at=datetime('now','+3 minutes'),updated_at=datetime('now')
    WHERE group_id=? AND lease_token=? AND fencing_generation=? AND phase='expenses' AND lease_expires_at>datetime('now')`).bind(exp.id,groupId,token,generation));
  await db.batch(statements);
  await assertLease(db,groupId,token,generation);
}

async function mapSettlements(db: D1Database, groupId: number, after: number, token: string, generation:number): Promise<number> {
  const rows = await db.prepare("SELECT * FROM settlements WHERE group_id=? AND id>? ORDER BY id LIMIT 25").bind(groupId,after).all<Record<string, any>>();
  const settlements = rows.results ?? [];
  if (!settlements.length) {
    await db.prepare(`UPDATE group_finance_backfill_runs SET phase='reconcile',lease_expires_at=datetime('now','+3 minutes'),updated_at=datetime('now')
      WHERE group_id=? AND lease_token=? AND fencing_generation=? AND phase='settlements' AND lease_expires_at>datetime('now')`).bind(groupId,token,generation).run();
    await assertLease(db,groupId,token,generation);
    return 0;
  }
  const statements: D1PreparedStatement[] = [];
  statements.push(renewLease(db,groupId,token,generation));
  for (const s of settlements) {
    if (!Number.isSafeInteger(s.amount_paise) || s.amount_paise <= 0) throw fail("invalid_settlement_amount");
    const identities = await db.prepare(`SELECT COUNT(DISTINCT user_id) AS n FROM group_financial_participants
      WHERE group_id=? AND user_id IN (?,?,?)`).bind(groupId,s.payer_user_id,s.receiver_user_id,s.created_by).first<{ n:number }>();
    const requiredIdentities = new Set([s.payer_user_id,s.receiver_user_id,s.created_by]).size;
    if (identities?.n !== requiredIdentities) throw fail("unmappable_identity");
    statements.push(db.prepare(`INSERT OR IGNORE INTO group_financial_settlements(group_id,payer_participant_id,receiver_participant_id,amount_paise,payment_method,payment_channel,reference_code,status,created_by_user_id,source_legacy_settlement_id,idempotency_key,confirmed_at,notes,payment_date,created_at)
      SELECT s.group_id,p.id,r.id,s.amount_paise,s.payment_method,'outside_manual',COALESCE(s.reference_code,''),s.status,s.created_by,s.id,'legacy-settlement:'||s.id,s.confirmed_at,COALESCE(s.notes,''),substr(s.created_at,1,10),s.created_at
      FROM settlements s JOIN group_financial_participants p ON p.group_id=s.group_id AND p.user_id=s.payer_user_id
      JOIN group_financial_participants r ON r.group_id=s.group_id AND r.user_id=s.receiver_user_id WHERE s.id=? AND s.group_id=? AND ${ownsLeaseSql()}`)
      .bind(s.id,groupId,groupId,token,generation));
    statements.push(db.prepare(`INSERT OR IGNORE INTO group_financial_settlement_legacy_details(settlement_id,group_id,source_legacy_settlement_id,source_legacy_upi_uri)
      SELECT f.id,s.group_id,s.id,COALESCE(s.upi_uri,'') FROM settlements s JOIN group_financial_settlements f ON f.source_legacy_settlement_id=s.id
      WHERE s.id=? AND s.group_id=? AND ${ownsLeaseSql()}`).bind(s.id,groupId,groupId,token,generation));
  }
  const last = settlements[settlements.length - 1].id;
  statements.push(db.prepare(`UPDATE group_finance_backfill_runs SET last_settlement_id=?,lease_expires_at=datetime('now','+3 minutes'),updated_at=datetime('now')
    WHERE group_id=? AND lease_token=? AND fencing_generation=? AND phase='settlements' AND lease_expires_at>datetime('now')`).bind(last,groupId,token,generation));
  await db.batch(statements);
  await assertLease(db,groupId,token,generation);
  return settlements.length;
}

async function reconcile(db: D1Database, groupId: number, token: string, generation:number, itemPayers: boolean, itemCategory: boolean, expenseArchive: boolean): Promise<{ rows: number; checksum: string }> {
  await assertLease(db,groupId,token,generation);
  const allExpenseIds = await db.prepare("SELECT id FROM expenses WHERE group_id=? ORDER BY id").bind(groupId).all<{id:number}>();
  for (const row of allExpenseIds.results ?? []) await validateExpense(db,groupId,row.id,itemPayers);
  const payerCounts = itemPayers ? `
    (SELECT COUNT(*) FROM expense_item_payers p JOIN expense_items i ON i.id=p.item_id JOIN expenses e ON e.id=i.expense_id WHERE e.group_id=?) AS source_payers,
    (SELECT COUNT(*) FROM group_financial_item_payers p WHERE p.group_id=? AND p.source_legacy_item_id IS NOT NULL) AS target_payers,` : "0 AS source_payers,0 AS target_payers,";
  const checks = await db.prepare(`SELECT
    (SELECT COUNT(*) FROM expenses WHERE group_id=?) AS source_expenses,
    (SELECT COUNT(*) FROM group_financial_expenses WHERE group_id=? AND source_legacy_expense_id IS NOT NULL) AS target_expenses,
    (SELECT COUNT(*) FROM expense_items i JOIN expenses e ON e.id=i.expense_id WHERE e.group_id=?) AS source_items,
    (SELECT COUNT(*) FROM group_financial_expense_items i JOIN group_financial_expenses e ON e.id=i.expense_id WHERE e.group_id=? AND i.source_legacy_item_id IS NOT NULL) AS target_items,
    (SELECT COUNT(*) FROM expense_splits s JOIN expenses e ON e.id=s.expense_id WHERE e.group_id=?) AS source_shares,
    (SELECT COUNT(*) FROM group_financial_expense_shares s JOIN group_financial_expenses e ON e.id=s.expense_id WHERE e.group_id=? AND s.source_legacy_split_id IS NOT NULL) AS target_shares,
    (SELECT COUNT(*) FROM item_consumers c JOIN expense_items i ON i.id=c.item_id JOIN expenses e ON e.id=i.expense_id WHERE e.group_id=?) AS source_consumers,
    (SELECT COUNT(*) FROM group_financial_item_consumers c JOIN group_financial_expense_items i ON i.id=c.item_id WHERE c.group_id=? AND c.source_legacy_consumer_id IS NOT NULL) AS target_consumers,
    ${payerCounts}
    (SELECT COUNT(*) FROM settlements WHERE group_id=?) AS source_settlements,
    (SELECT COUNT(*) FROM group_financial_settlements WHERE group_id=? AND source_legacy_settlement_id IS NOT NULL) AS target_settlements,
    (SELECT COUNT(*) FROM group_financial_settlement_legacy_details WHERE group_id=?) AS target_settlement_details`)
    .bind(...(itemPayers
      ? [groupId,groupId,groupId,groupId,groupId,groupId,groupId,groupId,groupId,groupId,groupId,groupId,groupId]
      : [groupId,groupId,groupId,groupId,groupId,groupId,groupId,groupId,groupId,groupId,groupId])).first<Record<string, number>>();
  if (!checks ||
    checks.source_expenses !== checks.target_expenses || checks.source_items !== checks.target_items ||
    checks.source_shares !== checks.target_shares || checks.source_consumers !== checks.target_consumers ||
    (itemPayers && checks.source_payers !== checks.target_payers) ||
    checks.source_settlements !== checks.target_settlements || checks.source_settlements !== checks.target_settlement_details) throw fail("reconciliation_count_or_amount_mismatch");
  const sourceAmounts = await db.prepare("SELECT total_paise FROM expenses WHERE group_id=? ORDER BY id").bind(groupId).all<{total_paise:number}>();
  const targetAmounts = await db.prepare("SELECT total_paise FROM group_financial_expenses WHERE group_id=? AND source_legacy_expense_id IS NOT NULL ORDER BY source_legacy_expense_id").bind(groupId).all<{total_paise:number}>();
  const sumPaise = (rows: Array<{total_paise:number}>) => rows.reduce((sum,row)=>{
    if (!Number.isSafeInteger(row.total_paise) || row.total_paise<0) throw fail("invalid_source_amount");
    return sum+BigInt(row.total_paise);
  },0n);
  const sourcePaise=sumPaise(sourceAmounts.results ?? []), targetPaise=sumPaise(targetAmounts.results ?? []);
  if (sourcePaise!==targetPaise) throw fail("reconciliation_count_or_amount_mismatch");

  const sourceItemCategory = itemCategory ? "i.category" : "'Other'";
  const mismatch = await db.prepare(`SELECT 1 FROM expenses e LEFT JOIN group_financial_expenses f ON f.source_legacy_expense_id=e.id
    WHERE e.group_id=? AND (f.id IS NULL OR f.group_id<>e.group_id OR f.total_paise<>e.total_paise OR f.subtotal_paise<>e.subtotal_paise
      OR f.tax_paise<>e.tax_paise OR f.tip_paise<>e.tip_paise OR f.discount_paise<>e.discount_paise
      OR f.created_by_user_id<>e.created_by_user_id OR f.expense_date<>e.expense_date
      OR f.title<>e.title OR f.description<>COALESCE(e.description,'') OR f.notes<>COALESCE(e.notes,'') OR f.category<>COALESCE(e.category,'Other')
      OR f.split_method<>e.split_method OR f.currency<>e.currency OR f.receipt_data_url IS NOT e.receipt_data_url OR f.created_at<>e.created_at OR f.updated_at<>e.updated_at
      OR NOT EXISTS (SELECT 1 FROM group_financial_participants p WHERE p.id=f.paid_by_participant_id AND p.user_id=e.paid_by_user_id))
    UNION ALL SELECT 1 FROM expense_splits s JOIN expenses e ON e.id=s.expense_id
      LEFT JOIN group_financial_expense_shares f ON f.source_legacy_split_id=s.id
      WHERE e.group_id=? AND (f.id IS NULL OR f.owed_paise<>s.owed_paise OR f.item_subtotal_paise<>s.item_subtotal_paise
       OR f.shared_charges_paise<>s.shared_charges_paise OR f.share_meta<>COALESCE(s.share_meta,'')
       OR f.expense_id<>(SELECT ce.id FROM group_financial_expenses ce WHERE ce.source_legacy_expense_id=e.id)
       OR NOT EXISTS (SELECT 1 FROM group_financial_participants p WHERE p.id=f.participant_id AND p.user_id=s.user_id))
    UNION ALL SELECT 1 FROM expense_items i JOIN expenses e ON e.id=i.expense_id
      LEFT JOIN group_financial_expense_items f ON f.source_legacy_item_id=i.id
      WHERE e.group_id=? AND (f.id IS NULL OR f.name<>i.name OR f.unit_price_paise<>i.unit_price_paise OR f.quantity<>i.quantity OR f.total_paise<>i.total_paise OR f.category<>${sourceItemCategory}
       OR f.expense_id<>(SELECT ce.id FROM group_financial_expenses ce WHERE ce.source_legacy_expense_id=e.id))
    UNION ALL SELECT 1 FROM item_consumers c JOIN expense_items i ON i.id=c.item_id JOIN expenses e ON e.id=i.expense_id
      LEFT JOIN group_financial_item_consumers f ON f.source_legacy_consumer_id=c.id
      WHERE e.group_id=? AND (f.id IS NULL OR f.share_weight<>c.share_weight OR f.allocated_paise IS NOT NULL OR f.allocation_status<>'legacy_not_recorded'
       OR f.item_id<>(SELECT ci.id FROM group_financial_expense_items ci WHERE ci.source_legacy_item_id=i.id)
       OR NOT EXISTS (SELECT 1 FROM group_financial_participants p WHERE p.id=f.participant_id AND p.user_id=c.user_id))
    UNION ALL SELECT 1 FROM settlements s LEFT JOIN group_financial_settlements f ON f.source_legacy_settlement_id=s.id
      WHERE s.group_id=? AND (f.id IS NULL OR f.amount_paise<>s.amount_paise OR f.status<>s.status OR f.payment_method<>s.payment_method
       OR f.reference_code<>COALESCE(s.reference_code,'') OR f.created_by_user_id<>s.created_by OR f.confirmed_at IS NOT s.confirmed_at
       OR f.notes<>COALESCE(s.notes,'') OR f.created_at<>s.created_at OR f.payment_date<>substr(s.created_at,1,10)
       OR NOT EXISTS (SELECT 1 FROM group_financial_participants p WHERE p.id=f.payer_participant_id AND p.user_id=s.payer_user_id)
       OR NOT EXISTS (SELECT 1 FROM group_financial_participants p WHERE p.id=f.receiver_participant_id AND p.user_id=s.receiver_user_id)
       OR NOT EXISTS (SELECT 1 FROM group_financial_settlement_legacy_details d WHERE d.settlement_id=f.id AND d.group_id=s.group_id AND d.source_legacy_settlement_id=s.id AND d.source_legacy_upi_uri=COALESCE(s.upi_uri,''))) LIMIT 1`).bind(groupId,groupId,groupId,groupId,groupId).first();
  if (mismatch) throw fail("reconciliation_record_mismatch");
  if (itemPayers) {
    const payerMismatch = await db.prepare(`SELECT 1 FROM expense_item_payers p JOIN expense_items i ON i.id=p.item_id JOIN expenses e ON e.id=i.expense_id
      LEFT JOIN group_financial_item_payers fp ON fp.source_legacy_item_id=i.id
      LEFT JOIN group_financial_participants gp ON gp.id=fp.payer_participant_id
      WHERE e.group_id=? AND (fp.item_id IS NULL OR gp.user_id<>p.paid_by_user_id) LIMIT 1`).bind(groupId).first();
    if (payerMismatch) throw fail("reconciliation_payer_mismatch");
  }
  const legacyCredit = itemPayers
    ? "e.total_paise-COALESCE((SELECT SUM(i.total_paise) FROM expense_items i JOIN expense_item_payers p ON p.item_id=i.id WHERE i.expense_id=e.id),0)"
    : "e.total_paise";
  const legacyActive=expenseArchive?" AND archived_at IS NULL":"";
  const sourceBalanceRows = await db.prepare(`SELECT user_id,delta FROM (
    SELECT e.paid_by_user_id AS user_id,${legacyCredit} AS delta
      FROM expenses e WHERE e.group_id=?${legacyActive.replaceAll("archived_at","e.archived_at")}
    ${itemPayers ? `UNION ALL SELECT p.paid_by_user_id,i.total_paise FROM expense_item_payers p JOIN expense_items i ON i.id=p.item_id JOIN expenses e ON e.id=i.expense_id WHERE e.group_id=?${legacyActive.replaceAll("archived_at","e.archived_at")}` : ""}
    UNION ALL SELECT s.user_id,-s.owed_paise FROM expense_splits s JOIN expenses e ON e.id=s.expense_id WHERE e.group_id=?${legacyActive.replaceAll("archived_at","e.archived_at")}
    UNION ALL SELECT s.payer_user_id,-s.amount_paise FROM settlements s WHERE s.group_id=? AND s.status='confirmed'
    UNION ALL SELECT s.receiver_user_id,s.amount_paise FROM settlements s WHERE s.group_id=? AND s.status='confirmed'
  )`).bind(...(itemPayers ? [groupId,groupId,groupId,groupId,groupId] : [groupId,groupId,groupId,groupId])).all<{user_id:number;delta:number}>();
  const canonicalCredit = itemPayers
    ? "e.total_paise-COALESCE((SELECT SUM(i.total_paise) FROM group_financial_item_payers ip JOIN group_financial_expense_items i ON i.id=ip.item_id WHERE i.expense_id=e.id),0)"
    : "e.total_paise";
  const canonicalBalanceRows = await db.prepare(`SELECT p.user_id,delta FROM (
    SELECT e.paid_by_participant_id AS participant_id,${canonicalCredit} AS delta
      FROM group_financial_expenses e WHERE e.group_id=? AND e.archived_at IS NULL AND e.source_legacy_expense_id IS NOT NULL
    ${itemPayers ? `UNION ALL SELECT ip.payer_participant_id,i.total_paise FROM group_financial_item_payers ip JOIN group_financial_expense_items i ON i.id=ip.item_id JOIN group_financial_expenses e ON e.id=i.expense_id WHERE e.group_id=? AND e.archived_at IS NULL AND e.source_legacy_expense_id IS NOT NULL` : ""}
    UNION ALL SELECT s.participant_id,-s.owed_paise FROM group_financial_expense_shares s JOIN group_financial_expenses e ON e.id=s.expense_id WHERE e.group_id=? AND e.archived_at IS NULL AND e.source_legacy_expense_id IS NOT NULL
    UNION ALL SELECT s.payer_participant_id,-s.amount_paise FROM group_financial_settlements s WHERE s.group_id=? AND s.status='confirmed' AND s.source_legacy_settlement_id IS NOT NULL
    UNION ALL SELECT s.receiver_participant_id,s.amount_paise FROM group_financial_settlements s WHERE s.group_id=? AND s.status='confirmed' AND s.source_legacy_settlement_id IS NOT NULL
  ) rows JOIN group_financial_participants p ON p.id=rows.participant_id`).bind(...(itemPayers ? [groupId,groupId,groupId,groupId,groupId] : [groupId,groupId,groupId,groupId])).all<{user_id:number;delta:number}>();
  const accumulate = (rows: Array<{user_id:number;delta:number}>) => {
    const sums = new Map<number,bigint>();
    for (const row of rows) {
      if (!Number.isSafeInteger(row.user_id) || !Number.isSafeInteger(row.delta)) throw fail("balance_overflow");
      sums.set(row.user_id,(sums.get(row.user_id) ?? 0n)+BigInt(row.delta));
    }
    return sums;
  };
  const sourceBalances = accumulate(sourceBalanceRows.results ?? []);
  const canonicalBalances = accumulate(canonicalBalanceRows.results ?? []);
  for (const userId of new Set([...sourceBalances.keys(),...canonicalBalances.keys()])) {
    if ((sourceBalances.get(userId) ?? 0n) !== (canonicalBalances.get(userId) ?? 0n)) throw fail("reconciliation_balance_mismatch");
  }
  const sourceRows = Number(checks.source_expenses)+Number(checks.source_items)+Number(checks.source_shares)+Number(checks.source_consumers)+Number(checks.source_settlements)+(itemPayers ? Number(checks.source_payers) : 0);
  const checksum = `${checks.source_expenses}:${checks.source_items}:${checks.source_shares}:${checks.source_consumers}:${checks.source_settlements}:${sourcePaise}`;
  await db.batch([
    renewLease(db,groupId,token,generation),
    db.prepare(`UPDATE group_finance_backfill_state SET status='ready',source_row_count=?,source_paise_checksum=?,completed_at=datetime('now'),error_code=NULL WHERE group_id=? AND status='running' AND ${ownsLeaseSql()}`).bind(sourceRows,checksum,groupId,groupId,token,generation),
    db.prepare(`UPDATE group_finance_backfill_runs SET phase='complete',lease_token=NULL,lease_expires_at=NULL,last_error_code=NULL,updated_at=datetime('now') WHERE group_id=? AND lease_token=? AND fencing_generation=? AND lease_expires_at>datetime('now')`).bind(groupId,token,generation),
  ]);
  const completed=await db.prepare("SELECT 1 FROM group_finance_backfill_runs WHERE group_id=? AND phase='complete' AND fencing_generation=? AND lease_token IS NULL").bind(groupId,generation).first();
  if(!completed)throw fail("backfill_lease_lost");
  return { rows: sourceRows, checksum };
}

async function runBackfill(db: D1Database, groupId: number, userId: number, schema: { itemPayers: boolean; itemCategory: boolean; expenseArchive: boolean }) {
  const control = await db.prepare("SELECT phase FROM group_finance_write_control WHERE group_id=?").bind(groupId).first<{phase:string}>();
  if (control?.phase === "blocked") throw fail("group_blocked_requires_reviewed_recovery");
  if (control?.phase === "canonical") return { status:"canonical" as const, canonicalWritesEnabled:control && false };
  const token = crypto.randomUUID();
  let run = await acquire(db,groupId,userId,token);
  if (!run) return { status: "busy" as const };
  const generation=Number(run.fencing_generation);
  if (run.phase === "complete") {
    await db.prepare(`UPDATE group_finance_backfill_runs SET phase='reconcile'
      WHERE group_id=? AND lease_token=? AND fencing_generation=? AND lease_expires_at>datetime('now')`).bind(groupId,token,generation).run();
    await assertLease(db,groupId,token,generation);
    run.phase = "reconcile";
  }
  try {
    if (run.phase === "participants") { await mapParticipants(db,groupId,token,generation); run.phase = "expenses"; run.last_expense_id = 0; }
    if (run.phase === "expenses") {
      const batch = await db.prepare("SELECT * FROM expenses WHERE group_id=? AND id>? ORDER BY id LIMIT 1").bind(groupId,run.last_expense_id).all<Expense>();
      const expense = batch.results?.[0];
      if (expense) {
        await backfillExpense(db,groupId,expense,token,generation,schema.itemPayers,schema.itemCategory,schema.expenseArchive);
        const next = await db.prepare("SELECT last_expense_id FROM group_finance_backfill_runs WHERE group_id=? AND fencing_generation=?").bind(groupId,generation).first<{last_expense_id:number}>();
        await release(db,groupId,token,generation);
        return { status:"progress" as const, phase:"expenses", cursor:next?.last_expense_id ?? expense.id };
      }
      await db.prepare(`UPDATE group_finance_backfill_runs SET phase='settlements',last_settlement_id=0,updated_at=datetime('now') WHERE group_id=? AND lease_token=? AND fencing_generation=? AND lease_expires_at>datetime('now')`).bind(groupId,token,generation).run();
      await assertLease(db,groupId,token,generation);
      await assertLease(db,groupId,token,generation);
      run.phase = "settlements"; run.last_settlement_id = 0;
    }
    if (run.phase === "settlements") {
      const count = await mapSettlements(db,groupId,run.last_settlement_id,token,generation);
      if (count) {
        const next = await db.prepare("SELECT last_settlement_id FROM group_finance_backfill_runs WHERE group_id=? AND fencing_generation=?").bind(groupId,generation).first<{last_settlement_id:number}>();
        await release(db,groupId,token,generation);
        return { status:"progress" as const,phase:"settlements",cursor:next?.last_settlement_id ?? 0 };
      }
      run.phase = "reconcile";
    }
    if (run.phase === "reconcile") return { status:"ready" as const,...await reconcile(db,groupId,token,generation,schema.itemPayers,schema.itemCategory,schema.expenseArchive) };
    await release(db,groupId,token,generation);
    return { status:"ready" as const };
  } catch (error) {
    const code = (error as {code?:string})?.code;
    if (code) await db.batch([
      db.prepare(`UPDATE group_finance_backfill_state SET status='blocked',error_code=? WHERE group_id=? AND ${ownsLeaseSql()}`).bind(code,groupId,groupId,token,generation),
      db.prepare(`UPDATE group_finance_write_control SET phase='blocked',block_reason=?,generation=generation+1,updated_at=datetime('now') WHERE group_id=? AND phase='backfill' AND ${ownsLeaseSql()}`).bind(code,groupId,groupId,token,generation),
      db.prepare(`UPDATE group_finance_backfill_runs SET last_error_code=?,lease_token=NULL,lease_expires_at=NULL,updated_at=datetime('now') WHERE group_id=? AND lease_token=? AND fencing_generation=? AND lease_expires_at>datetime('now')`).bind(code,groupId,token,generation),
    ]);
    else await release(db,groupId,token,generation);
    throw error;
  }
}

async function release(db: D1Database, groupId: number, token: string, generation:number) {
  await db.prepare(`UPDATE group_finance_backfill_runs SET lease_token=NULL,lease_expires_at=NULL,updated_at=datetime('now') WHERE group_id=? AND lease_token=? AND fencing_generation=?`).bind(groupId,token,generation).run();
}

export async function handleGroupFinanceBackfill(request: Request, env: BackfillEnv): Promise<Response | null> {
  const pathMatch = new URL(request.url).pathname.match(/^\/api\/group-finance\/groups\/(\d+)\/(backfill|recovery)$/);
  if (!pathMatch) return null;
  const user = await userFor(request,env);
  if (!user) return json({error:"Authentication required."},401);
  const groupId = Number(pathMatch[1]);
  if (!Number.isSafeInteger(groupId) || groupId <= 0) return json({error:"Invalid group."},400);
  const membership = await env.DB.prepare("SELECT role FROM group_members WHERE group_id=? AND user_id=?").bind(groupId,user.id).first<{role:string}>();
  if (!membership || membership.role !== "admin") return json({error:"Group administrator permission required."},403);
  if(pathMatch[2]==="recovery")return handleRecovery(request,env,groupId,user.id);
  if(request.method!=="POST")return json({error:"Method not allowed."},405);
  try {
    const schema = await requireSchema(env.DB);
    const result = await runBackfill(env.DB,groupId,user.id,schema);
    return result.status === "busy" ? json({error:"A backfill is already running for this group."},409) : json(result,result.status === "progress" ? 202 : 200);
  } catch (error) {
    const code = (error as {code?:string})?.code;
    if (code === "required_migration_missing") return json({error:"Required additive group-finance migrations are not installed."},409);
    return json({error: code ?? "Backfill failed; retry is safe and source records were preserved."},code ? 409 : 500);
  }
}

async function handleRecovery(request:Request,env:BackfillEnv,groupId:number,actorId:number):Promise<Response>{
  if(!(await tableExists(env.DB,"group_finance_recovery_events")))return json({error:"Recovery audit migration is not installed."},409);
  if(request.method==="GET"){
    const [control,backfillState,run,lease,backfillToken,operations,counts]=await Promise.all([
      env.DB.prepare("SELECT phase,settlement_mode,balances_ready,block_reason,generation,updated_at FROM group_finance_write_control WHERE group_id=?").bind(groupId).first<Record<string,unknown>>(),
      env.DB.prepare("SELECT status,source_row_count,source_paise_checksum,completed_at,error_code FROM group_finance_backfill_state WHERE group_id=?").bind(groupId).first<Record<string,unknown>>(),
      env.DB.prepare(`SELECT phase,last_expense_id,last_settlement_id,fencing_generation,started_by_user_id,last_error_code,updated_at,
        CASE WHEN lease_token IS NULL THEN 0 ELSE 1 END AS lease_present,
        CASE WHEN lease_token IS NOT NULL AND lease_expires_at<=datetime('now') THEN 1 ELSE 0 END AS lease_expired
        FROM group_finance_backfill_runs WHERE group_id=?`).bind(groupId).first<Record<string,unknown>>(),
      env.DB.prepare("SELECT token,actor_user_id,operation_type,started_at FROM group_finance_writer_leases WHERE group_id=?").bind(groupId).first<Record<string,unknown>>(),
      env.DB.prepare("SELECT lease_token FROM group_finance_backfill_runs WHERE group_id=?").bind(groupId).first<{lease_token:string|null}>(),
      env.DB.prepare(`SELECT id,actor_user_id,idempotency_key,operation_type,target_expense_id,result_expense_id,result_settlement_id,created_at,
        CASE WHEN completed_at IS NOT NULL AND result_json IS NOT NULL
          AND (result_expense_id IS NULL OR EXISTS(SELECT 1 FROM expenses e WHERE e.id=result_expense_id AND e.group_id=group_legacy_financial_operations.group_id))
          AND (result_settlement_id IS NULL OR EXISTS(SELECT 1 FROM settlements s WHERE s.id=result_settlement_id AND s.group_id=group_legacy_financial_operations.group_id))
          THEN 'complete' ELSE 'uncertain' END AS journal_state
        FROM group_legacy_financial_operations WHERE group_id=? ORDER BY id`).bind(groupId).all<Record<string,unknown>>(),
      env.DB.prepare(`SELECT (SELECT COUNT(*) FROM expenses WHERE group_id=?) AS legacy_expenses,
        (SELECT COUNT(*) FROM settlements WHERE group_id=?) AS legacy_settlements,
        (SELECT COUNT(*) FROM group_financial_expenses WHERE group_id=?) AS canonical_expenses,
        (SELECT COUNT(*) FROM group_financial_settlements WHERE group_id=?) AS canonical_settlements`).bind(groupId,groupId,groupId,groupId).first<Record<string,number>>(),
    ]);
    const key=`inspect:${crypto.randomUUID()}`,digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify({groupId,control,backfillState,run,lease,operations:operations.results,counts})));
    const requestHash=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,"0")).join("");
    const tokenToHash=String(backfillToken?.lease_token??(lease as any)?.token??"");
    const tokenDigest=tokenToHash?await crypto.subtle.digest("SHA-256",new TextEncoder().encode(tokenToHash)):null;
    const leaseTokenHash=tokenDigest?[...new Uint8Array(tokenDigest)].map(x=>x.toString(16).padStart(2,"0")).join(""):null;
    await env.DB.prepare(`INSERT INTO group_finance_recovery_events(group_id,actor_user_id,action,idempotency_key,request_hash,inspected_phase,inspected_backfill_generation,inspected_lease_token_hash,inspected_operation_id,outcome)
      VALUES(?,?,'inspect',?,?,?,?,?,?,'inspection_recorded')`).bind(groupId,actorId,key,requestHash,String((control as any)?.phase??"unknown"),Number((run as any)?.fencing_generation??0),leaseTokenHash,
        Number((operations.results??[]).find(row=>row.journal_state==="uncertain")?.id)||null).run();
    const operationRows=operations.results??[],unresolvedOperationIds=operationRows.filter(row=>row.journal_state==="uncertain").map(row=>row.id);
    const recoverableBackfill=control?.phase==="backfill"&&Boolean((run as any)?.lease_expired)&&!lease&&!unresolvedOperationIds.length;
    const safeLease=lease?{...lease,token:undefined}:null;
    return json({groupId,control:control??null,backfillState:backfillState??null,backfillRun:run??null,writerLease:safeLease?{present:true,...safeLease}:null,
      backfillRecoveryState:recoverableBackfill?"recoverable":"review_required_or_not_running",operations:operationRows,counts:counts??null,unresolvedOperationIds});
  }
  if(request.method!=="POST")return json({error:"Method not allowed."},405);
  let body:any;try{body=await request.json();}catch{return json({error:"Invalid recovery request."},400);}
  const action=String(body?.action??""),key=String(body?.idempotencyKey??"").trim(),reason=String(body?.reason??"").trim().slice(0,500);
  if(!["fence_abandoned_backfill","mark_uncertain_blocked","block_legacy_writer_group"].includes(action)||key.length<8||key.length>128||reason.length<8)return json({error:"A supported recovery action, reason, and idempotency key are required."},400);
  const hashInput=JSON.stringify({groupId,action,reason});const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(hashInput));
  const requestHash=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,"0")).join("");
  const prior=await env.DB.prepare("SELECT request_hash,outcome FROM group_finance_recovery_events WHERE group_id=? AND actor_user_id=? AND idempotency_key=?").bind(groupId,actorId,key).first<{request_hash:string;outcome:string}>();
  if(prior)return prior.request_hash===requestHash?json({ok:true,outcome:prior.outcome,replayed:true}):json({error:"Recovery idempotency key conflicts with an earlier decision."},409);
  const control=await env.DB.prepare("SELECT phase FROM group_finance_write_control WHERE group_id=?").bind(groupId).first<{phase:string}>();
  const run=await env.DB.prepare("SELECT lease_token,fencing_generation FROM group_finance_backfill_runs WHERE group_id=?").bind(groupId).first<{lease_token:string|null;fencing_generation:number}>();
  const writerLease=await env.DB.prepare("SELECT token,actor_user_id,operation_type,started_at FROM group_finance_writer_leases WHERE group_id=?").bind(groupId).first<{token:string;actor_user_id:number;operation_type:string;started_at:string}>();
  const uncertain=await env.DB.prepare(`SELECT o.id FROM group_legacy_financial_operations o WHERE o.group_id=? AND (o.completed_at IS NULL OR o.result_json IS NULL
    OR (o.result_expense_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM expenses e WHERE e.id=o.result_expense_id AND e.group_id=o.group_id))
    OR (o.result_settlement_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM settlements s WHERE s.id=o.result_settlement_id AND s.group_id=o.group_id))) ORDER BY o.id LIMIT 1`).bind(groupId).first<{id:number}>();
  if(action==="fence_abandoned_backfill"){
    if(control?.phase!=="backfill"||!run?.lease_token||uncertain)return json({error:"Backfill takeover requires an expired lease, a consistent completed operation journal, and backfill phase."},409);
    const nextGeneration=Number(run.fencing_generation)+1;
    const leaseTokenHash=await sha256Text(run.lease_token);
    await env.DB.batch([
      env.DB.prepare(`UPDATE group_finance_backfill_runs SET fencing_generation=fencing_generation+1,lease_token=NULL,lease_expires_at=NULL,updated_at=datetime('now')
        WHERE group_id=? AND lease_token=? AND fencing_generation=? AND lease_expires_at<=datetime('now')
          AND EXISTS(SELECT 1 FROM group_finance_write_control c WHERE c.group_id=? AND c.phase='backfill')
          AND NOT EXISTS(SELECT 1 FROM group_finance_writer_leases WHERE group_id=?)
          AND NOT EXISTS(SELECT 1 FROM group_legacy_financial_operations o WHERE o.group_id=? AND (o.completed_at IS NULL OR o.result_json IS NULL))`).bind(groupId,run.lease_token,run.fencing_generation,groupId,groupId,groupId),
      env.DB.prepare(`INSERT INTO group_finance_recovery_events(group_id,actor_user_id,action,idempotency_key,request_hash,reason,inspected_phase,inspected_backfill_generation,inspected_lease_token_hash,outcome)
        SELECT ?,?,'fence_abandoned_backfill',?,?,?,?,?,?,'backfill_generation_fenced'
        WHERE EXISTS(SELECT 1 FROM group_finance_backfill_runs r WHERE r.group_id=? AND r.fencing_generation=? AND r.lease_token IS NULL AND r.phase<>'complete')
          AND EXISTS(SELECT 1 FROM group_finance_write_control c WHERE c.group_id=? AND c.phase='backfill')
          AND NOT EXISTS(SELECT 1 FROM group_finance_writer_leases WHERE group_id=?)
          AND NOT EXISTS(SELECT 1 FROM group_legacy_financial_operations o WHERE o.group_id=? AND (o.completed_at IS NULL OR o.result_json IS NULL))
          AND NOT EXISTS(SELECT 1 FROM group_finance_recovery_events e WHERE e.group_id=? AND e.action='fence_abandoned_backfill' AND e.inspected_backfill_generation=?)
          AND EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=? AND gm.user_id=? AND gm.role='admin')
        ON CONFLICT(group_id,actor_user_id,idempotency_key) DO NOTHING`)
        .bind(groupId,actorId,key,requestHash,reason,control.phase,Number(run.fencing_generation),leaseTokenHash,groupId,nextGeneration,groupId,groupId,groupId,groupId,Number(run.fencing_generation),groupId,actorId),
    ]);
  }else if(action==="block_legacy_writer_group"){
    if(control?.phase!=="legacy"||!writerLease)return json({error:"This action requires a legacy group with a recorded writer lease."},409);
    const leaseTokenHash=await sha256Text(writerLease.token);
    await env.DB.batch([
      env.DB.prepare(`UPDATE group_finance_write_control SET phase='blocked',block_reason='legacy_writer_requires_review',generation=generation+1,updated_at=datetime('now')
        WHERE group_id=? AND phase='legacy' AND EXISTS(SELECT 1 FROM group_finance_writer_leases WHERE group_id=? AND token=?)`).bind(groupId,groupId,writerLease.token),
      env.DB.prepare(`INSERT INTO group_finance_backfill_state(group_id,status,error_code) SELECT ?,'blocked','legacy_writer_requires_review'
        WHERE EXISTS(SELECT 1 FROM group_finance_write_control WHERE group_id=? AND phase='blocked' AND block_reason='legacy_writer_requires_review')
        ON CONFLICT(group_id) DO UPDATE SET status='blocked',error_code='legacy_writer_requires_review',completed_at=NULL`).bind(groupId,groupId),
      env.DB.prepare(`UPDATE group_finance_backfill_runs SET fencing_generation=fencing_generation+1,lease_token=NULL,lease_expires_at=NULL,last_error_code='legacy_writer_requires_review',updated_at=datetime('now')
        WHERE group_id=? AND EXISTS(SELECT 1 FROM group_finance_write_control c WHERE c.group_id=? AND c.phase='blocked')`).bind(groupId,groupId),
      env.DB.prepare(`INSERT INTO group_finance_recovery_events(group_id,actor_user_id,action,idempotency_key,request_hash,reason,inspected_phase,inspected_backfill_generation,inspected_lease_token_hash,inspected_writer_actor_user_id,inspected_writer_operation_type,inspected_writer_started_at,outcome)
        SELECT ?,?,'block_legacy_writer_group',?,?,?,?,?,?,?,?,?,'group_blocked_writer_lease_preserved'
        WHERE EXISTS(SELECT 1 FROM group_finance_write_control WHERE group_id=? AND phase='blocked' AND block_reason='legacy_writer_requires_review')
          AND EXISTS(SELECT 1 FROM group_finance_writer_leases WHERE group_id=? AND token=?)
          AND EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=? AND gm.user_id=? AND gm.role='admin')
        ON CONFLICT(group_id,actor_user_id,idempotency_key) DO NOTHING`).bind(groupId,actorId,key,requestHash,reason,String(control.phase),run?Number(run.fencing_generation):null,leaseTokenHash,writerLease.actor_user_id,writerLease.operation_type,writerLease.started_at,groupId,groupId,writerLease.token,groupId,actorId),
    ]);
  }else{
    if(!uncertain||control?.phase==="canonical")return json({error:"This action only applies to an unresolved operation outside canonical mode."},409);
    const nextGeneration=run?Number(run.fencing_generation)+1:null;
    const leaseTokenHash=run?.lease_token?await sha256Text(run.lease_token):null;
    await env.DB.batch([
      env.DB.prepare(`UPDATE group_finance_write_control SET phase='blocked',block_reason='uncertain_legacy_operation',generation=generation+1,updated_at=datetime('now')
        WHERE group_id=? AND phase IN ('legacy','backfill') AND EXISTS(SELECT 1 FROM group_legacy_financial_operations o WHERE o.group_id=? AND (o.completed_at IS NULL OR o.result_json IS NULL
          OR (o.result_expense_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM expenses e WHERE e.id=o.result_expense_id AND e.group_id=o.group_id))
          OR (o.result_settlement_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM settlements s WHERE s.id=o.result_settlement_id AND s.group_id=o.group_id))))`).bind(groupId,groupId),
      env.DB.prepare(`INSERT INTO group_finance_backfill_state(group_id,status,error_code) SELECT ?,'blocked','uncertain_legacy_operation'
        WHERE EXISTS(SELECT 1 FROM group_finance_write_control WHERE group_id=? AND phase='blocked' AND block_reason='uncertain_legacy_operation')
        ON CONFLICT(group_id) DO UPDATE SET status='blocked',error_code='uncertain_legacy_operation',completed_at=NULL`).bind(groupId,groupId),
      env.DB.prepare(`UPDATE group_finance_backfill_runs SET fencing_generation=fencing_generation+1,lease_token=NULL,lease_expires_at=NULL,last_error_code='uncertain_legacy_operation',updated_at=datetime('now')
        WHERE group_id=? AND (? IS NULL OR fencing_generation=?) AND EXISTS(SELECT 1 FROM group_finance_write_control c WHERE c.group_id=? AND c.phase='blocked')`).bind(groupId,run?Number(run.fencing_generation):null,run?Number(run.fencing_generation):null,groupId),
      env.DB.prepare(`INSERT INTO group_finance_recovery_events(group_id,actor_user_id,action,idempotency_key,request_hash,reason,inspected_phase,inspected_backfill_generation,inspected_lease_token_hash,inspected_operation_id,outcome)
        SELECT ?,?,'mark_uncertain_blocked',?,?,?,?,?,?,?,'group_blocked_for_review'
        WHERE EXISTS(SELECT 1 FROM group_finance_write_control WHERE group_id=? AND phase='blocked' AND block_reason='uncertain_legacy_operation')
          AND EXISTS(SELECT 1 FROM group_legacy_financial_operations o WHERE o.id=? AND o.group_id=? AND (o.completed_at IS NULL OR o.result_json IS NULL
            OR (o.result_expense_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM expenses e WHERE e.id=o.result_expense_id AND e.group_id=o.group_id))
            OR (o.result_settlement_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM settlements s WHERE s.id=o.result_settlement_id AND s.group_id=o.group_id))))
          AND EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=? AND gm.user_id=? AND gm.role='admin')
        ON CONFLICT(group_id,actor_user_id,idempotency_key) DO NOTHING`)
        .bind(groupId,actorId,key,requestHash,reason,String(control?.phase??"unknown"),run?Number(run.fencing_generation):null,leaseTokenHash,uncertain.id,groupId,uncertain.id,groupId,groupId,actorId),
    ]);
  }
  const saved=await env.DB.prepare("SELECT request_hash,outcome FROM group_finance_recovery_events WHERE group_id=? AND actor_user_id=? AND idempotency_key=?").bind(groupId,actorId,key).first<{request_hash:string;outcome:string}>();
  if(saved?.request_hash!==requestHash)return json({error:"Recovery preconditions changed; no recovery event was committed."},409);
  return json({ok:true,outcome:saved.outcome});
}
