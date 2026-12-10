import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('additive D1 guest and email migrations preserve existing registered rows and foreign keys', () => {
  const db = new Database(':memory:');
  try {
    db.exec(fs.readFileSync(path.join(root, 'migrations/0001_initial_schema.sql'), 'utf8'));
    db.prepare('INSERT INTO users (id, full_name, email, password_hash) VALUES (1, ?, ?, ?)').run('Owner', 'owner@example.test', 'hash');
    db.prepare('INSERT INTO groups (id, name, created_by) VALUES (1, ?, 1)').run('Baseline group');
    db.prepare("INSERT INTO group_members (group_id, user_id, role) VALUES (1, 1, 'admin')").run();
    db.exec(fs.readFileSync(path.join(root, 'migrations/0002_guest_identity.sql'), 'utf8'));
    db.exec(fs.readFileSync(path.join(root, 'migrations/0003_email_invite_delivery.sql'), 'utf8'));

    assert.deepEqual(db.prepare('SELECT group_id, user_id, role FROM group_members').get(), { group_id: 1, user_id: 1, role: 'admin' });
    assert.equal((db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'guest_members'").get() as { count: number }).count, 1);
    assert.equal((db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'email_invite_batches'").get() as { count: number }).count, 1);
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally { db.close(); }
});

test('additive item payer/category migration preserves historical group and trip entries', () => {
  const db = new Database(':memory:');
  try {
    db.exec(fs.readFileSync(path.join(root, 'migrations/0001_initial_schema.sql'), 'utf8'));
    db.prepare('INSERT INTO users (id, full_name, email, password_hash) VALUES (1, ?, ?, ?)').run('Owner', 'owner@example.test', 'hash');
    db.prepare('INSERT INTO groups (id, name, created_by) VALUES (1, ?, 1)').run('Baseline group');
    db.prepare("INSERT INTO group_members (group_id, user_id, role) VALUES (1, 1, 'admin')").run();
    db.prepare(`INSERT INTO expenses (id, group_id, paid_by_user_id, created_by_user_id, title, category, split_method, subtotal_paise, total_paise, expense_date)
      VALUES (1, 1, 1, 1, 'Historic dinner', 'Food', 'equal', 1250, 1250, '2026-01-02')`).run();
    db.prepare(`INSERT INTO expense_items (id, expense_id, name, unit_price_paise, quantity, total_paise)
      VALUES (1, 1, 'Historic meal', 1250, 1, 1250)`).run();
    db.prepare('INSERT INTO trip_ledgers (id, user_id, title) VALUES (1, 1, ?)').run('Old trip');
    db.prepare('INSERT INTO trip_ledger_participants (id, ledger_id, display_name) VALUES (1, 1, ?)').run('Owner');
    db.prepare(`INSERT INTO trip_ledger_expenses (id, ledger_id, title, expense_date, paid_by_participant_id, total_paise)
      VALUES (1, 1, 'Historic trip bill', '2026-01-03', 1, 500)`).run();
    db.prepare(`INSERT INTO trip_ledger_items (id, expense_id, name, unit_price_paise, quantity, total_paise)
      VALUES (1, 1, 'Historic ticket', 500, 1, 500)`).run();

    db.exec(fs.readFileSync(path.join(root, 'migrations/0004_item_payers_and_categories.sql'), 'utf8'));

    assert.deepEqual(db.prepare('SELECT id, title, total_paise FROM expenses').get(), { id: 1, title: 'Historic dinner', total_paise: 1250 });
    assert.deepEqual(db.prepare('SELECT id, name, category FROM expense_items').get(), { id: 1, name: 'Historic meal', category: 'Other' });
    assert.deepEqual(db.prepare('SELECT id, title, total_paise FROM trip_ledger_expenses').get(), { id: 1, title: 'Historic trip bill', total_paise: 500 });
    assert.deepEqual(db.prepare('SELECT id, name, category, paid_by_participant_id FROM trip_ledger_items').get(), { id: 1, name: 'Historic ticket', category: 'Other', paid_by_participant_id: null });
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally { db.close(); }
});

test('invitation event migration preserves existing records and deduplicates repeated event keys', () => {
  const db = new Database(':memory:');
  try {
    db.exec(fs.readFileSync(path.join(root, 'migrations/0001_initial_schema.sql'), 'utf8'));
    db.prepare('INSERT INTO users (id, full_name, email, password_hash) VALUES (1, ?, ?, ?)').run('Owner', 'owner@example.test', 'hash');
    db.prepare('INSERT INTO groups (id, name, created_by) VALUES (1, ?, 1)').run('Baseline group');
    db.prepare("INSERT INTO group_members (group_id, user_id, role) VALUES (1, 1, 'admin')").run();
    db.exec(fs.readFileSync(path.join(root, 'migrations/0002_guest_identity.sql'), 'utf8'));
    db.exec(fs.readFileSync(path.join(root, 'migrations/0003_email_invite_delivery.sql'), 'utf8'));
    db.exec(fs.readFileSync(path.join(root, 'migrations/0004_item_payers_and_categories.sql'), 'utf8'));
    db.prepare(`INSERT INTO invitations (id, group_id, invited_by, token, expires_at) VALUES (1, 1, 1, 'token', datetime('now', '+1 day'))`).run();
    db.exec(fs.readFileSync(path.join(root, 'migrations/0005_invitation_events.sql'), 'utf8'));
    db.prepare(`INSERT OR IGNORE INTO invitation_events (invitation_id, group_id, actor_user_id, event_type, event_key)
      VALUES (1, 1, 1, 'link_generated', 'link:1:1')`).run();
    db.prepare(`INSERT OR IGNORE INTO invitation_events (invitation_id, group_id, actor_user_id, event_type, event_key)
      VALUES (1, 1, 1, 'link_generated', 'link:1:1')`).run();
    assert.equal((db.prepare('SELECT COUNT(*) AS count FROM invitation_events').get() as { count: number }).count, 1);
    assert.equal((db.prepare('SELECT COUNT(*) AS count FROM invitations').get() as { count: number }).count, 1);
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally { db.close(); }
});

test('canonical guest-finance migration is additive, idempotent, and enforces scoped identities', () => {
  const db = new Database(':memory:');
  try {
    db.exec(fs.readFileSync(path.join(root, 'migrations/0001_initial_schema.sql'), 'utf8'));
    db.prepare('INSERT INTO users (id, full_name, email, password_hash) VALUES (1, ?, ?, ?)').run('Owner', 'owner@example.test', 'hash');
    db.prepare('INSERT INTO groups (id, name, created_by) VALUES (1, ?, 1)').run('Group one');
    db.prepare("INSERT INTO group_members (group_id, user_id, role) VALUES (1, 1, 'admin')").run();
    db.exec(fs.readFileSync(path.join(root, 'migrations/0002_guest_identity.sql'), 'utf8'));
    db.exec(fs.readFileSync(path.join(root, 'migrations/0003_email_invite_delivery.sql'), 'utf8'));
    db.exec(fs.readFileSync(path.join(root, 'migrations/0004_item_payers_and_categories.sql'), 'utf8'));
    db.exec(fs.readFileSync(path.join(root, 'migrations/0005_invitation_events.sql'), 'utf8'));
    db.prepare('INSERT INTO invitations (id, group_id, invited_by, token, expires_at) VALUES (1, 1, 1, ?, datetime(\'now\', \'+1 day\'))').run('invite');
    db.prepare('INSERT INTO guest_sessions (id, token_hash, invitation_id, group_id, expires_at) VALUES (1, ?, 1, 1, datetime(\'now\', \'+1 day\'))').run('session-hash');
    db.prepare('INSERT INTO guest_members (id, group_id, source_session_id, display_name) VALUES (1, 1, 1, ?)').run('Guest');
    db.exec(fs.readFileSync(path.join(root, 'migrations/0006_group_financial_participants.sql'), 'utf8'));
    db.exec(fs.readFileSync(path.join(root, 'migrations/0006_group_financial_participants.sql'), 'utf8'));

    const memberId = Number(db.prepare(`INSERT INTO group_financial_participants (group_id,user_id,display_name_snapshot)
      VALUES (1,1,'Owner')`).run().lastInsertRowid);
    const guestId = Number(db.prepare(`INSERT INTO group_financial_participants (group_id,guest_member_id,display_name_snapshot)
      VALUES (1,1,'Guest')`).run().lastInsertRowid);
    assert.throws(() => db.prepare(`INSERT INTO group_financial_participants (group_id,user_id,display_name_snapshot)
      VALUES (1,1,'Duplicate')`).run());
    db.prepare(`INSERT INTO group_financial_expenses (group_id,paid_by_participant_id,created_by_user_id,title,split_method,
      subtotal_paise,total_paise,expense_date,idempotency_key) VALUES (1,? ,1,'Bill','equal',101,101,'2026-01-01','k1')`).run(guestId);
    const expenseId = Number(db.prepare('SELECT id FROM group_financial_expenses').pluck().get());
    db.prepare(`INSERT INTO group_financial_expense_shares (group_id,expense_id,participant_id,owed_paise)
      VALUES (1,?,?,50),(1,?,?,51)`).run(expenseId, memberId, expenseId, guestId);
    assert.throws(() => db.prepare(`INSERT INTO group_financial_expense_shares (group_id,expense_id,participant_id,owed_paise)
      VALUES (1,?,?,1)`).run(expenseId, guestId));
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM group_financial_expenses').get() as { n: number }).n, 1);
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
    assert.equal((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
  } finally { db.close(); }
});

test('resumable group-finance backfill migration adds one protected cursor without touching source records', () => {
  const db = new Database(':memory:');
  try {
    db.exec(fs.readFileSync(path.join(root,'migrations/0001_initial_schema.sql'),'utf8'));
    db.prepare('INSERT INTO users(id,full_name,email,password_hash) VALUES (1,?,?,?)').run('Owner','owner@backfill.test','hash');
    db.prepare('INSERT INTO groups(id,name,created_by) VALUES (1,?,1)').run('Baseline');
    db.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES (1,1,'admin')").run();
    db.exec(fs.readFileSync(path.join(root,'migrations/0002_guest_identity.sql'),'utf8'));
    db.exec(fs.readFileSync(path.join(root,'migrations/0003_email_invite_delivery.sql'),'utf8'));
    db.exec(fs.readFileSync(path.join(root,'migrations/0004_item_payers_and_categories.sql'),'utf8'));
    db.exec(fs.readFileSync(path.join(root,'migrations/0005_invitation_events.sql'),'utf8'));
    db.exec(fs.readFileSync(path.join(root,'migrations/0006_group_financial_participants.sql'),'utf8'));
    db.prepare(`INSERT INTO expenses(id,group_id,paid_by_user_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date)
      VALUES (1,1,1,1,'Old record','equal',250,250,'2026-01-01')`).run();
    db.exec(fs.readFileSync(path.join(root,'migrations/0007_group_finance_backfill_runs.sql'),'utf8'));
    db.exec(fs.readFileSync(path.join(root,'migrations/0007_group_finance_backfill_runs.sql'),'utf8'));
    const runId=Number(db.prepare(`INSERT INTO group_finance_backfill_runs(group_id,phase,last_expense_id,last_settlement_id)
      VALUES (1,'expenses',1,0)`).run().lastInsertRowid);
    assert.ok(runId>0);
    assert.deepEqual(db.prepare('SELECT id,total_paise FROM expenses').get(),{id:1,total_paise:250});
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  } finally { db.close(); }
});

test('write-control migration keeps existing groups legacy and preserves phase constraints', () => {
  const db = new Database(':memory:');
  try {
    for (const file of ['0001_initial_schema.sql','0002_guest_identity.sql','0003_email_invite_delivery.sql',
      '0004_item_payers_and_categories.sql','0005_invitation_events.sql','0006_group_financial_participants.sql',
      '0007_group_finance_backfill_runs.sql']) db.exec(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
    db.prepare("INSERT INTO users(id,full_name,email,password_hash) VALUES (1,'Owner','owner@control.test','hash')").run();
    db.prepare("INSERT INTO groups(id,name,created_by) VALUES (1,'Legacy group',1),(2,'Blocked group',1)").run();
    db.prepare("INSERT INTO group_finance_backfill_state(group_id,status,error_code) VALUES (2,'blocked','reconcile_failed')").run();
    const source = fs.readFileSync(path.join(root,'migrations/0008_financial_write_control.sql'),'utf8');
    db.exec(source);
    db.exec(source);
    assert.deepEqual(db.prepare('SELECT group_id,phase,balances_ready FROM group_finance_write_control ORDER BY group_id').all(),[
      {group_id:1,phase:'legacy',balances_ready:0},{group_id:2,phase:'blocked',balances_ready:0},
    ]);
    assert.throws(()=>db.prepare("UPDATE group_finance_write_control SET phase='ready' WHERE group_id=1").run());
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  } finally { db.close(); }
});

test('writer-lease migration is additive, idempotent, and constrains one live lease per group', () => {
  const db = new Database(':memory:');
  try {
    for (const file of ['0001_initial_schema.sql','0002_guest_identity.sql','0003_email_invite_delivery.sql',
      '0004_item_payers_and_categories.sql','0005_invitation_events.sql','0006_group_financial_participants.sql',
      '0007_group_finance_backfill_runs.sql','0008_financial_write_control.sql']) db.exec(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
    db.prepare("INSERT INTO users(id,full_name,email,password_hash) VALUES (1,'Owner','owner@lease.test','hash')").run();
    db.prepare("INSERT INTO groups(id,name,created_by) VALUES (1,'Legacy',1)").run();
    const migration=fs.readFileSync(path.join(root,'migrations/0009_group_finance_writer_leases.sql'),'utf8');
    db.exec(migration); db.exec(migration);
    db.prepare("INSERT INTO group_finance_writer_leases(group_id,token,actor_user_id,operation_type) VALUES (1,'lease-a',1,'expense_create')").run();
    assert.throws(()=>db.prepare("INSERT INTO group_finance_writer_leases(group_id,token,actor_user_id,operation_type) VALUES (1,'lease-b',1,'settlement_create')").run());
    assert.throws(()=>db.prepare("INSERT INTO group_finance_writer_leases(group_id,token,actor_user_id,operation_type) VALUES (1,'lease-c',1,'invalid')").run());
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  } finally { db.close(); }
});

test('0010 atomic-operation migration preserves existing legacy financial rows', () => {
  const db = new Database(':memory:');
  try {
    for (const file of ['0001_initial_schema.sql','0002_guest_identity.sql','0003_email_invite_delivery.sql',
      '0004_item_payers_and_categories.sql','0005_invitation_events.sql','0006_group_financial_participants.sql',
      '0007_group_finance_backfill_runs.sql','0008_financial_write_control.sql','0009_group_finance_writer_leases.sql']) {
      db.exec(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
    }
    db.prepare("INSERT INTO users(id,full_name,email,password_hash) VALUES (1,'Owner','owner@atomic.test','hash')").run();
    db.prepare("INSERT INTO groups(id,name,created_by) VALUES (1,'Legacy',1)").run();
    db.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES (1,1,'admin')").run();
    db.prepare(`INSERT INTO expenses(id,group_id,paid_by_user_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date)
      VALUES (7,1,1,1,'Preserved expense','equal',123,123,'2026-11-29')`).run();
    db.prepare(`INSERT INTO expense_items(id,expense_id,name,unit_price_paise,quantity,total_paise)
      VALUES (9,7,'Preserved item',123,1,123)`).run();
    db.exec(fs.readFileSync(path.join(root,'migrations/0010_atomic_financial_operations.sql'),'utf8'));
    assert.deepEqual(db.prepare("SELECT id,title,total_paise,archived_at FROM expenses").get(),
      {id:7,title:'Preserved expense',total_paise:123,archived_at:null});
    assert.deepEqual(db.prepare("SELECT id,name,total_paise,client_key FROM expense_items").get(),
      {id:9,name:'Preserved item',total_paise:123,client_key:null});
    assert.equal((db.prepare("SELECT COUNT(*) n FROM group_legacy_financial_operations").get() as {n:number}).n,0);
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  } finally { db.close(); }
});

test('0011 canonical expense versions add optimistic concurrency without changing financial rows', () => {
  const db = new Database(':memory:');
  try {
    for (const file of ['0001_initial_schema.sql','0002_guest_identity.sql','0003_email_invite_delivery.sql',
      '0004_item_payers_and_categories.sql','0005_invitation_events.sql','0006_group_financial_participants.sql',
      '0007_group_finance_backfill_runs.sql','0008_financial_write_control.sql','0009_group_finance_writer_leases.sql',
      '0010_atomic_financial_operations.sql']) db.exec(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
    db.prepare("INSERT INTO users(id,full_name,email,password_hash) VALUES (1,'Owner','owner@versions.test','hash')").run();
    db.prepare("INSERT INTO groups(id,name,created_by) VALUES (1,'Group',1)").run();
    db.prepare("INSERT INTO group_financial_participants(id,group_id,user_id,display_name_snapshot) VALUES (3,1,1,'Owner')").run();
    db.prepare(`INSERT INTO group_financial_expenses(id,group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
      VALUES (8,1,3,1,'Historical canonical expense','equal',321,321,'2026-11-29','historic')`).run();
    const migration = fs.readFileSync(path.join(root,'migrations/0011_canonical_expense_versions.sql'),'utf8');
    db.exec(migration);
    assert.deepEqual(db.prepare("SELECT id,title,total_paise,version,archived_at FROM group_financial_expenses").get(),
      {id:8,title:'Historical canonical expense',total_paise:321,version:1,archived_at:null});
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  } finally { db.close(); }
});

test('0012 adds canonical recipient payment snapshots without rewriting settlement history', () => {
  const db = new Database(':memory:');
  try {
    for (const file of ['0001_initial_schema.sql','0002_guest_identity.sql','0003_email_invite_delivery.sql','0004_item_payers_and_categories.sql',
      '0005_invitation_events.sql','0006_group_financial_participants.sql','0007_group_finance_backfill_runs.sql','0008_financial_write_control.sql',
      '0009_group_finance_writer_leases.sql','0010_atomic_financial_operations.sql','0011_canonical_expense_versions.sql']) {
      db.exec(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
    }
    db.prepare("INSERT INTO users(id,full_name,email,password_hash) VALUES (1,'Owner','owner@upi-snapshot.test','hash'),(2,'Recipient','recipient@upi-snapshot.test','hash')").run();
    db.prepare("INSERT INTO groups(id,name,created_by) VALUES(1,'Snapshot group',1)").run();
    db.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES(1,1,'admin'),(1,2,'member')").run();
    db.prepare("INSERT INTO group_financial_participants(id,group_id,user_id,display_name_snapshot) VALUES(1,1,1,'Owner'),(2,1,2,'Recipient')").run();
    db.prepare(`INSERT INTO group_financial_settlements(id,group_id,payer_participant_id,receiver_participant_id,amount_paise,payment_method,payment_channel,
      reference_code,status,created_by_user_id,idempotency_key) VALUES(9,1,1,2,750,'UPI','outside_manual','historic-ref','recorded',1,'historic-settlement')`).run();
    const migration=fs.readFileSync(path.join(root,'migrations/0012_canonical_settlement_upi_snapshot.sql'),'utf8');
    db.exec(migration);
    assert.deepEqual(db.prepare("SELECT id,amount_paise,status,reference_code,recipient_name_snapshot,recipient_upi_id_snapshot FROM group_financial_settlements WHERE id=9").get(),
      {id:9,amount_paise:750,status:'recorded',reference_code:'historic-ref',recipient_name_snapshot:'',recipient_upi_id_snapshot:null});
    assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_settlements").get() as {n:number}).n,1);
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  } finally { db.close(); }
});

test('0013 adds legacy settlement retry keys without changing historical rows',()=>{
  const db=new Database(':memory:');
  try{
    db.exec(fs.readFileSync(path.join(root,'migrations/0001_initial_schema.sql'),'utf8'));
    db.exec(fs.readFileSync(path.join(root,'migrations/0002_guest_identity.sql'),'utf8'));
    db.exec(fs.readFileSync(path.join(root,'migrations/0003_email_invite_delivery.sql'),'utf8'));
    db.prepare("INSERT INTO users(id,full_name,email,password_hash) VALUES(1,'Payer','payer@0013.test','hash'),(2,'Recipient','recipient@0013.test','hash')").run();
    db.prepare("INSERT INTO groups(id,name,created_by) VALUES(1,'Legacy settlement group',1)").run();
    db.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES(1,1,'admin'),(1,2,'member')").run();
    db.prepare(`INSERT INTO settlements(id,group_id,payer_user_id,receiver_user_id,amount_paise,payment_method,reference_code,upi_uri,status,notes,created_by)
      VALUES(44,1,1,2,500,'UPI','historic','upi://historic','recorded','preserve',1)`).run();
    db.exec(fs.readFileSync(path.join(root,'migrations/0013_legacy_settlement_idempotency.sql'),'utf8'));
    assert.deepEqual(db.prepare("SELECT id,amount_paise,reference_code,upi_uri,status,created_by,idempotency_key FROM settlements WHERE id=44").get(),
      {id:44,amount_paise:500,reference_code:'historic',upi_uri:'upi://historic',status:'recorded',created_by:1,idempotency_key:null});
    db.prepare("INSERT INTO settlements(group_id,payer_user_id,receiver_user_id,amount_paise,payment_method,status,created_by,idempotency_key) VALUES(1,1,2,100,'UPI','recorded',1,'request-a')").run();
    assert.throws(()=>db.prepare("INSERT INTO settlements(group_id,payer_user_id,receiver_user_id,amount_paise,payment_method,status,created_by,idempotency_key) VALUES(1,1,2,100,'UPI','recorded',1,'request-a')").run(),/UNIQUE/);
  }finally{db.close();}
});

test('0014 preserves legacy expense rows and adds safe revision and operation references',()=>{
  const db=new Database(':memory:');
  try{
    for(const name of ['0001_initial_schema.sql','0002_guest_identity.sql','0003_email_invite_delivery.sql','0004_item_payers_and_categories.sql'])
      db.exec(fs.readFileSync(path.join(root,'migrations',name),'utf8'));
    db.prepare("INSERT INTO users(id,full_name,email,password_hash) VALUES(1,'Owner','owner@0014.test','hash'),(2,'Member','member@0014.test','hash')").run();
    db.prepare("INSERT INTO groups(id,name,created_by) VALUES(1,'Historical expenses',1)").run();
    db.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES(1,1,'admin'),(1,2,'member')").run();
    db.prepare(`INSERT INTO expenses(id,group_id,paid_by_user_id,created_by_user_id,title,category,split_method,subtotal_paise,total_paise,expense_date)
      VALUES(71,1,1,1,'Keep original','Food','itemized',125,125,'2025-01-02')`).run();
    db.prepare("INSERT INTO expense_items(id,expense_id,name,unit_price_paise,quantity,total_paise,category) VALUES(81,71,'Tea',125,1,125,'Food')").run();
    db.prepare("INSERT INTO expense_item_payers(item_id,paid_by_user_id) VALUES(81,1)").run();
    db.prepare("INSERT INTO item_consumers(item_id,user_id,share_weight) VALUES(81,2,1)").run();
    db.prepare("INSERT INTO expense_splits(expense_id,user_id,owed_paise) VALUES(71,2,125)").run();
    db.exec(fs.readFileSync(path.join(root,'migrations/0010_atomic_financial_operations.sql'),'utf8'));
    db.exec(fs.readFileSync(path.join(root,'migrations/0014_legacy_expense_revisions.sql'),'utf8'));
    assert.deepEqual(db.prepare("SELECT id,title,total_paise,version,financial_operation_id FROM expenses WHERE id=71").get(),
      {id:71,title:'Keep original',total_paise:125,version:1,financial_operation_id:null});
    assert.deepEqual(db.prepare("SELECT i.id,i.expense_id,i.name,p.paid_by_user_id,c.user_id,s.owed_paise FROM expense_items i JOIN expense_item_payers p ON p.item_id=i.id JOIN item_consumers c ON c.item_id=i.id JOIN expense_splits s ON s.expense_id=i.expense_id WHERE i.id=81").get(),
      {id:81,expense_id:71,name:'Tea',paid_by_user_id:1,user_id:2,owed_paise:125});
    assert.equal((db.prepare('SELECT COUNT(*) n FROM legacy_expense_revision_snapshots').get() as any).n,0);
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  }finally{db.close();}
});

test('0015 adds fencing generation and recovery audit without rewriting financial records',()=>{
  const db=new Database(':memory:');
  try{
    for(const name of ['0001_initial_schema.sql','0002_guest_identity.sql','0003_email_invite_delivery.sql','0004_item_payers_and_categories.sql','0005_invitation_events.sql','0006_group_financial_participants.sql','0007_group_finance_backfill_runs.sql','0008_financial_write_control.sql','0009_group_finance_writer_leases.sql','0010_atomic_financial_operations.sql','0014_legacy_expense_revisions.sql'])
      db.exec(fs.readFileSync(path.join(root,'migrations',name),'utf8'));
    db.prepare("INSERT INTO users(id,full_name,email,password_hash) VALUES(1,'Owner','owner@0015.test','hash')").run();
    db.prepare("INSERT INTO groups(id,name,created_by) VALUES(1,'Fence fixture',1)").run();
    db.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES(1,1,'admin')").run();
    db.prepare("INSERT INTO expenses(id,group_id,paid_by_user_id,created_by_user_id,title,category,split_method,subtotal_paise,total_paise,expense_date) VALUES(77,1,1,1,'Keep source','Food','equal',100,100,'2025-01-02')").run();
    db.prepare("INSERT INTO group_finance_backfill_runs(group_id,phase) VALUES(1,'participants')").run();
    const before=db.prepare("SELECT id,title,total_paise FROM expenses WHERE id=77").get();
    db.exec(fs.readFileSync(path.join(root,'migrations/0015_backfill_fencing_and_recovery_audit.sql'),'utf8'));
    assert.deepEqual(db.prepare("SELECT id,title,total_paise FROM expenses WHERE id=77").get(),before);
    assert.deepEqual(db.prepare("SELECT fencing_generation FROM group_finance_backfill_runs WHERE group_id=1").get(),{fencing_generation:0});
    assert.equal((db.prepare("SELECT COUNT(*) n FROM group_finance_recovery_events").get() as any).n,0);
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  }finally{db.close();}
});

test('0016 installs append-only revision triggers after 0015 and preserves linked financial history',()=>{
  const db=new Database(':memory:');db.pragma('foreign_keys=ON');
  try{
    const ordered=['0001_initial_schema.sql','0002_guest_identity.sql','0003_email_invite_delivery.sql','0004_item_payers_and_categories.sql',
      '0005_invitation_events.sql','0006_group_financial_participants.sql','0007_group_finance_backfill_runs.sql','0008_financial_write_control.sql',
      '0009_group_finance_writer_leases.sql','0010_atomic_financial_operations.sql','0011_canonical_expense_versions.sql',
      '0012_canonical_settlement_upi_snapshot.sql','0013_legacy_settlement_idempotency.sql','0014_legacy_expense_revisions.sql',
      '0015_backfill_fencing_and_recovery_audit.sql'];
    db.exec(fs.readFileSync(path.join(root,'migrations',ordered[0]),'utf8'));
    db.prepare("INSERT INTO users(id,full_name,email,password_hash) VALUES(1,'Admin','owner@0016.test','hash'),(2,'Member','member@0016.test','hash')").run();
    db.prepare("INSERT INTO groups(id,name,created_by) VALUES(1,'Immutable history',1)").run();
    db.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES(1,1,'admin'),(1,2,'member')").run();
    for(const file of ordered.slice(1,4))db.exec(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
    db.prepare("INSERT INTO invitations(id,group_id,invited_by,token,expires_at) VALUES(1,1,1,'guest-0016',datetime('now','+1 day'))").run();
    db.prepare("INSERT INTO guest_sessions(id,token_hash,invitation_id,group_id,expires_at) VALUES(1,'guest-session-0016',1,1,datetime('now','+1 day'))").run();
    db.prepare("INSERT INTO guest_members(id,group_id,source_session_id,display_name) VALUES(9,1,1,'Historical guest')").run();
    db.prepare(`INSERT INTO expenses(id,group_id,paid_by_user_id,created_by_user_id,title,category,split_method,subtotal_paise,total_paise,expense_date)
      VALUES(71,1,1,1,'Pre-migration expense','Food','itemized',125,125,'2025-01-02')`).run();
    db.prepare("INSERT INTO expense_items(id,expense_id,name,unit_price_paise,quantity,total_paise,category) VALUES(81,71,'Tea',125,1,125,'Food')").run();
    db.prepare("INSERT INTO expense_item_payers(item_id,paid_by_user_id) VALUES(81,1)").run();
    db.prepare("INSERT INTO item_consumers(item_id,user_id,share_weight) VALUES(81,2,1)").run();
    db.prepare("INSERT INTO expense_splits(expense_id,user_id,owed_paise) VALUES(71,2,125)").run();
    db.prepare(`INSERT INTO settlements(id,group_id,payer_user_id,receiver_user_id,amount_paise,payment_method,reference_code,upi_uri,status,created_by)
      VALUES(91,1,2,1,25,'UPI','historic-ref','upi://historic','recorded',2)`).run();
    for(const file of ordered.slice(4))db.exec(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
    const op1=Number(db.prepare(`INSERT INTO group_legacy_financial_operations(group_id,actor_user_id,idempotency_key,request_hash,operation_type,target_expense_id)
      VALUES(1,1,'revision-before-0016','hash','expense_edit',71)`).run().lastInsertRowid);
    const expenseJson=JSON.stringify({id:71,title:'Pre-migration expense',version:1});
    const childrenJson=JSON.stringify({items:[{id:81,name:'Tea',payers:[{paid_by_user_id:1}],consumers:[{user_id:2,share_weight:1}]}],splits:[{user_id:2,owed_paise:125}]});
    db.prepare(`INSERT INTO legacy_expense_revision_snapshots(group_id,expense_id,prior_version,operation_id,actor_user_id,expense_json,children_json)
      VALUES(1,71,1,1,1,?,?)`).run(expenseJson,childrenJson);
    const before=db.prepare('SELECT * FROM legacy_expense_revision_snapshots WHERE operation_id=?').get(op1);
    db.exec(fs.readFileSync(path.join(root,'migrations','0016_immutable_legacy_expense_revisions.sql'),'utf8'));
    assert.deepEqual(db.prepare('SELECT * FROM legacy_expense_revision_snapshots WHERE operation_id=?').get(op1),before);
    assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'trg_legacy_expense_revision_snapshots_%' ORDER BY name").all(),[
      {name:'trg_legacy_expense_revision_snapshots_no_delete'},{name:'trg_legacy_expense_revision_snapshots_no_update'}]);
    assert.throws(()=>db.prepare("UPDATE legacy_expense_revision_snapshots SET expense_json='{}' WHERE operation_id=?").run(op1),/immutable/);
    assert.throws(()=>db.prepare('DELETE FROM legacy_expense_revision_snapshots WHERE operation_id=?').run(op1),/immutable/);
    const op2=Number(db.prepare(`INSERT INTO group_legacy_financial_operations(group_id,actor_user_id,idempotency_key,request_hash,operation_type,target_expense_id)
      VALUES(1,1,'revision-after-0016','hash-2','expense_edit',71)`).run().lastInsertRowid);
    db.prepare(`INSERT INTO legacy_expense_revision_snapshots(group_id,expense_id,prior_version,operation_id,actor_user_id,expense_json,children_json)
      VALUES(1,71,2,?,1,?,?)`).run(op2,JSON.stringify({id:71,title:'Revision 2',version:2}),childrenJson);
    assert.throws(()=>db.prepare('DELETE FROM expenses WHERE id=71').run(),/FOREIGN KEY constraint failed/);
    assert.throws(()=>db.prepare('DELETE FROM groups WHERE id=1').run(),/FOREIGN KEY constraint failed/);
    assert.equal((db.prepare('SELECT COUNT(*) n FROM legacy_expense_revision_snapshots WHERE expense_id=71').get() as any).n,2);
    assert.deepEqual(db.prepare('SELECT id,title,total_paise FROM expenses WHERE id=71').get(),{id:71,title:'Pre-migration expense',total_paise:125});
    assert.deepEqual(db.prepare('SELECT id,name,total_paise FROM expense_items WHERE id=81').get(),{id:81,name:'Tea',total_paise:125});
    assert.deepEqual(db.prepare('SELECT id,amount_paise,reference_code,upi_uri,status FROM settlements WHERE id=91').get(),{id:91,amount_paise:25,reference_code:'historic-ref',upi_uri:'upi://historic',status:'recorded'});
    assert.deepEqual(db.prepare('SELECT id,display_name,linked_user_id FROM guest_members WHERE id=9').get(),{id:9,display_name:'Historical guest',linked_user_id:null});
    assert.equal((db.pragma('foreign_key_check') as unknown[]).length,0);
  }finally{db.close();}
});
