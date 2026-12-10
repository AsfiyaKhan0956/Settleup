import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { handleGroupFinanceBackfill } from "../cloudflare/groupFinanceBackfill.ts";
import { handleGroupFinance } from "../cloudflare/groupFinance.ts";
import { hashToken } from "../cloudflare/security.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const secret = "isolated-backfill-test-secret";
const adminToken = "backfill-admin-token";
const memberToken = "backfill-member-token";

function splitMigrationStatements(sql: string): string[] {
  const statements: string[] = [];
  let pending = "";
  for (const piece of sql.split(";")) {
    pending += `${piece};`;
    if (/\bCREATE\s+TRIGGER\b/i.test(pending) && !/\bEND;\s*$/i.test(pending.trim())) continue;
    const statement = pending.trim().replace(/;$/, "").trim();
    if (statement) statements.push(statement);
    pending = "";
  }
  if (pending.trim()) throw new Error("Incomplete SQL statement in migration fixture.");
  return statements;
}

async function fixture(options: { itemPayers?: boolean; seedLegacyBeforeMigrations?: boolean } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "settleup-miniflare-backfill-"));
  const miniflare = new Miniflare(convertV4MiniflareOptions({
    rootPath: directory, script: 'export default { fetch(){ return new Response("test") } }', modules: true,
    d1Databases: { DB: `backfill-${crypto.randomUUID()}` }, compatibilityDate: "2025-11-01",
  }));
  const database = await miniflare.getD1Database("DB");
  let migrationSnapshot: unknown = null;
  const apply = async (migration: string) => {
    const sql = fs.readFileSync(path.join(root,"migrations",migration),"utf8").replace(/^\s*--.*$/gm,"");
    for (const statement of splitMigrationStatements(sql)) await database.prepare(statement).run();
  };
  for (const migration of ["0001_initial_schema.sql","0002_guest_identity.sql","0003_email_invite_delivery.sql"]) await apply(migration);
  const adminHash = await hashToken(adminToken,secret), memberHash = await hashToken(memberToken,secret);
  await database.prepare(`INSERT INTO users(id,full_name,email,password_hash) VALUES
    (1,'Admin','admin@fixture.invalid','h'),(2,'Member','member@fixture.invalid','h'),(3,'Former Member','former@fixture.invalid','h')`).run();
  await database.prepare("INSERT INTO groups(id,name,created_by) VALUES (1,'Fixture',1),(2,'Empty',1)").run();
  await database.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES (1,1,'admin'),(1,2,'member'),(2,1,'admin')").run();
  await database.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,1,datetime('now','+1 day')),(?,2,datetime('now','+1 day'))").bind(adminHash,memberHash).run();
  await database.prepare("INSERT INTO invitations(id,group_id,invited_by,token,expires_at) VALUES (1,1,1,'i',datetime('now','+1 day'))").run();
  await database.prepare("INSERT INTO guest_sessions(id,token_hash,invitation_id,group_id,expires_at) VALUES (1,'gs1',1,1,datetime('now','+1 day')),(2,'gs2',1,1,datetime('now','+1 day'))").run();
  await database.prepare("INSERT INTO guest_members(id,group_id,source_session_id,display_name) VALUES (9,1,1,'Guest'),(10,1,2,'Guest')").run();
  if (options.seedLegacyBeforeMigrations) {
    await seedExpense(database,1,2,"itemized",100);
    await database.prepare("INSERT INTO expense_items(id,expense_id,name,unit_price_paise,quantity,total_paise) VALUES (1,1,'Legacy item',100,1,100)").run();
    await database.prepare("INSERT INTO item_consumers(id,item_id,user_id,share_weight) VALUES (1,1,2,2)").run();
    await database.prepare(`INSERT INTO settlements(id,group_id,payer_user_id,receiver_user_id,amount_paise,payment_method,reference_code,upi_uri,status,created_by)
      VALUES (1,1,2,1,25,'UPI','before-migrations','upi://keep-me','recorded',2)`).run();
    await database.prepare("INSERT INTO trip_ledgers(id,user_id,title) VALUES (1,1,'Trip history')").run();
    await database.prepare("INSERT INTO trip_ledger_participants(id,ledger_id,display_name) VALUES (1,1,'Trip member')").run();
    await database.prepare("INSERT INTO trip_ledger_expenses(id,ledger_id,title,expense_date,paid_by_participant_id,total_paise) VALUES (1,1,'Trip expense','2026-11-01',1,200)").run();
    await database.prepare("INSERT INTO trip_ledger_items(id,expense_id,name,unit_price_paise,quantity,total_paise) VALUES (1,1,'Trip item',200,1,200)").run();
    migrationSnapshot = await sourceSnapshot(database,false);
  }
  if (options.itemPayers) await apply("0004_item_payers_and_categories.sql");
  for (const migration of ["0005_invitation_events.sql","0006_group_financial_participants.sql","0007_group_finance_backfill_runs.sql","0008_financial_write_control.sql","0009_group_finance_writer_leases.sql","0010_atomic_financial_operations.sql","0011_canonical_expense_versions.sql","0012_canonical_settlement_upi_snapshot.sql","0013_legacy_settlement_idempotency.sql","0014_legacy_expense_revisions.sql","0015_backfill_fencing_and_recovery_audit.sql","0016_immutable_legacy_expense_revisions.sql"]) await apply(migration);
  return { directory,miniflare,database,migrationSnapshot };
}

