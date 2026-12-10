import "dotenv/config";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

if (process.env.NODE_ENV === "production" || process.env.ALLOW_LOCAL_FINANCE_BACKFILL !== "true") {
  throw new Error("This utility is limited to an explicitly approved local/disposable SQLite database. Set ALLOW_LOCAL_FINANCE_BACKFILL=true and never run it against production.");
}
const databasePath = process.env.DB_PATH?.trim();
if (!databasePath || databasePath === ":memory:") throw new Error("Set DB_PATH to the intended existing local database file.");
if (!fs.existsSync(path.resolve(databasePath))) throw new Error(`Database file does not exist: ${path.resolve(databasePath)}`);

const { db, initializeDatabase } = await import("../server/db.ts");
type Row = Record<string, any>;
const hasItemPayers = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='expense_item_payers'").get();
const hasItemCategory = !!(db.prepare("PRAGMA table_info(expense_items)").all() as Row[]).some(column => column.name === "category");
initializeDatabase();
const byGroup = db.prepare(`SELECT id FROM groups WHERE (? IS NULL OR id = ?) ORDER BY id`);
const selectedGroup = process.env.GROUP_ID ? Number(process.env.GROUP_ID) : null;
if (selectedGroup !== null && (!Number.isSafeInteger(selectedGroup) || selectedGroup <= 0)) throw new Error("GROUP_ID must be a positive integer.");

function userName(userId: number): string {
  const row = db.prepare("SELECT full_name FROM users WHERE id = ?").get(userId) as { full_name: string } | undefined;
  if (!row) throw new Error(`Historical finance source references missing user ${userId}.`);
  return row.full_name;
}

function participant(groupId: number, userId: number | null, guestId: number | null): number {
  if (userId !== null) {
    const name = userName(userId);
    db.prepare(`INSERT INTO group_financial_participants (group_id,user_id,display_name_snapshot)
      VALUES (?,?,?) ON CONFLICT(group_id,user_id) WHERE user_id IS NOT NULL DO NOTHING`).run(groupId, userId, name);
    return (db.prepare(`SELECT id FROM group_financial_participants WHERE group_id=? AND user_id=?`).get(groupId, userId) as { id: number }).id;
  }
  if (guestId === null) throw new Error("Participant source has neither a member nor guest identity.");
  const guest = db.prepare("SELECT display_name,linked_user_id FROM guest_members WHERE id=? AND group_id=?").get(guestId, groupId) as { display_name: string; linked_user_id: number | null } | undefined;
  if (!guest) throw new Error(`Historical finance source references missing guest ${guestId}.`);
  const canonicalId = guest.linked_user_id === null ? null : participant(groupId, guest.linked_user_id, null);
  db.prepare(`INSERT INTO group_financial_participants
    (group_id,guest_member_id,display_name_snapshot,canonical_participant_id)
    VALUES (?,?,?,?) ON CONFLICT(group_id,guest_member_id) WHERE guest_member_id IS NOT NULL DO NOTHING`)
    .run(groupId, guestId, guest.display_name, canonicalId);
  if (canonicalId !== null) db.prepare(`UPDATE group_financial_participants SET canonical_participant_id=?,updated_at=datetime('now')
    WHERE group_id=? AND guest_member_id=? AND canonical_participant_id IS NULL`).run(canonicalId,groupId,guestId);
  const mapped = db.prepare("SELECT canonical_participant_id FROM group_financial_participants WHERE group_id=? AND guest_member_id=?").get(groupId,guestId) as {canonical_participant_id:number|null};
  if (mapped.canonical_participant_id !== canonicalId) throw new Error(`Guest ${guestId} has a conflicting canonical identity mapping.`);
  return (db.prepare(`SELECT id FROM group_financial_participants WHERE group_id=? AND guest_member_id=?`).get(groupId, guestId) as { id: number }).id;
}

function sourceDigest(groupId: number): { count: number; digest: string } {
  const rows = [
    db.prepare("SELECT * FROM expenses WHERE group_id=? ORDER BY id").all(groupId),
    db.prepare("SELECT i.* FROM expense_items i JOIN expenses e ON e.id=i.expense_id WHERE e.group_id=? ORDER BY i.id").all(groupId),
    db.prepare("SELECT s.* FROM expense_splits s JOIN expenses e ON e.id=s.expense_id WHERE e.group_id=? ORDER BY s.id").all(groupId),
    db.prepare("SELECT s.* FROM item_consumers s JOIN expense_items i ON i.id=s.item_id JOIN expenses e ON e.id=i.expense_id WHERE e.group_id=? ORDER BY s.id").all(groupId),
    db.prepare("SELECT * FROM settlements WHERE group_id=? ORDER BY id").all(groupId),
  ];
  if (hasItemPayers) rows.push(db.prepare("SELECT p.item_id,p.paid_by_user_id FROM expense_item_payers p JOIN expense_items i ON i.id=p.item_id JOIN expenses e ON e.id=i.expense_id WHERE e.group_id=? ORDER BY p.item_id").all(groupId));
  const text = JSON.stringify(rows);
  return { count: rows.reduce((n, part) => n + part.length, 0), digest: createHash("sha256").update(text).digest("hex") };
}

function expectedCounts(groupId: number) {
  return {
    expenses: (db.prepare("SELECT COUNT(*) n FROM expenses WHERE group_id=?").get(groupId) as any).n,
    items: (db.prepare("SELECT COUNT(*) n FROM expense_items i JOIN expenses e ON e.id=i.expense_id WHERE e.group_id=?").get(groupId) as any).n,
    shares: (db.prepare("SELECT COUNT(*) n FROM expense_splits s JOIN expenses e ON e.id=s.expense_id WHERE e.group_id=?").get(groupId) as any).n,
    consumers: (db.prepare("SELECT COUNT(*) n FROM item_consumers c JOIN expense_items i ON i.id=c.item_id JOIN expenses e ON e.id=i.expense_id WHERE e.group_id=?").get(groupId) as any).n,
    payers: hasItemPayers ? (db.prepare("SELECT COUNT(*) n FROM expense_item_payers p JOIN expense_items i ON i.id=p.item_id JOIN expenses e ON e.id=i.expense_id WHERE e.group_id=?").get(groupId) as any).n : 0,
    settlements: (db.prepare("SELECT COUNT(*) n FROM settlements WHERE group_id=?").get(groupId) as any).n,
    settlementDetails: (db.prepare("SELECT COUNT(*) n FROM settlements WHERE group_id=?").get(groupId) as any).n,
  };
}

function actualCounts(groupId: number) {
  return {
    expenses: (db.prepare("SELECT COUNT(*) n FROM group_financial_expenses WHERE group_id=? AND source_legacy_expense_id IS NOT NULL").get(groupId) as any).n,
    items: (db.prepare("SELECT COUNT(*) n FROM group_financial_expense_items i JOIN group_financial_expenses e ON e.id=i.expense_id WHERE e.group_id=? AND i.source_legacy_item_id IS NOT NULL").get(groupId) as any).n,
    shares: (db.prepare("SELECT COUNT(*) n FROM group_financial_expense_shares s JOIN group_financial_expenses e ON e.id=s.expense_id WHERE e.group_id=? AND s.source_legacy_split_id IS NOT NULL").get(groupId) as any).n,
    consumers: (db.prepare("SELECT COUNT(*) n FROM group_financial_item_consumers c JOIN group_financial_expense_items i ON i.id=c.item_id WHERE c.group_id=? AND c.source_legacy_consumer_id IS NOT NULL").get(groupId) as any).n,
    payers: (db.prepare("SELECT COUNT(*) n FROM group_financial_item_payers p WHERE p.group_id=? AND p.source_legacy_item_id IS NOT NULL").get(groupId) as any).n,
    settlements: (db.prepare("SELECT COUNT(*) n FROM group_financial_settlements WHERE group_id=? AND source_legacy_settlement_id IS NOT NULL").get(groupId) as any).n,
    settlementDetails: (db.prepare("SELECT COUNT(*) n FROM group_financial_settlement_legacy_details WHERE group_id=?").get(groupId) as any).n,
  };
}