async function close(f: Awaited<ReturnType<typeof fixture>>) { await f.miniflare.dispose(); fs.rmSync(f.directory,{recursive:true,force:true}); }
async function postBackfill(db: D1Database, groupId = 1, token = adminToken) {
  return handleGroupFinanceBackfill(new Request(`https://test/api/group-finance/groups/${groupId}/backfill`,{
    method:"POST",headers:{Authorization:`Bearer ${token}`},
  }),{DB:db,SESSION_SECRET:secret});
}
async function recovery(db:D1Database,groupId:number,method:"GET"|"POST",body?:Record<string,unknown>,token=adminToken){
  return handleGroupFinanceBackfill(new Request(`https://test/api/group-finance/groups/${groupId}/recovery`,{method,headers:{Authorization:`Bearer ${token}`,...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})}),{DB:db,SESSION_SECRET:secret});
}
async function postCanonicalExpense(db: D1Database, groupId: number, token = adminToken) {
  await db.prepare("UPDATE group_finance_write_control SET phase='canonical',balances_ready=1 WHERE group_id=?").bind(groupId).run();
  return handleGroupFinance(new Request("https://test/api/group-finance/expenses",{
    method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({
      groupId,idempotencyKey:`ready-group-${groupId}-expense`,payer:{kind:"member",userId:1},title:"Staging test",expenseDate:"2026-11-29",
      splitMethod:"equal",totalPaise:10,participants:[{participant:{kind:"member",userId:1}}],items:[],
    }),
  }),{DB:db,SESSION_SECRET:secret});
}
async function drain(db: D1Database, groupId = 1) {
  let response: Response | null = null;
  for (let i=0;i<100;i++) {
    response = await postBackfill(db,groupId);
    if (response?.status !== 202) return response;
  }
  throw new Error("Backfill did not finish within 100 resumable calls.");
}
async function count(db: D1Database, table: string) { return Number((await db.prepare(`SELECT COUNT(*) n FROM ${table}`).first<{n:number}>())?.n ?? 0); }
async function sourceSnapshot(db: D1Database, itemPayers: boolean) {
  const tables = [
    ["group_members","SELECT * FROM group_members ORDER BY id"],
    ["guest_members","SELECT * FROM guest_members ORDER BY id"],
    ["invitations","SELECT * FROM invitations ORDER BY id"],
    ["guest_sessions","SELECT * FROM guest_sessions ORDER BY id"],
    ["expenses","SELECT id,group_id,paid_by_user_id,created_by_user_id,title,description,notes,category,split_method,subtotal_paise,tax_paise,tip_paise,discount_paise,total_paise,currency,expense_date,receipt_data_url,created_at,updated_at FROM expenses ORDER BY id"],
    ["expense_items","SELECT id,expense_id,name,unit_price_paise,quantity,total_paise FROM expense_items ORDER BY id"],
    ["item_consumers","SELECT * FROM item_consumers ORDER BY id"],
    ["expense_splits","SELECT * FROM expense_splits ORDER BY id"],
    ["settlements","SELECT id,group_id,payer_user_id,receiver_user_id,amount_paise,payment_method,reference_code,upi_uri,status,created_by,created_at,confirmed_at,notes FROM settlements ORDER BY id"],
    ["trip_ledgers","SELECT * FROM trip_ledgers ORDER BY id"],
    ["trip_ledger_participants","SELECT * FROM trip_ledger_participants ORDER BY id"],
    ["trip_ledger_expenses","SELECT * FROM trip_ledger_expenses ORDER BY id"],
    ["trip_ledger_items","SELECT id,expense_id,name,unit_price_paise,quantity,total_paise FROM trip_ledger_items ORDER BY id"],
  ] as const;
  const output: Record<string,unknown> = {};
  for (const [key,sql] of tables) output[key]=(await db.prepare(sql).all()).results;
  if(itemPayers) output.expense_item_payers=(await db.prepare("SELECT * FROM expense_item_payers ORDER BY item_id").all()).results;
  return output;
}
async function seedExpense(db: D1Database, id: number, userId=2, method="equal", total=100) {
  await db.prepare(`INSERT INTO expenses(id,group_id,paid_by_user_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date)
    VALUES (?,1,1,1,?,?,?,?,'2026-11-01')`).bind(id,`legacy-${id}`,method,total,total).run();
  await db.prepare("INSERT INTO expense_splits(expense_id,user_id,owed_paise,item_subtotal_paise,shared_charges_paise) VALUES (?, ?, ?, ?,0)").bind(id,userId,total,total).run();
}

test("exact 0001-0003 baseline plus 0004-0007 preserves legacy and trip rows before and after backfill", async () => {
  const f=await fixture({itemPayers:true,seedLegacyBeforeMigrations:true});
  try {
    assert.deepEqual(await sourceSnapshot(f.database,false),f.migrationSnapshot);
    assert.equal((await f.database.prepare("SELECT category FROM expense_items WHERE id=1").first<any>()).category,"Other");
    assert.equal((await f.database.prepare("SELECT category,paid_by_participant_id FROM trip_ledger_items WHERE id=1").first<any>()).category,"Other");
    assert.equal((await f.database.prepare("PRAGMA foreign_key_check").all()).results.length,0);
    assert.equal((await drain(f.database))?.status,200);
    assert.deepEqual(await f.database.prepare("SELECT phase,balances_ready FROM group_finance_write_control WHERE group_id=1").first<any>(),{phase:"backfill",balances_ready:0});
    assert.deepEqual(await sourceSnapshot(f.database,false),f.migrationSnapshot);
  } finally { await close(f); }
});

test("Worker backfill cannot transition a legacy-phase group out of non-legacy settlement mode",async()=>{
  const f=await fixture();
  try{
    await f.database.prepare("UPDATE group_finance_write_control SET settlement_mode='dual_write' WHERE group_id=1").run();
    const before=await f.database.prepare("SELECT phase,settlement_mode,generation FROM group_finance_write_control WHERE group_id=1").first<any>();
    const response=await postBackfill(f.database,1);
    assert.equal(response?.status,409,await response?.clone().text());
    assert.deepEqual(await f.database.prepare("SELECT phase,settlement_mode,generation FROM group_finance_write_control WHERE group_id=1").first<any>(),before);
    assert.equal(await count(f.database,"group_finance_backfill_runs"),0);
  }finally{await close(f);}
});