function backfillGroup(groupId: number) {
  const phase = db.prepare("SELECT phase FROM group_finance_write_control WHERE group_id=?").get(groupId) as {phase:string}|undefined;
  if (!phase) throw new Error(`Financial write control is missing for group ${groupId}.`);
  if (phase.phase === 'blocked') throw new Error(`Group ${groupId} is blocked and requires reviewed recovery.`);
  if (phase.phase === 'canonical' || phase.phase === 'backfill') {
    const ready = db.prepare("SELECT status,source_paise_checksum FROM group_finance_backfill_state WHERE group_id=?").get(groupId) as {status:string;source_paise_checksum:string}|undefined;
    if (ready?.status !== 'ready') throw new Error(`Group ${groupId} already has a backfill in progress or an inconsistent state.`);
    const digest = sourceDigest(groupId);
    if (phase.phase === 'backfill' && digest.digest !== ready.source_paise_checksum) {
      throw new Error(`Group ${groupId} source financial records changed after reconciliation; reviewed recovery is required.`);
    }
    return { groupId, sourceCount: digest.count, checksum: digest.digest, mappings: actualCounts(groupId) } as any;
  }
  if (phase.phase !== 'legacy' && phase.phase !== 'backfill') throw new Error(`Group ${groupId} cannot enter backfill from ${phase.phase}.`);
  let digest: ReturnType<typeof sourceDigest> | null = null;
  let expected: ReturnType<typeof expectedCounts> | null = null;
  const result = db.transaction((): ReturnType<typeof sourceDigest> | null => {
    const uncertain = db.prepare(`SELECT o.id FROM group_legacy_financial_operations o WHERE o.group_id=? AND (
      o.completed_at IS NULL OR o.result_json IS NULL
      OR (o.result_expense_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM expenses e WHERE e.id=o.result_expense_id AND e.group_id=o.group_id))
      OR (o.result_settlement_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM settlements s WHERE s.id=o.result_settlement_id AND s.group_id=o.group_id))
    ) ORDER BY o.id LIMIT 1`).get(groupId) as {id:number}|undefined;
    if (uncertain) {
      db.prepare(`UPDATE group_finance_write_control SET phase='blocked',block_reason='uncertain_legacy_operation',generation=generation+1,updated_at=datetime('now') WHERE group_id=? AND phase='legacy'`).run(groupId);
      db.prepare(`INSERT INTO group_finance_backfill_state(group_id,status,error_code) VALUES (?,'blocked','uncertain_legacy_operation')
        ON CONFLICT(group_id) DO UPDATE SET status='blocked',error_code='uncertain_legacy_operation',completed_at=NULL`).run(groupId);
      return null;
    }
    const transitioned = db.prepare(`UPDATE group_finance_write_control SET phase='backfill',generation=generation+1,updated_at=datetime('now')
      WHERE group_id=? AND phase IN ('legacy','backfill') AND settlement_mode='legacy'`).run(groupId);
    if (transitioned.changes !== 1) throw new Error(`Group ${groupId} write phase changed before backfill acquired its transaction.`);
    db.prepare(`INSERT INTO group_finance_backfill_state(group_id,status)
      VALUES (?,'running') ON CONFLICT(group_id) DO UPDATE SET status='running',error_code=NULL`).run(groupId);
    digest = sourceDigest(groupId);
    expected = expectedCounts(groupId);
    const invalidLinkedGuest = db.prepare(`SELECT g.id FROM guest_members g LEFT JOIN group_members gm
      ON gm.group_id=g.group_id AND gm.user_id=g.linked_user_id
      WHERE g.group_id=? AND g.linked_user_id IS NOT NULL AND gm.user_id IS NULL LIMIT 1`).get(groupId);
    if (invalidLinkedGuest) throw new Error("unmappable_identity: linked guest account is not a member of its source group.");

    const users = new Set<number>();
    for (const row of db.prepare("SELECT user_id FROM group_members WHERE group_id=?").all(groupId) as Row[]) users.add(row.user_id);
    for (const row of db.prepare("SELECT paid_by_user_id,created_by_user_id FROM expenses WHERE group_id=?").all(groupId) as Row[]) { users.add(row.paid_by_user_id); users.add(row.created_by_user_id); }
    for (const row of db.prepare("SELECT s.user_id FROM expense_splits s JOIN expenses e ON e.id=s.expense_id WHERE e.group_id=?").all(groupId) as Row[]) users.add(row.user_id);
    for (const row of db.prepare("SELECT c.user_id FROM item_consumers c JOIN expense_items i ON i.id=c.item_id JOIN expenses e ON e.id=i.expense_id WHERE e.group_id=?").all(groupId) as Row[]) users.add(row.user_id);
    if (hasItemPayers) for (const row of db.prepare("SELECT p.paid_by_user_id FROM expense_item_payers p JOIN expense_items i ON i.id=p.item_id JOIN expenses e ON e.id=i.expense_id WHERE e.group_id=?").all(groupId) as Row[]) users.add(row.paid_by_user_id);
    for (const row of db.prepare("SELECT payer_user_id,receiver_user_id,created_by FROM settlements WHERE group_id=?").all(groupId) as Row[]) { users.add(row.payer_user_id); users.add(row.receiver_user_id); users.add(row.created_by); }
    for (const userId of [...users].sort((a,b)=>a-b)) participant(groupId, userId, null);
    for (const guest of db.prepare("SELECT id,linked_user_id FROM guest_members WHERE group_id=? ORDER BY id").all(groupId) as Row[]) participant(groupId, null, guest.id);

    const expenses = db.prepare("SELECT * FROM expenses WHERE group_id=? ORDER BY id").all(groupId) as Row[];
    for (const exp of expenses) {
      const amounts = [exp.subtotal_paise,exp.tax_paise??0,exp.tip_paise??0,exp.discount_paise??0,exp.total_paise];
      if (amounts.some(value => !Number.isSafeInteger(value) || value < 0) || BigInt(exp.subtotal_paise)+BigInt(exp.tax_paise??0)+BigInt(exp.tip_paise??0)-BigInt(exp.discount_paise??0)!==BigInt(exp.total_paise)) throw new Error(`expense_amount_mismatch:${exp.id}`);
      const sourceSplits = db.prepare("SELECT owed_paise FROM expense_splits WHERE expense_id=?").all(exp.id) as Row[];
      if (!sourceSplits.length || sourceSplits.some(row => !Number.isSafeInteger(row.owed_paise) || row.owed_paise < 0) || sourceSplits.reduce((sum,row)=>sum+BigInt(row.owed_paise),0n)!==BigInt(exp.total_paise)) throw new Error(`participant_total_mismatch:${exp.id}`);
      const sourceItems = db.prepare("SELECT total_paise FROM expense_items WHERE expense_id=?").all(exp.id) as Row[];
      if (sourceItems.length && sourceItems.reduce((sum,row)=>sum+BigInt(row.total_paise),0n)!==BigInt(exp.subtotal_paise)) throw new Error(`item_total_mismatch:${exp.id}`);
      const payerId = participant(groupId, exp.paid_by_user_id, null);
      db.prepare(`INSERT OR IGNORE INTO group_financial_expenses
        (group_id,paid_by_participant_id,created_by_user_id,title,description,notes,category,split_method,
         subtotal_paise,tax_paise,tip_paise,discount_paise,total_paise,currency,expense_date,receipt_data_url,
         source_legacy_expense_id,idempotency_key,request_hash,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        groupId,payerId,exp.created_by_user_id,exp.title,exp.description??"",exp.notes??"",exp.category??"Other",exp.split_method,
        exp.subtotal_paise,exp.tax_paise??0,exp.tip_paise??0,exp.discount_paise??0,exp.total_paise,exp.currency??"INR",exp.expense_date,exp.receipt_data_url,
        exp.id,`legacy-expense:${exp.id}`,`legacy-expense:${exp.id}`,exp.created_at,exp.updated_at);
      const canonicalExpenseId = (db.prepare("SELECT id FROM group_financial_expenses WHERE source_legacy_expense_id=?").get(exp.id) as {id:number}).id;
      for (const item of db.prepare("SELECT * FROM expense_items WHERE expense_id=? ORDER BY id").all(exp.id) as Row[]) {
        db.prepare(`INSERT OR IGNORE INTO group_financial_expense_items(group_id,expense_id,source_legacy_item_id,client_key,name,unit_price_paise,quantity,total_paise,category)
          VALUES (?,?,?,?,?,?,?,?,?)`).run(groupId,canonicalExpenseId,item.id,`legacy-item:${item.id}`,item.name,item.unit_price_paise,item.quantity,item.total_paise,hasItemCategory ? item.category??"Other" : "Other");
      }
      for (const split of db.prepare("SELECT * FROM expense_splits WHERE expense_id=? ORDER BY id").all(exp.id) as Row[]) {
        db.prepare(`INSERT OR IGNORE INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise,item_subtotal_paise,shared_charges_paise,share_meta,source_legacy_split_id)
          VALUES (?,?,?,?,?,?,?,?)`).run(groupId,canonicalExpenseId,participant(groupId,split.user_id,null),split.owed_paise,split.item_subtotal_paise??0,split.shared_charges_paise??0,split.share_meta??"",split.id);
      }
      for (const item of db.prepare("SELECT * FROM expense_items WHERE expense_id=? ORDER BY id").all(exp.id) as Row[]) {
        const canonicalItem = (db.prepare("SELECT id FROM group_financial_expense_items WHERE source_legacy_item_id=?").get(item.id) as {id:number}).id;
        for (const consumer of db.prepare("SELECT * FROM item_consumers WHERE item_id=? ORDER BY id").all(item.id) as Row[]) {
          db.prepare(`INSERT OR IGNORE INTO group_financial_item_consumers(group_id,item_id,participant_id,share_weight,allocated_paise,allocation_status,source_legacy_consumer_id)
            VALUES (?,?,?,?,NULL,'legacy_not_recorded',?)`).run(groupId,canonicalItem,participant(groupId,consumer.user_id,null),consumer.share_weight,consumer.id);
        }
        const itemPayer = hasItemPayers ? db.prepare("SELECT * FROM expense_item_payers WHERE item_id=?").get(item.id) as Row | undefined : undefined;
        if (itemPayer) db.prepare(`INSERT OR IGNORE INTO group_financial_item_payers(group_id,item_id,payer_participant_id,source_legacy_item_id)
          VALUES (?,?,?,?)`).run(groupId,canonicalItem,participant(groupId,itemPayer.paid_by_user_id,null),item.id);
      }
    }

    for (const st of db.prepare("SELECT * FROM settlements WHERE group_id=? ORDER BY id").all(groupId) as Row[]) {
      db.prepare(`INSERT OR IGNORE INTO group_financial_settlements
        (group_id,payer_participant_id,receiver_participant_id,amount_paise,payment_method,payment_channel,reference_code,
         status,created_by_user_id,source_legacy_settlement_id,idempotency_key,confirmed_at,notes,payment_date,created_at)
        VALUES (?,?,?,?,?,'outside_manual',?,?,?,?,?,?,?,?,?)`).run(
        groupId,participant(groupId,st.payer_user_id,null),participant(groupId,st.receiver_user_id,null),st.amount_paise,
        st.payment_method??"unknown",st.reference_code??"",st.status,st.created_by,st.id,`legacy-settlement:${st.id}`,
        st.confirmed_at??null,st.notes??"",String(st.created_at??"").slice(0,10)||new Date().toISOString().slice(0,10),st.created_at);
      db.prepare(`INSERT OR IGNORE INTO group_financial_settlement_legacy_details(settlement_id,group_id,source_legacy_settlement_id,source_legacy_upi_uri)
        SELECT f.id,?, ?, COALESCE(upi_uri,'') FROM settlements s JOIN group_financial_settlements f ON f.source_legacy_settlement_id=s.id WHERE s.id=?`)
        .run(groupId,st.id,st.id);
    }

    const actual = actualCounts(groupId);
    if (!digest || !expected) throw new Error("Backfill source snapshot was not captured.");
    if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error(`Source mapping count mismatch for group ${groupId}: ${JSON.stringify({expected,actual})}`);
    const detailMismatch = db.prepare(`SELECT 1 FROM settlements s JOIN group_financial_settlements f ON f.source_legacy_settlement_id=s.id
      LEFT JOIN group_financial_settlement_legacy_details d ON d.settlement_id=f.id
      WHERE s.group_id=? AND (d.source_legacy_settlement_id<>s.id OR d.source_legacy_upi_uri<>COALESCE(s.upi_uri,'')) LIMIT 1`).get(groupId);
    if (detailMismatch) throw new Error("Historical settlement source detail did not reconcile.");
    const sourceCredits = hasItemPayers
      ? db.prepare(`SELECT paid_by_user_id AS user_id,total_paise-COALESCE((SELECT SUM(i.total_paise) FROM expense_items i JOIN expense_item_payers p ON p.item_id=i.id WHERE i.expense_id=e.id),0) AS delta FROM expenses e WHERE group_id=?
          UNION ALL SELECT p.paid_by_user_id,i.total_paise FROM expense_item_payers p JOIN expense_items i ON i.id=p.item_id JOIN expenses e ON e.id=i.expense_id WHERE e.group_id=?`).all(groupId,groupId) as Row[]
      : db.prepare("SELECT paid_by_user_id AS user_id,total_paise AS delta FROM expenses WHERE group_id=?").all(groupId) as Row[];
    const sourceNet = [
      ...sourceCredits,
      ...db.prepare("SELECT s.user_id,-s.owed_paise AS delta FROM expense_splits s JOIN expenses e ON e.id=s.expense_id WHERE e.group_id=?").all(groupId) as Row[],
      ...db.prepare("SELECT payer_user_id AS user_id,-amount_paise AS delta FROM settlements WHERE group_id=? AND status='confirmed'").all(groupId) as Row[],
      ...db.prepare("SELECT receiver_user_id AS user_id,amount_paise AS delta FROM settlements WHERE group_id=? AND status='confirmed'").all(groupId) as Row[],
    ];
    const targetCredits = hasItemPayers
      ? db.prepare(`SELECT p.user_id AS user_id,e.total_paise-COALESCE((SELECT SUM(i.total_paise) FROM group_financial_item_payers ip JOIN group_financial_expense_items i ON i.id=ip.item_id WHERE i.expense_id=e.id),0) AS delta
          FROM group_financial_expenses e JOIN group_financial_participants p ON p.id=e.paid_by_participant_id WHERE e.group_id=? AND e.source_legacy_expense_id IS NOT NULL
          UNION ALL SELECT p.user_id,i.total_paise FROM group_financial_item_payers ip JOIN group_financial_expense_items i ON i.id=ip.item_id JOIN group_financial_expenses e ON e.id=i.expense_id JOIN group_financial_participants p ON p.id=ip.payer_participant_id WHERE ip.group_id=? AND e.source_legacy_expense_id IS NOT NULL`).all(groupId,groupId) as Row[]
      : db.prepare("SELECT p.user_id,e.total_paise AS delta FROM group_financial_expenses e JOIN group_financial_participants p ON p.id=e.paid_by_participant_id WHERE e.group_id=? AND e.source_legacy_expense_id IS NOT NULL").all(groupId) as Row[];
    const targetNet = [
      ...targetCredits,
      ...db.prepare("SELECT p.user_id AS user_id,-s.owed_paise AS delta FROM group_financial_expense_shares s JOIN group_financial_expenses e ON e.id=s.expense_id JOIN group_financial_participants p ON p.id=s.participant_id WHERE e.group_id=? AND e.source_legacy_expense_id IS NOT NULL").all(groupId) as Row[],
      ...db.prepare("SELECT p.user_id AS user_id,-s.amount_paise AS delta FROM group_financial_settlements s JOIN group_financial_participants p ON p.id=s.payer_participant_id WHERE s.group_id=? AND s.status='confirmed' AND s.source_legacy_settlement_id IS NOT NULL").all(groupId) as Row[],
      ...db.prepare("SELECT p.user_id AS user_id,s.amount_paise AS delta FROM group_financial_settlements s JOIN group_financial_participants p ON p.id=s.receiver_participant_id WHERE s.group_id=? AND s.status='confirmed' AND s.source_legacy_settlement_id IS NOT NULL").all(groupId) as Row[],
    ];
    const netByUser = (rows: Row[]) => {
      const sums = new Map<number,bigint>();
      for (const row of rows) {
        if (!Number.isSafeInteger(row.user_id) || !Number.isSafeInteger(row.delta)) throw new Error("Balance reconciliation contains an invalid integer amount.");
        sums.set(row.user_id,(sums.get(row.user_id)??0n)+BigInt(row.delta));
      }
      return sums;
    };
    const expectedBalances=netByUser(sourceNet), actualBalances=netByUser(targetNet);
    for (const userId of new Set([...expectedBalances.keys(),...actualBalances.keys()])) if ((expectedBalances.get(userId)??0n)!==(actualBalances.get(userId)??0n)) throw new Error(`Balance reconciliation mismatch for historical user ${userId}.`);
    db.prepare(`INSERT INTO group_finance_backfill_state(group_id,status,source_row_count,source_paise_checksum,completed_at)
      VALUES (?,'ready',?,?,datetime('now')) ON CONFLICT(group_id) DO UPDATE SET status='ready',source_row_count=excluded.source_row_count,
      source_paise_checksum=excluded.source_paise_checksum,completed_at=excluded.completed_at,error_code=NULL`)
      .run(groupId,digest.count,digest.digest);
    return digest;
  }).immediate();
  if (!result) throw new Error(`Group ${groupId} has an incomplete or inconsistent legacy financial operation journal entry; reviewed recovery is required before backfill.`);
  return { groupId, sourceCount: result.count, checksum: result.digest, mappings: actualCounts(groupId) };
}

try {
  const groupRows = byGroup.all(selectedGroup, selectedGroup) as Array<{id:number}>;
  const results = groupRows.map(({id}) => {
    try { return backfillGroup(id); }
    catch (error) {
      const errorText=String(error instanceof Error ? error.message : "backfill_failed");
      const errorCode=errorText.includes("incomplete or inconsistent legacy financial operation journal")?"uncertain_legacy_operation":errorText.slice(0,120);
      db.prepare(`UPDATE group_finance_write_control SET phase='blocked',block_reason=?,generation=generation+1,updated_at=datetime('now') WHERE group_id=?`)
        .run(errorCode,id);
      db.prepare(`INSERT INTO group_finance_backfill_state(group_id,status,error_code) VALUES (?,'blocked',?)
        ON CONFLICT(group_id) DO UPDATE SET status='blocked',error_code=excluded.error_code,completed_at=NULL`)
        .run(id,errorCode);
      throw error;
    }
  });
  console.log(JSON.stringify({ databasePath:path.resolve(databasePath), groups:results },null,2));
} finally {
  db.close();
}