test("empty and registered-member-only groups backfill and become ready", async () => {
  const f=await fixture();
  try {
    const empty=await drain(f.database,2); assert.equal(empty?.status,200,await empty?.clone().text());
    await seedExpense(f.database,1);
    const result=await drain(f.database); assert.equal(result?.status,200,await result?.clone().text());
    assert.equal(await count(f.database,"group_financial_expenses"),1);
    assert.equal((await f.database.prepare("SELECT status FROM group_finance_backfill_state WHERE group_id=1").first<any>()).status,"ready");
  } finally { await close(f); }
});

test("legacy records, guests, all split method values, item consumers and settlements map without invented guest shares", async () => {
  const f=await fixture({itemPayers:true});
  try {
    const methods=["equal","exact","percentage","shares","itemized"];
    for (let i=0;i<methods.length;i++) await seedExpense(f.database,i+1,2,methods[i],100+i);
    await f.database.prepare("INSERT INTO expense_items(id,expense_id,name,unit_price_paise,quantity,total_paise,category) VALUES (1,5,'Tea',104,1,104,'Food')").run();
    await f.database.prepare("INSERT INTO item_consumers(id,item_id,user_id,share_weight) VALUES (1,1,2,3)").run();
    await f.database.prepare("INSERT INTO expense_item_payers(item_id,paid_by_user_id) VALUES (1,2)").run();
    await f.database.prepare(`INSERT INTO settlements(id,group_id,payer_user_id,receiver_user_id,amount_paise,payment_method,reference_code,upi_uri,status,created_by,confirmed_at)
      VALUES (1,1,2,1,40,'UPI','historic-ref','upi://pay?pa=recipient@upi&am=0.40','confirmed',2,'2026-01-02T00:00:00Z')`).run();
    const sourceBefore=await f.database.prepare("SELECT id,total_paise FROM expenses ORDER BY id").all<any>();
    const response=await drain(f.database); assert.equal(response?.status,200,await response?.clone().text());
    assert.equal(await count(f.database,"group_financial_expenses"),5);
    assert.equal(await count(f.database,"group_financial_item_consumers"),1);
    assert.equal((await f.database.prepare("SELECT allocated_paise,allocation_status FROM group_financial_item_consumers").first<any>()).allocated_paise,null);
    assert.equal((await f.database.prepare("SELECT COUNT(*) n FROM group_financial_participants WHERE guest_member_id IN (9,10)").first<any>()).n,2);
    assert.equal((await f.database.prepare("SELECT COUNT(*) n FROM group_financial_expense_shares s JOIN group_financial_participants p ON p.id=s.participant_id WHERE p.guest_member_id IS NOT NULL").first<any>()).n,0);
    assert.deepEqual((await f.database.prepare("SELECT id,total_paise FROM expenses ORDER BY id").all<any>()).results,sourceBefore.results);
    assert.equal((await f.database.prepare("SELECT status FROM group_financial_settlements WHERE source_legacy_settlement_id=1").first<any>()).status,"confirmed");
    assert.equal((await f.database.prepare("SELECT source_legacy_upi_uri FROM group_financial_settlement_legacy_details WHERE source_legacy_settlement_id=1").first<any>()).source_legacy_upi_uri,"upi://pay?pa=recipient@upi&am=0.40");
    assert.equal((await f.database.prepare("PRAGMA foreign_key_check").all()).results.length,0);
  } finally { await close(f); }
});

test("live 0001-0003 legacy schema without migration 0004 remains supported", async () => {
  const f=await fixture();
  try {
    await seedExpense(f.database,1);
    const response=await drain(f.database); assert.equal(response?.status,200,await response?.clone().text());
    assert.equal(await count(f.database,"group_financial_item_payers"),0);
  } finally { await close(f); }
});

test("resume after a failed per-expense atomic batch, then repeated calls remain idempotent", async () => {
  const f=await fixture();
  try {
    await seedExpense(f.database,1); await seedExpense(f.database,2);
    const first=await postBackfill(f.database); assert.equal(first?.status,202,await first?.clone().text());
    await f.database.prepare(`CREATE TRIGGER fail_second_backfill BEFORE INSERT ON group_financial_expenses
      WHEN NEW.source_legacy_expense_id=2 BEGIN SELECT RAISE(ABORT,'test injected failure'); END`).run();
    const failed=await postBackfill(f.database); assert.equal(failed?.status,500);
    assert.equal(await count(f.database,"group_financial_expenses"),1);
    await f.database.prepare("DROP TRIGGER fail_second_backfill").run();
    const resumed=await drain(f.database); assert.equal(resumed?.status,200,await resumed?.clone().text());
    await drain(f.database);
    assert.equal(await count(f.database,"group_financial_expenses"),2);
    assert.equal(await count(f.database,"group_financial_expense_shares"),2);
  } finally { await close(f); }
});

test("incomplete legacy operation journal blocks backfill without changing the journal or source",async()=>{
  const f=await fixture();
  try{
    await seedExpense(f.database,1);
    await f.database.prepare(`INSERT INTO group_legacy_financial_operations(group_id,actor_user_id,idempotency_key,request_hash,operation_type,target_expense_id)
      VALUES(1,1,'uncertain-operation-0001','hash','expense_edit',1)`).run();
    const response=await postBackfill(f.database);
    assert.equal(response?.status,409);
    assert.deepEqual(await f.database.prepare("SELECT phase,block_reason FROM group_finance_write_control WHERE group_id=1").first<any>(),{phase:"blocked",block_reason:"uncertain_legacy_operation"});
    assert.deepEqual(await f.database.prepare("SELECT completed_at,result_json,target_expense_id FROM group_legacy_financial_operations WHERE group_id=1").first<any>(),{completed_at:null,result_json:null,target_expense_id:1});
    assert.equal(await count(f.database,"group_financial_expenses"),0);
    assert.equal((await f.database.prepare("SELECT total_paise FROM expenses WHERE id=1").first<any>()).total_paise,100);
  }finally{await close(f);}
});

test("expired Worker backfill takeover fences a paused stale invocation before participant writes",async()=>{
  const f=await fixture();
  try{
    await seedExpense(f.database,1);
    let signalPaused!:()=>void,unpause!:()=>void;
    const paused=new Promise<void>(resolve=>signalPaused=resolve),gate=new Promise<void>(resolve=>unpause=resolve);
    let batchCalls=0;
    const proxy=new Proxy(f.database,{get(target,property){const value=(target as any)[property];if(property==="batch")return async(statements:any[])=>{batchCalls++;if(batchCalls===2){signalPaused();await gate;}return value.call(target,statements);};return typeof value==="function"?value.bind(target):value;}});
    const aPromise=handleGroupFinanceBackfill(new Request("https://test/api/group-finance/groups/1/backfill",{method:"POST",headers:{Authorization:`Bearer ${adminToken}`}}),{DB:proxy as D1Database,SESSION_SECRET:secret});
    await paused;
    const first=await f.database.prepare("SELECT fencing_generation,phase FROM group_finance_backfill_runs WHERE group_id=1").first<any>();
    assert.equal(first.fencing_generation,1);assert.equal(first.phase,"participants");
    await f.database.prepare("UPDATE group_finance_backfill_runs SET lease_expires_at='2000-01-01 00:00:00' WHERE group_id=1").run();
    const withoutReview=await postBackfill(f.database);assert.equal(withoutReview?.status,409,"an old lease is not automatically cleared by age");
    const afterRejectedTakeover=await f.database.prepare("SELECT lease_token,fencing_generation FROM group_finance_backfill_runs WHERE group_id=1").first<any>();
    assert.equal(afterRejectedTakeover.fencing_generation,1);assert.ok(afterRejectedTakeover.lease_token);
    const recoveryDecision=await recovery(f.database,1,"POST",{action:"fence_abandoned_backfill",idempotencyKey:"stale-worker-fence-001",reason:"Confirmed prior invocation paused beyond lease"});
    assert.equal(recoveryDecision?.status,200,await recoveryDecision?.clone().text());
    const takeover=await postBackfill(f.database);
    assert.equal(takeover?.status,202,await takeover?.clone().text());
    const nextGeneration=await f.database.prepare("SELECT fencing_generation FROM group_finance_backfill_runs WHERE group_id=1").first<any>();
    assert.equal(nextGeneration.fencing_generation,3,"admin recovery fences generation 1, then the new invocation acquires generation 3");
    unpause();
    const stale=await aPromise;
    assert.equal(stale?.status,409,await stale?.clone().text());
    assert.equal((await f.database.prepare("SELECT COUNT(*) n FROM group_financial_participants WHERE group_id=1").first<any>()).n,4);
    assert.equal((await f.database.prepare("SELECT COUNT(*) n FROM group_financial_participants WHERE group_id=1 AND user_id IS NOT NULL").first<any>()).n,2);
    assert.equal((await f.database.prepare("SELECT COUNT(*) n FROM group_financial_participants WHERE group_id=1 AND guest_member_id IS NOT NULL").first<any>()).n,2);
    assert.equal((await drain(f.database))?.status,200);
    assert.equal(await count(f.database,"group_financial_expenses"),1);
    assert.equal((await f.database.prepare("PRAGMA foreign_key_check").all()).results.length,0);
  }finally{await close(f);}
});

test("recovery inspection and uncertain-operation block are admin-only, audited, and retry-safe",async()=>{
  const f=await fixture();
  try{
    await seedExpense(f.database,1);
    const denied=await recovery(f.database,1,"GET",undefined,memberToken);assert.equal(denied?.status,403);
    const inspected=await recovery(f.database,1,"GET");assert.equal(inspected?.status,200);
    assert.equal((await inspected!.json() as any).groupId,1);
    await f.database.prepare(`INSERT INTO group_legacy_financial_operations(group_id,actor_user_id,idempotency_key,request_hash,operation_type,target_expense_id)
      VALUES(1,1,'uncertain-recovery-op-01','hash','expense_edit',1)`).run();
    const payload={action:"mark_uncertain_blocked",idempotencyKey:"recovery-block-key-001",reason:"Operation outcome cannot be established"};
    const blocked=await recovery(f.database,1,"POST",payload);assert.equal(blocked?.status,200,await blocked?.clone().text());
    assert.equal((await f.database.prepare("SELECT phase,block_reason FROM group_finance_write_control WHERE group_id=1").first<any>()).phase,"blocked");
    assert.equal((await f.database.prepare("SELECT outcome FROM group_finance_recovery_events WHERE idempotency_key=?").bind(payload.idempotencyKey).first<any>()).outcome,"group_blocked_for_review");
    assert.equal((await f.database.prepare("SELECT completed_at,result_json FROM group_legacy_financial_operations WHERE idempotency_key='uncertain-recovery-op-01'").first<any>()).completed_at,null);
    assert.equal((await recovery(f.database,1,"POST",payload))?.status,200);
    const conflict=await recovery(f.database,1,"POST",{...payload,reason:"Different reviewed reason"});assert.equal(conflict?.status,409);
    assert.equal((await postBackfill(f.database))?.status,409);
    assert.equal(await count(f.database,"group_financial_expenses"),0);
    assert.equal(await count(f.database,"group_finance_recovery_events"),2,"inspection and recovery decision only; retry creates no duplicate");
  }finally{await close(f);}
});

test("recovery fences only an expired backfill lease and permits safe resumable reacquisition",async()=>{
  const f=await fixture();
  try{
    await seedExpense(f.database,1);
    await f.database.prepare("UPDATE group_finance_write_control SET phase='backfill' WHERE group_id=1").run();
    await f.database.prepare(`INSERT INTO group_finance_backfill_runs(group_id,phase,lease_token,lease_expires_at,fencing_generation)
      VALUES(1,'participants','abandoned-token','2000-01-01 00:00:00',8)`).run();
    const live=await recovery(f.database,1,"POST",{action:"fence_abandoned_backfill",idempotencyKey:"recover-expired-lease-01",reason:"Verified worker invocation was abandoned"});
    assert.equal(live?.status,200,await live?.clone().text());
    assert.deepEqual(await f.database.prepare("SELECT lease_token,fencing_generation FROM group_finance_backfill_runs WHERE group_id=1").first<any>(),{lease_token:null,fencing_generation:9});
    assert.equal((await f.database.prepare("SELECT action,outcome FROM group_finance_recovery_events WHERE idempotency_key='recover-expired-lease-01'").first<any>()).outcome,"backfill_generation_fenced");
    assert.equal((await drain(f.database))?.status,200);
    assert.equal((await f.database.prepare("SELECT phase FROM group_finance_backfill_runs WHERE group_id=1").first<any>()).phase,"complete");
    assert.equal(await count(f.database,"group_financial_expenses"),1);
  }finally{await close(f);}
});

test("recovery blocks a legacy group behind a writer lease without deleting or assuming it stopped",async()=>{
  const f=await fixture();
  try{
    await f.database.prepare("INSERT INTO group_finance_writer_leases(group_id,token,actor_user_id,operation_type) VALUES(1,'stale-but-not-cleared',1,'expense_create')").run();
    const payload={action:"block_legacy_writer_group",idempotencyKey:"block-legacy-writer-001",reason:"Operator cannot prove prior invocation termination"};
    const result=await recovery(f.database,1,"POST",payload);assert.equal(result?.status,200,await result?.clone().text());
    assert.deepEqual(await f.database.prepare("SELECT phase,block_reason FROM group_finance_write_control WHERE group_id=1").first<any>(),{phase:"blocked",block_reason:"legacy_writer_requires_review"});
    assert.equal((await f.database.prepare("SELECT COUNT(*) n FROM group_finance_writer_leases WHERE group_id=1 AND token='stale-but-not-cleared'").first<any>()).n,1);
    assert.equal((await recovery(f.database,1,"POST",payload))?.status,200);
    const attempt=await handleGroupFinance(new Request("https://test/api/group-finance/expenses",{method:"POST",headers:{Authorization:`Bearer ${adminToken}`,"Content-Type":"application/json"},body:JSON.stringify({groupId:1,idempotencyKey:"write-after-recovery-block-01",payer:{kind:"member",userId:1},title:"Denied",expenseDate:"2026-12-01",splitMethod:"equal",totalPaise:1,participants:[{participant:{kind:"member",userId:1}}],items:[]})}),{DB:f.database,SESSION_SECRET:secret});
    assert.equal(attempt?.status,409);
    assert.equal(await count(f.database,"group_finance_recovery_events"),1);
    assert.equal(await count(f.database,"group_legacy_financial_operations"),0);
  }finally{await close(f);}
});

test("concurrent retries serialize, invalid source data blocks writes, and only admins may backfill", async () => {
  const f=await fixture();
  try {
    await seedExpense(f.database,1);
    const [a,b]=await Promise.all([postBackfill(f.database),postBackfill(f.database)]);
    assert.ok([200,202,409].includes(a?.status ?? 0)); assert.ok([200,202,409].includes(b?.status ?? 0));
    assert.ok((await drain(f.database))?.status===200);
    assert.equal(await count(f.database,"group_financial_expenses"),1);
    const notAdmin=await postBackfill(f.database,1,memberToken); assert.equal(notAdmin?.status,403);

    await f.database.prepare("UPDATE expenses SET total_paise=101 WHERE id=1").run();
    const rerun=await postBackfill(f.database); assert.equal(rerun?.status,409);
    assert.equal((await f.database.prepare("SELECT phase FROM group_finance_write_control WHERE group_id=1").first<any>()).phase,"blocked");
    const expenseRequest=await handleGroupFinance(new Request("https://test/api/group-finance/expenses",{
      method:"POST",headers:{Authorization:`Bearer ${memberToken}`,"Content-Type":"application/json"},body:JSON.stringify({groupId:1,idempotencyKey:"blocked-write-0001",payer:{kind:"member",userId:2},title:"No write",expenseDate:"2026-11-29",splitMethod:"equal",totalPaise:2,participants:[{participant:{kind:"member",userId:2}}],items:[]}),
    }),{DB:f.database,SESSION_SECRET:secret});
    assert.equal(expenseRequest?.status,409);
  } finally { await close(f); }
});

test("linked guest with no matching group membership is blocked without name-based mapping", async () => {
  const f=await fixture();
  try {
    await f.database.prepare("UPDATE guest_members SET linked_user_id=3 WHERE id=9").run();
    const response=await drain(f.database);
    assert.equal(response?.status,409);
    assert.equal((await f.database.prepare("SELECT status,error_code FROM group_finance_backfill_state WHERE group_id=1").first<any>()).status,"blocked");
    assert.equal(await count(f.database,"group_financial_expense_shares"),0);
  } finally { await close(f); }
});

test("participant-share totals that cannot reconcile block the group", async () => {
  const f=await fixture();
  try {
    await seedExpense(f.database,1);
    await f.database.prepare("UPDATE expense_splits SET owed_paise=99 WHERE expense_id=1").run();
    const response=await drain(f.database);
    assert.equal(response?.status,409);
    assert.equal((await f.database.prepare("SELECT status,error_code FROM group_finance_backfill_state WHERE group_id=1").first<any>()).status,"blocked");
    assert.equal(await count(f.database,"group_financial_expenses"),0);
  } finally { await close(f); }
});

test("a blocked group's backfill does not block a different reconciled group's canonical write", async () => {
  const f=await fixture({itemPayers:true});
  try {
    await seedExpense(f.database,1);
    await f.database.prepare("UPDATE expenses SET total_paise=101 WHERE id=1").run();
    assert.equal((await drain(f.database,1))?.status,409);
    assert.equal((await drain(f.database,2))?.status,200);
    const write=await postCanonicalExpense(f.database,2);
    assert.equal(write?.status,201,await write?.clone().text());
    assert.equal((await f.database.prepare("SELECT status FROM group_finance_backfill_state WHERE group_id=1").first<any>()).status,"blocked");
    assert.equal((await f.database.prepare("SELECT status FROM group_finance_backfill_state WHERE group_id=2").first<any>()).status,"ready");
    assert.equal((await f.database.prepare("SELECT COUNT(*) AS n FROM group_financial_expenses WHERE group_id=2").first<any>()).n,1);
  } finally { await close(f); }
});

test("settlement and source-detail writes roll back together and resume by settlement cursor", async () => {
  const f=await fixture();
  try {
    await f.database.prepare(`INSERT INTO settlements(id,group_id,payer_user_id,receiver_user_id,amount_paise,payment_method,upi_uri,status,created_by)
      VALUES (1,1,2,1,50,'UPI','upi://historic','recorded',2)`).run();
    await f.database.prepare(`CREATE TRIGGER fail_legacy_details BEFORE INSERT ON group_financial_settlement_legacy_details
      BEGIN SELECT RAISE(ABORT,'test settlement detail failure'); END`).run();
    const failed=await postBackfill(f.database);
    assert.equal(failed?.status,500);
    assert.equal(await count(f.database,"group_financial_settlements"),0);
    assert.equal(await count(f.database,"group_financial_settlement_legacy_details"),0);
    await f.database.prepare("DROP TRIGGER fail_legacy_details").run();
    const ready=await drain(f.database);
    assert.equal(ready?.status,200,await ready?.clone().text());
    assert.equal(await count(f.database,"group_financial_settlements"),1);
    assert.equal((await f.database.prepare("SELECT source_legacy_upi_uri FROM group_financial_settlement_legacy_details").first<any>()).source_legacy_upi_uri,"upi://historic");
  } finally { await close(f); }
});
