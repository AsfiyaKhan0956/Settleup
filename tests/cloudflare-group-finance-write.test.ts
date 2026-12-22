import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { handleGroupFinance } from "../cloudflare/groupFinance.ts";
import { handleBalances } from "../cloudflare/balance.ts";
import { handleExpenses } from "../cloudflare/expenses.ts";
import { handleAnalytics } from "../cloudflare/analytics.ts";
import { hashToken } from "../cloudflare/security.ts";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const secret = "isolated-worker-finance-test-secret";
const sessionToken = "registered-member-session";
const adminSessionToken = "registered-admin-session";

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

async function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "settleup-miniflare-finance-"));
  const miniflare = new Miniflare(convertV4MiniflareOptions({
    rootPath: directory,
    script: 'export default { fetch(){ return new Response("test worker") } }',
    modules: true,
    d1Databases: { DB: "settleup-finance-isolated-test" },
    compatibilityDate: "2025-11-01",
  }));
  const database = await miniflare.getD1Database("DB");
  for (const migration of [
    "0001_initial_schema.sql", "0002_guest_identity.sql", "0003_email_invite_delivery.sql",
    "0004_item_payers_and_categories.sql", "0005_invitation_events.sql", "0006_group_financial_participants.sql",
    "0007_group_finance_backfill_runs.sql", "0008_financial_write_control.sql", "0009_group_finance_writer_leases.sql", "0010_atomic_financial_operations.sql", "0011_canonical_expense_versions.sql", "0012_canonical_settlement_upi_snapshot.sql", "0013_legacy_settlement_idempotency.sql", "0014_legacy_expense_revisions.sql", "0015_backfill_fencing_and_recovery_audit.sql", "0016_immutable_legacy_expense_revisions.sql",
  ]) {
    const sql = fs.readFileSync(path.join(projectRoot, "migrations", migration), "utf8").replace(/^\s*--.*$/gm, "");
    for (const statement of splitMigrationStatements(sql)) await database.prepare(statement).run();
  }
  const sessionHash = await hashToken(sessionToken, secret);
  const adminSessionHash = await hashToken(adminSessionToken,secret);
  await database.prepare(`INSERT INTO users(id,full_name,email,password_hash,upi_id) VALUES
    (1,'Admin','admin@test.invalid','hash','admin@upi'),(2,'Member','member@test.invalid','hash','member@upi'),(3,'Outsider','outsider@test.invalid','hash',NULL)`).run();
  await database.prepare(`INSERT INTO groups(id,name,created_by,updated_at)
    VALUES (1,'Finance Fixture',1,'2026-11-29 00:00:00'),(2,'Other Group',3,'2026-11-29 00:00:00')`).run();
  await database.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES (1,1,'admin'),(1,2,'member'),(2,3,'admin')").run();
  await database.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,2,datetime('now','+1 day'))").bind(sessionHash).run();
  await database.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,1,datetime('now','+1 day'))").bind(adminSessionHash).run();
  await database.prepare("INSERT INTO invitations(id,group_id,invited_by,token,expires_at) VALUES (1,1,1,'invite',datetime('now','+1 day'))").run();
  await database.prepare(`INSERT INTO guest_sessions(id,token_hash,invitation_id,group_id,expires_at)
    VALUES (1,'guest-a',1,1,datetime('now','+1 day')),(2,'guest-b',1,1,datetime('now','+1 day'))`).run();
  await database.prepare("INSERT INTO guest_members(id,group_id,source_session_id,display_name) VALUES (11,1,1,'Guest A'),(12,1,2,'Guest B')").run();
  await database.prepare("INSERT INTO group_finance_backfill_state(group_id,status,completed_at) VALUES (1,'ready',datetime('now'))").run();
  await database.prepare("INSERT INTO group_finance_write_control(group_id,phase,settlement_mode,balances_ready) VALUES (1,'canonical','canonical',1)").run();
  await database.prepare("INSERT INTO groups(id,name,created_by) VALUES(3,'Legacy Settlement Fixture',1)").run();
  await database.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES(3,1,'admin'),(3,2,'member')").run();
  await database.prepare("INSERT INTO group_finance_write_control(group_id,phase) VALUES(3,'legacy')").run();
  return { directory, miniflare, database };
}

async function closeFixture(value: Awaited<ReturnType<typeof fixture>>) {
  await value.miniflare.dispose();
  fs.rmSync(value.directory, { recursive: true, force: true });
}

async function count(database: D1Database, table: string): Promise<number> {
  const row = await database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

const requestBody = (overrides: Record<string, unknown> = {}) => ({
  groupId: 1,
  idempotencyKey: "itemized-request-0001",
  payer: { kind: "member", userId: 2 },
  title: "Shared groceries",
  expenseDate: "2026-11-29",
  splitMethod: "itemized",
  taxPaise: 3,
  tipPaise: 1,
  discountPaise: 1,
  participants: [],
  items: [
    { key: "tea", name: "Tea", unitPricePaise: 101, quantity: 1, payer: { kind: "guest", guestMemberId: 12 }, consumers: [{ kind: "guest", guestMemberId: 11 }] },
    { key: "fruit", name: "Fruit", unitPricePaise: 202, quantity: 1, payer: { kind: "member", userId: 1 }, consumers: [{ kind: "member", userId: 1 }, { kind: "guest", guestMemberId: 12 }] },
  ],
  ...overrides,
});

async function postExpense(database: D1Database, body: Record<string, unknown>, token = sessionToken) {
  return handleGroupFinance(new Request("https://settleup.test/api/group-finance/expenses", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
  }), { DB: database, SESSION_SECRET: secret });
}

async function postCanonicalSettlement(database:D1Database,groupId:number,body:Record<string,unknown>,token=sessionToken){
  return handleGroupFinance(new Request(`https://settleup.test/api/group-finance/groups/${groupId}/settlements`,{
    method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify(body),
  }),{DB:database,SESSION_SECRET:secret});
}

async function seedCanonicalDebt(database:D1Database){
  await database.prepare(`INSERT INTO group_financial_participants(id,group_id,user_id,display_name_snapshot) VALUES
    (21,1,1,'Admin'),(22,1,2,'Member')`).run();
  await database.prepare(`INSERT INTO group_financial_participants(id,group_id,guest_member_id,display_name_snapshot) VALUES
    (23,1,11,'Guest A'),(24,1,12,'Guest B')`).run();
  await database.prepare(`INSERT INTO group_financial_expenses(id,group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
    VALUES(31,1,21,1,'Debt seed','equal',1000,1000,'2026-11-29','settlement-debt-seed')`).run();
  await database.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(1,31,22,1000)").run();
}

test("atomic D1 expense write supports guest/member item payers and consumers", async () => {
  const f = await fixture();
  try {
    const response = await postExpense(f.database, requestBody());
    assert.equal(response?.status, 201, await response?.clone().text());
    const body = await response!.json() as any;
    assert.equal(body.computed.totalPaise, 306);
    assert.equal(await count(f.database, "group_financial_expenses"), 1);
    assert.equal(await count(f.database, "group_financial_expense_items"), 2);
    assert.equal(await count(f.database, "group_financial_expense_shares"), 3);
    assert.equal(await count(f.database, "group_financial_item_payers"), 2);
    assert.equal(await count(f.database, "group_financial_item_consumers"), 3);
    assert.equal(await count(f.database, "group_financial_participants"), 4);
    const reconciled = await f.database.prepare(`SELECT
      (SELECT SUM(owed_paise) FROM group_financial_expense_shares) AS shares,
      (SELECT SUM(total_paise) FROM group_financial_expense_items) AS items,
      (SELECT SUM(c.allocated_paise) FROM group_financial_item_consumers c JOIN group_financial_expense_items i ON i.id=c.item_id WHERE i.client_key='tea') AS tea_consumers,
      (SELECT SUM(c.allocated_paise) FROM group_financial_item_consumers c JOIN group_financial_expense_items i ON i.id=c.item_id WHERE i.client_key='fruit') AS fruit_consumers`).first<any>();
    assert.equal(reconciled.shares, 306);
    assert.equal(reconciled.items, 303);
    assert.equal(reconciled.tea_consumers, 101);
    assert.equal(reconciled.fruit_consumers, 202);
    const itemPayers = await f.database.prepare(`SELECT i.client_key,p.user_id,p.guest_member_id FROM group_financial_item_payers ip
      JOIN group_financial_expense_items i ON i.id=ip.item_id JOIN group_financial_participants p ON p.id=ip.payer_participant_id ORDER BY i.client_key`).all<any>();
    assert.deepEqual((itemPayers.results as any[]).map(row => [row.client_key,row.user_id,row.guest_member_id]), [["fruit",1,null],["tea",null,12]]);
    const paidBy = await f.database.prepare("SELECT p.guest_member_id FROM group_financial_expenses e JOIN group_financial_participants p ON p.id=e.paid_by_participant_id").first<any>();
    assert.equal(paidBy.guest_member_id, null);
    assert.equal((await f.database.prepare("PRAGMA foreign_key_check").all()).results.length, 0);
  } finally { await closeFixture(f); }
});

test("Worker balance overview and analytics read canonical guest-aware data without legacy duplication",async()=>{
  const f=await fixture();
  try{
    const write=await postExpense(f.database,requestBody({idempotencyKey:'worker-canonical-reader-expense-0001'}));
    assert.equal(write?.status,201,await write?.clone().text());
    const auth={Authorization:`Bearer ${sessionToken}`};
    const balance=await handleBalances(new Request('https://settleup.test/api/balances/overview',{headers:auth}),{DB:f.database,SESSION_SECRET:secret} as any);
    assert.equal(balance?.status,200,await balance?.clone().text());
    const overview=await balance?.json() as any;
    assert.equal(overview.groupSummaries.find((row:any)=>row.groupId===1).canonical,true);
    assert.equal(overview.groupSummaries.find((row:any)=>row.groupId===1).totalExpenditurePaise,306);
    assert.ok(overview.groupSummaries.find((row:any)=>row.groupId===1).members.some((row:any)=>row.guestMemberId===11));
    const analytics=await handleAnalytics(new Request('https://settleup.test/api/analytics/summary?groupId=1&days=365',{headers:auth}),{DB:f.database,SESSION_SECRET:secret} as any);
    assert.equal(analytics?.status,200,await analytics?.clone().text());
    const stats=await analytics?.json() as any;
    assert.equal(stats.byGroup.find((row:any)=>row.group_id===1).total_paise,306);
    assert.equal(stats.memberContributions.reduce((sum:number,row:any)=>sum+row.paid_paise,0),306);
    const exportResponse=await handleAnalytics(new Request('https://settleup.test/api/analytics/export.csv?groupId=1',{headers:auth}),{DB:f.database,SESSION_SECRET:secret} as any);
    assert.equal(exportResponse?.status,200,await exportResponse?.clone().text());
    const csv=await exportResponse?.text()??'';assert.match(csv,/Shared groceries/);assert.match(csv,/C-\d+/);
  }finally{await closeFixture(f);}
});

test('legacy Worker settlements use native IDs, payer reports, recipient confirmation, and pending overpayment limits',async()=>{
  const f=await fixture();
  try{
    const expense=await f.database.prepare(`INSERT INTO expenses(group_id,paid_by_user_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date)
      VALUES(3,1,1,'Legacy debt','equal',100,100,'2026-12-01')`).run();
    await f.database.prepare('INSERT INTO expense_splits(expense_id,user_id,owed_paise) VALUES(?,?,100)').bind(Number(expense.meta.last_row_id),2).run();
    const endpoint='https://settleup.test/api/balances/settlements';
    const body={groupId:3,payerUserId:2,receiverUserId:1,amountPaise:67,paymentMethod:'UPI',referenceCode:'UTR-WORKER-1',idempotencyKey:'worker-legacy-settlement-001'};
    const post=(value:any,token=sessionToken,database=f.database)=>handleBalances(new Request(endpoint,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(value)}),{DB:database,SESSION_SECRET:secret} as any);
    assert.equal((await post({...body,idempotencyKey:'worker-recipient-report-001'},adminSessionToken))?.status,403);
    const [first,retry]=await Promise.all([post(body),post(body)]);
    assert.ok(first?.status===201||first?.status===200,await first?.clone().text());
    assert.ok(retry?.status===201||retry?.status===200,await retry?.clone().text());
    const saved=await f.database.prepare('SELECT id,status,created_by,idempotency_key FROM settlements WHERE group_id=3').first<any>();
    assert.equal(saved.status,'recorded');assert.equal(saved.created_by,2);assert.equal(saved.idempotency_key,body.idempotencyKey);
    const duplicateCount=await f.database.prepare('SELECT COUNT(*) n FROM settlements WHERE group_id=3').first<any>();assert.equal(duplicateCount.n,1);
    const overpay=await post({...body,amountPaise:34,idempotencyKey:'worker-legacy-overpay-001'});assert.equal(overpay?.status,409);
    const confirm=await handleBalances(new Request(`${endpoint}/${saved.id}/confirm`,{method:'POST',headers:{Authorization:`Bearer ${adminSessionToken}`}}),{DB:f.database,SESSION_SECRET:secret} as any);
    assert.equal(confirm?.status,200,await confirm?.clone().text());
    assert.equal((await f.database.prepare('SELECT status FROM settlements WHERE id=?').bind(saved.id).first<any>()).status,'confirmed');
  }finally{await closeFixture(f);}
});

async function seedCanonicalExpense(database:D1Database, title:string) {
  const participant=await database.prepare("SELECT id FROM group_financial_participants WHERE group_id=1 AND user_id=2").first<any>();
  const pId=participant?.id??(await database.prepare("INSERT INTO group_financial_participants(group_id,user_id,display_name_snapshot) VALUES(1,2,'Member') RETURNING id").first<any>()).id;
  const inserted=await database.prepare(`INSERT INTO group_financial_expenses(group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
    VALUES(1,?,2,?,'equal',100,100,'2026-11-29',?) RETURNING id`).bind(pId,title,`seed-${title}`).first<any>();
  await database.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(1,?,?,100)").bind(inserted.id,pId).run();
  return Number(inserted.id);
}

function editRequest(id:number,body:any,token=sessionToken) {
  return new Request(`https://settleup.test/api/group-finance/expenses/${id}`,{method:"PUT",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify(body)});
}

const editPayload=(expectedVersion:number,key:string,title="Revised expense")=>({expectedVersion,idempotencyKey:key,title,expenseDate:"2026-11-29",splitMethod:"itemized",payer:{kind:"guest",guestMemberId:11},taxPaise:1,tipPaise:0,discountPaise:0,participants:[],items:[{key:"tea",name:"Tea",unitPricePaise:100,quantity:1,payer:{kind:"member",userId:2},consumers:[{kind:"guest",guestMemberId:11},{kind:"member",userId:1}]}]});

test("Worker canonical edit inserts native AUTOINCREMENT revision and preserves prior children",async()=>{
 const f=await fixture();try{
  const oldId=await seedCanonicalExpense(f.database,"Original revision");
  const old=await f.database.prepare("SELECT * FROM group_financial_expenses WHERE id=?").bind(oldId).first<any>();
  const first=await handleGroupFinance(editRequest(oldId,editPayload(1,"worker-edit-success-001")),{DB:f.database,SESSION_SECRET:secret});
  assert.equal(first?.status,201,await first?.clone().text());const result=await first!.json() as any;const newId=Number(String(result.expenseId).split(":")[1]);
  assert.ok(Number.isSafeInteger(newId)&&newId>oldId);
  const link=await f.database.prepare("SELECT prior_expense_id,replacement_expense_id FROM group_financial_expense_revisions WHERE group_id=1").first<any>();
  assert.deepEqual([link.prior_expense_id,link.replacement_expense_id],[oldId,newId]);
  assert.equal((await f.database.prepare("SELECT archived_at,version,total_paise FROM group_financial_expenses WHERE id=?").bind(oldId).first<any>()).version,2);
  assert.equal((await f.database.prepare("SELECT total_paise FROM group_financial_expenses WHERE id=?").bind(oldId).first<any>()).total_paise,old.total_paise);
  assert.equal(await f.database.prepare("SELECT COUNT(*) n FROM group_financial_expense_shares WHERE expense_id=?").bind(oldId).first<number>("n"),1);
  assert.equal(await f.database.prepare("SELECT COUNT(*) n FROM group_financial_expense_shares WHERE expense_id=?").bind(newId).first<number>("n"),2);
  const payer=await f.database.prepare("SELECT p.user_id FROM group_financial_item_payers x JOIN group_financial_participants p ON p.id=x.payer_participant_id WHERE x.item_id IN (SELECT id FROM group_financial_expense_items WHERE expense_id=?)").bind(newId).first<any>();
  assert.equal(payer.user_id,2);
  assert.equal((await f.database.prepare("SELECT resulting_expense_id FROM group_finance_write_operations WHERE idempotency_key='worker-edit-success-001'").first<any>()).resulting_expense_id,newId);
 }finally{await closeFixture(f);}
});

test("Worker edit failures and stale claims roll back journal, revision, parent and all children",async()=>{
 const f=await fixture();try{
  const oldId=await seedCanonicalExpense(f.database,"Rollback source");
  const before=await f.database.prepare("SELECT id,version,archived_at,total_paise FROM group_financial_expenses WHERE id=?").bind(oldId).first<any>();
  await f.database.prepare(`CREATE TRIGGER fail_revision_insert BEFORE INSERT ON group_financial_expense_revisions BEGIN SELECT RAISE(ABORT,'injected revision failure'); END`).run();
  const failed=await handleGroupFinance(editRequest(oldId,editPayload(1,"worker-edit-fail-001")),{DB:f.database,SESSION_SECRET:secret});
  assert.equal(failed?.status,409);
  for(const table of ["group_finance_write_operations","group_financial_expense_revisions"])assert.equal(await count(f.database,table),0,table);
  assert.equal(await count(f.database,"group_financial_expenses"),1);
  assert.equal(await count(f.database,"group_financial_expense_items"),0);
  assert.equal(await count(f.database,"group_financial_item_payers"),0);
  assert.equal(await count(f.database,"group_financial_item_consumers"),0);
  assert.deepEqual(await f.database.prepare("SELECT id,version,archived_at,total_paise FROM group_financial_expenses WHERE id=?").bind(oldId).first<any>(),before);
  await f.database.prepare("DROP TRIGGER fail_revision_insert").run();
  const stale=await handleGroupFinance(editRequest(oldId,editPayload(99,"worker-edit-stale-001")),{DB:f.database,SESSION_SECRET:secret});
  assert.equal(stale?.status,409);assert.equal(await count(f.database,"group_finance_write_operations"),0);assert.equal(await count(f.database,"group_financial_expenses"),1);
 }finally{await closeFixture(f);}
});

test("Worker edit idempotency, same-version concurrency, and native IDs across different edits",async()=>{
 const f=await fixture();try{
  const oldId=await seedCanonicalExpense(f.database,"Concurrent source");
  const body=editPayload(1,"worker-edit-race-a01");
  const [a,b]=await Promise.all([handleGroupFinance(editRequest(oldId,body),{DB:f.database,SESSION_SECRET:secret}),handleGroupFinance(editRequest(oldId,{...body,idempotencyKey:"worker-edit-race-b01",title:"Other revision"}),{DB:f.database,SESSION_SECRET:secret})]);
  assert.equal([a?.status,b?.status].filter(x=>x===201).length,1);assert.equal([a?.status,b?.status].filter(x=>x===409).length,1);
  const winning=await f.database.prepare("SELECT replacement_expense_id FROM group_financial_expense_revisions WHERE prior_expense_id=?").bind(oldId).first<any>();
  assert.ok(winning?.replacement_expense_id);
  const winnerOp=await f.database.prepare("SELECT idempotency_key FROM group_finance_write_operations WHERE resulting_expense_id=?").bind(winning.replacement_expense_id).first<any>();
  const winningPayload=winnerOp.idempotency_key===body.idempotencyKey?body:{...body,idempotencyKey:"worker-edit-race-b01",title:"Other revision"};
  const retry=await handleGroupFinance(editRequest(oldId,winningPayload),{DB:f.database,SESSION_SECRET:secret});
  assert.equal(retry?.status,200,await retry?.clone().text());assert.equal((await retry!.json() as any).replayed,true);
  const conflict=await handleGroupFinance(editRequest(oldId,{...winningPayload,title:"Payload conflict"}),{DB:f.database,SESSION_SECRET:secret});assert.equal(conflict?.status,409);
  const secondOld=await seedCanonicalExpense(f.database,"Second source");
  const [c,d]=await Promise.all([handleGroupFinance(editRequest(secondOld,editPayload(1,"worker-edit-distinct-c01")),{DB:f.database,SESSION_SECRET:secret}),handleGroupFinance(editRequest(secondOld,{...editPayload(1,"worker-edit-distinct-d01"),title:"Second alternate"}),{DB:f.database,SESSION_SECRET:secret})]);
  assert.equal([c?.status,d?.status].filter(x=>x===201).length,1);
  const allIds=await f.database.prepare("SELECT id FROM group_financial_expenses ORDER BY id").all<any>();assert.equal(new Set(allIds.results.map((x:any)=>x.id)).size,allIds.results.length);
 }finally{await closeFixture(f);}
});

test("non-itemized split methods support multiple guests with integer paise", async (t) => {
  for (const [splitMethod, participants, totalPaise] of [
    ["equal", [{ participant: { kind: "member", userId: 1 } }, { participant: { kind: "guest", guestMemberId: 11 } }, { participant: { kind: "guest", guestMemberId: 12 } }], 100],
    ["exact", [{ participant: { kind: "member", userId: 1 }, exactPaise: 40 }, { participant: { kind: "guest", guestMemberId: 11 }, exactPaise: 30 }, { participant: { kind: "guest", guestMemberId: 12 }, exactPaise: 30 }], 100],
    ["percentage", [{ participant: { kind: "member", userId: 1 }, basisPoints: 5000 }, { participant: { kind: "guest", guestMemberId: 11 }, basisPoints: 2500 }, { participant: { kind: "guest", guestMemberId: 12 }, basisPoints: 2500 }], 101],
    ["shares", [{ participant: { kind: "member", userId: 1 }, shares: 2 }, { participant: { kind: "guest", guestMemberId: 11 }, shares: 1 }, { participant: { kind: "guest", guestMemberId: 12 }, shares: 1 }], 101],
  ] as Array<[string, any[], number]>) {
    await t.test(splitMethod, async () => {
      const f = await fixture();
      try {
        const response = await postExpense(f.database, requestBody({
          idempotencyKey: `${splitMethod}-request-key`, splitMethod, totalPaise, taxPaise: 0, tipPaise: 0, discountPaise: 0, participants, items: [],
          payer: { kind: "guest", guestMemberId: 11 },
        }));
        assert.equal(response?.status, 201, await response?.clone().text());
        const sum = await f.database.prepare("SELECT SUM(owed_paise) AS n FROM group_financial_expense_shares").first<any>();
        assert.equal(Number(sum.n), totalPaise);
        const payer = await f.database.prepare(`SELECT p.id FROM group_financial_expenses e JOIN group_financial_participants p
          ON p.id=e.paid_by_participant_id`).first<any>();
        const guest = await f.database.prepare("SELECT id FROM group_financial_participants WHERE guest_member_id=11").first<any>();
        assert.equal(payer.id, guest.id);
      } finally { await closeFixture(f); }
    });
  }
});

test("invalid identities, unbackfilled groups, and nonmembers are rejected without financial writes", async () => {
  const f = await fixture();
  try {
    const invalid = await postExpense(f.database, requestBody({ payer: { kind: "guest", guestMemberId: 999 } }));
    assert.equal(invalid?.status, 400);
    const invalidMember = await postExpense(f.database, requestBody({ payer: { kind: "member", userId: 3 } }));
    assert.equal(invalidMember?.status, 400);
    const unauthenticated = await postExpense(f.database, requestBody(), "not-a-session");
    assert.equal(unauthenticated?.status, 401);
    const outsider = await postExpense(f.database, requestBody({ groupId: 2 }));
    assert.equal(outsider?.status, 403);
    await f.database.prepare("UPDATE group_finance_backfill_state SET status='blocked' WHERE group_id=1").run();
    const notReady = await postExpense(f.database, requestBody({ idempotencyKey: "blocked-backfill-key" }));
    assert.equal(notReady?.status, 409);
    assert.equal(await count(f.database, "group_financial_expenses"), 0);
  } finally { await closeFixture(f); }
});

test("same idempotency request replays; changed payload conflicts without duplicates", async () => {
  const f = await fixture();
  try {
    const original = requestBody();
    assert.equal((await postExpense(f.database, original))?.status, 201);
    const replay = await postExpense(f.database, original);
    assert.equal(replay?.status, 200);
    assert.equal((await replay!.json() as any).replayed, true);
    const conflict = await postExpense(f.database, requestBody({ title: "Different title" }));
    assert.equal(conflict?.status, 409);
    assert.equal(await count(f.database, "group_financial_expenses"), 1);
    assert.equal(await count(f.database, "group_financial_expense_items"), 2);
    assert.equal(await count(f.database, "group_financial_expense_shares"), 3);
  } finally { await closeFixture(f); }
});

test("D1 batch failure rolls back every participant and financial record", async () => {
  const f = await fixture();
  try {
    await f.database.prepare("CREATE UNIQUE INDEX reject_finance_consumer_test ON group_financial_item_consumers(allocated_paise)").run();
    const response = await postExpense(f.database, requestBody());
    assert.equal(response?.status, 400);
    for (const table of ["group_financial_participants", "group_financial_expenses", "group_financial_expense_items", "group_financial_expense_shares", "group_financial_item_payers", "group_financial_item_consumers"]) {
      assert.equal(await count(f.database, table), 0, table);
    }
    assert.equal(await count(f.database, "activity_logs"), 0);
    const group = await f.database.prepare("SELECT updated_at FROM groups WHERE id=1").first<any>();
    assert.equal(group.updated_at, "2026-11-29 00:00:00");
  } finally { await closeFixture(f); }
});

test("concurrent identical retries create one complete financial record set", async () => {
  const f = await fixture();
  try {
    const results = await Promise.all([postExpense(f.database, requestBody()), postExpense(f.database, requestBody())]);
    assert.deepEqual(results.map(response => response?.status).sort(), [200, 201]);
    for (const [table, expected] of [["group_financial_expenses",1],["group_financial_expense_items",2],["group_financial_expense_shares",3],["group_financial_item_payers",2],["group_financial_item_consumers",3]] as Array<[string,number]>) {
      assert.equal(await count(f.database, table), expected, table);
    }
  } finally { await closeFixture(f); }
});

test("actual Worker settlement route atomically commits, replays, and rolls back failures",async()=>{
  const f=await fixture();
  try{
    await seedLegacyDebt(f.database,500);
    const body={groupId:3,payerUserId:2,receiverUserId:1,amountPaise:125,paymentMethod:"UPI",referenceCode:"test-ref",upiUri:"upi://pay?pa=recipient@upi",idempotencyKey:"settlement-create-001"};
    const send=()=>handleBalances(new Request("https://settleup.test/api/balances/settlements",{method:"POST",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify(body)}),{DB:f.database,SESSION_SECRET:secret});
    const [one,two]=await Promise.all([send(),send()]);
    assert.ok([201,200].includes(one?.status??0),await one?.clone().text());
    assert.ok([201,200].includes(two?.status??0),await two?.clone().text());
    assert.equal(await count(f.database,"settlements"),1);
    assert.equal(await count(f.database,"activity_logs"),1);
    assert.equal(await count(f.database,"notifications"),1);
    assert.equal(await count(f.database,"group_legacy_financial_operations"),1);
    const repeated=await send();
    assert.equal(repeated?.status,200);
    assert.equal((await repeated!.json() as any).replayed,true);
    const conflict=await handleBalances(new Request("https://settleup.test/api/balances/settlements",{method:"POST",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify({...body,amountPaise:126})}),{DB:f.database,SESSION_SECRET:secret});
    assert.equal(conflict?.status,409);

    await f.database.prepare(`CREATE TRIGGER fail_settlement_audit BEFORE INSERT ON activity_logs
      WHEN NEW.entity_type='settlement' BEGIN SELECT RAISE(ABORT,'injected audit failure'); END`).run();
    const failed=await handleBalances(new Request("https://settleup.test/api/balances/settlements",{method:"POST",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify({...body,idempotencyKey:"settlement-failure-001",referenceCode:"failure"})}),{DB:f.database,SESSION_SECRET:secret});
    assert.equal(failed?.status,409);
    assert.equal(await count(f.database,"settlements"),1,"failed D1 batch rolls back settlement insert");
    assert.equal(await count(f.database,"group_legacy_financial_operations"),1,"failed D1 batch rolls back operation claim");
    await f.database.prepare("DROP TRIGGER fail_settlement_audit").run();

    const lostBody={...body,idempotencyKey:"settlement-response-lost-01",referenceCode:"lost-response"};
    const lostRequest=new Request("https://settleup.test/api/balances/settlements",{method:"POST",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify(lostBody)});
    const dbProxy=new Proxy(f.database,{get(target,property){const value=(target as any)[property];if(property==="batch")return async(statements:any[])=>{await value.call(target,statements);throw new Error("simulated response loss after commit");};return typeof value==="function"?value.bind(target):value;}});
    const lostResponse=await handleBalances(lostRequest,{DB:dbProxy as D1Database,SESSION_SECRET:secret});
    assert.equal(lostResponse?.status,200,await lostResponse?.clone().text());
    assert.equal((await lostResponse!.json() as any).replayed,true);
    assert.equal(await count(f.database,"settlements"),2,"response loss after commit must not duplicate settlement");
  }finally{await closeFixture(f);}
});

test("actual Worker settlement confirmation is atomic and concurrent retries create one audit event",async()=>{
  const f=await fixture();
  try{
    await seedLegacyDebt(f.database,88);
    const created=await handleBalances(new Request("https://settleup.test/api/balances/settlements",{method:"POST",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify({groupId:3,payerUserId:2,receiverUserId:1,amountPaise:88,idempotencyKey:"settlement-confirm-seed-01"})}),{DB:f.database,SESSION_SECRET:secret});
    assert.equal(created?.status,201,await created?.clone().text());
    const {settlementId}=await created!.json() as any;
    const confirm=()=>handleBalances(new Request(`https://settleup.test/api/balances/settlements/${settlementId}/confirm`,{method:"POST",headers:{Authorization:`Bearer ${adminSessionToken}`}}),{DB:f.database,SESSION_SECRET:secret});
    const responses=await Promise.all([confirm(),confirm()]);
    assert.ok(responses.every(response=>response?.status===200));
    assert.equal((await f.database.prepare("SELECT status FROM settlements WHERE id=?").bind(settlementId).first<any>()).status,"confirmed");
    assert.equal(await f.database.prepare("SELECT COUNT(*) n FROM activity_logs WHERE entity_type='settlement' AND entity_id=? AND action='settlement_confirmed'").bind(settlementId).first<number>("n"),1);
    assert.equal((await f.database.prepare("SELECT COUNT(*) n FROM notifications WHERE type='settlement_confirmed'").first<any>()).n,1);
    assert.equal((await f.database.prepare("SELECT COUNT(*) n FROM group_legacy_financial_operations WHERE operation_type='settlement_confirm'").first<any>()).n,1);
  }finally{await closeFixture(f);}
});

async function seedLegacyDebt(database:D1Database,amountPaise:number){
  const expense=await database.prepare(`INSERT INTO expenses(group_id,paid_by_user_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date)
    VALUES(3,1,1,'Settlement test debt','equal',?,?, '2026-12-01')`).bind(amountPaise,amountPaise).run();
  await database.prepare('INSERT INTO expense_splits(expense_id,user_id,owed_paise) VALUES(?,?,?)').bind(Number(expense.meta.last_row_id),2,amountPaise).run();
}

test("canonical Worker settlement reserves exact paise, creates direct UPI intent and confirms only after report",async()=>{
  const f=await fixture();
  try{
    await seedCanonicalDebt(f.database);
    const body={payer:{kind:"member",userId:2},receiver:{kind:"member",userId:1},amountPaise:600,paymentMethod:"UPI",notes:"part payment",idempotencyKey:"canonical-settlement-001"};
    const first=await postCanonicalSettlement(f.database,1,body);
    assert.equal(first?.status,201,await first?.clone().text());
    const created=await first!.json() as any;
    assert.equal(created.status,"pending");assert.equal(created.amountPaise,600);
    const uri=new URL(created.upiUri);assert.equal(uri.protocol,"upi:");assert.equal(uri.searchParams.get("pa"),"admin@upi");
    assert.equal(uri.searchParams.get("pn"),"Admin");assert.equal(uri.searchParams.get("am"),"6.00");assert.equal(uri.searchParams.get("tr"),created.paymentReference);
    const stored=await f.database.prepare("SELECT status,payment_channel,recipient_upi_id_snapshot,recipient_name_snapshot,reference_code FROM group_financial_settlements WHERE id=?").bind(created.settlementId).first<any>();
    assert.deepEqual(stored,{status:"pending",payment_channel:"outside_manual",recipient_upi_id_snapshot:"admin@upi",recipient_name_snapshot:"Admin",reference_code:created.paymentReference});
    const replay=await postCanonicalSettlement(f.database,1,body);assert.equal(replay?.status,200);assert.equal((await replay!.json() as any).replayed,true);
    assert.equal(await count(f.database,"group_financial_settlements"),1);assert.equal(await count(f.database,"group_financial_settlement_events"),1);
    const conflict=await postCanonicalSettlement(f.database,1,{...body,amountPaise:601});assert.equal(conflict?.status,409);
    const overpay=await postCanonicalSettlement(f.database,1,{...body,amountPaise:401,idempotencyKey:"canonical-settlement-too-much"});
    assert.equal(overpay?.status,409);assert.equal(await count(f.database,"group_financial_settlements"),1);

    const reportRequest=()=>handleGroupFinance(new Request(`https://settleup.test/api/group-finance/settlements/${created.settlementId}/report`,{
      method:"POST",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify({idempotencyKey:"canonical-payment-report-001",paymentReference:"UTR-001"}),
    }),{DB:f.database,SESSION_SECRET:secret});
    const reported=await reportRequest();assert.equal(reported?.status,200,await reported?.clone().text());assert.equal((await reported!.json() as any).status,"recorded");
    assert.equal((await f.database.prepare("SELECT status,reference_code FROM group_financial_settlements WHERE id=?").bind(created.settlementId).first<any>()).reference_code,"UTR-001");
    const [reportReplayA,reportReplayB]=await Promise.all([reportRequest(),reportRequest()]);
    assert.ok([reportReplayA?.status,reportReplayB?.status].every(status=>status===200));
    const reportConflict=await handleGroupFinance(new Request(`https://settleup.test/api/group-finance/settlements/${created.settlementId}/report`,{
      method:"POST",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify({idempotencyKey:"canonical-payment-report-001",paymentReference:"DIFFERENT-UTR"}),
    }),{DB:f.database,SESSION_SECRET:secret});assert.equal(reportConflict?.status,409);
    assert.equal(await f.database.prepare("SELECT COUNT(*) n FROM group_financial_settlement_events WHERE settlement_id=? AND event_type='outside_payment_reported'").bind(created.settlementId).first<number>("n"),1);

    const confirm=()=>handleGroupFinance(new Request(`https://settleup.test/api/group-finance/settlements/${created.settlementId}/confirm`,{
      method:"POST",headers:{Authorization:`Bearer ${adminSessionToken}`,"Content-Type":"application/json"},body:JSON.stringify({idempotencyKey:"canonical-recipient-confirm-001",evidenceReference:"bank-app-checked"}),
    }),{DB:f.database,SESSION_SECRET:secret});
    const [confirmA,confirmB]=await Promise.all([confirm(),confirm()]);
    assert.ok([confirmA?.status,confirmB?.status].every(status=>status===200));
    const confirmConflict=await handleGroupFinance(new Request(`https://settleup.test/api/group-finance/settlements/${created.settlementId}/confirm`,{
      method:"POST",headers:{Authorization:`Bearer ${adminSessionToken}`,"Content-Type":"application/json"},body:JSON.stringify({idempotencyKey:"canonical-recipient-confirm-001",evidenceReference:"different-evidence"}),
    }),{DB:f.database,SESSION_SECRET:secret});assert.equal(confirmConflict?.status,409);
    const final=await f.database.prepare("SELECT status,confirmed_by_user_id,confirmed_at,confirmation_method,confirmation_evidence_reference FROM group_financial_settlements WHERE id=?").bind(created.settlementId).first<any>();
    assert.equal(final.status,"confirmed");assert.equal(final.confirmed_by_user_id,1);assert.ok(final.confirmed_at);assert.equal(final.confirmation_method,"recipient");assert.equal(final.confirmation_evidence_reference,"bank-app-checked");
    assert.equal(await f.database.prepare("SELECT COUNT(*) n FROM group_financial_settlement_events WHERE settlement_id=? AND event_type='recipient_confirmed'").bind(created.settlementId).first<number>("n"),1);
  }finally{await closeFixture(f);}
});

test("canonical Worker concurrent partial payments reserve balances; lost response replay is durable",async()=>{
  const f=await fixture();
  try{
    await seedCanonicalDebt(f.database);
    const base={payer:{kind:"member",userId:2},receiver:{kind:"member",userId:1},paymentMethod:"UPI"};
    const bodyA={...base,amountPaise:600,idempotencyKey:"canonical-concurrent-partial-a"};
    const bodyB={...base,amountPaise:600,idempotencyKey:"canonical-concurrent-partial-b"};
    const [a,b]=await Promise.all([postCanonicalSettlement(f.database,1,bodyA),postCanonicalSettlement(f.database,1,bodyB)]);
    assert.deepEqual([a?.status,b?.status].sort(),[201,409]);
    assert.equal(await count(f.database,"group_financial_settlements"),1);
    const lostBody={...base,amountPaise:100,idempotencyKey:"canonical-settlement-lost-response"};
    const request=()=>new Request("https://settleup.test/api/group-finance/groups/1/settlements",{method:"POST",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify(lostBody)});
    const proxy=new Proxy(f.database,{get(target,property){const value=(target as any)[property];if(property==="batch")return async(statements:any[])=>{await value.call(target,statements);throw new Error("simulated response loss after D1 commit");};return typeof value==="function"?value.bind(target):value;}});
    const lost=await handleGroupFinance(request(),{DB:proxy as D1Database,SESSION_SECRET:secret});
    assert.equal(lost?.status,200,await lost?.clone().text());assert.equal((await lost!.json() as any).replayed,true);
    const replay=await postCanonicalSettlement(f.database,1,lostBody);assert.equal(replay?.status,200);
    assert.equal(await count(f.database,"group_financial_settlements"),2);assert.equal(await count(f.database,"group_finance_write_operations"),2);
  }finally{await closeFixture(f);}
});

test("canonical Worker settlement batch failure rolls back claim, settlement and event",async()=>{
  const f=await fixture();
  try{
    await seedCanonicalDebt(f.database);
    await f.database.prepare(`CREATE TRIGGER reject_canonical_settlement_event BEFORE INSERT ON group_financial_settlement_events
      WHEN NEW.event_type='created' BEGIN SELECT RAISE(ABORT,'injected canonical settlement audit failure'); END`).run();
    const body={payer:{kind:"member",userId:2},receiver:{kind:"member",userId:1},amountPaise:100,idempotencyKey:"canonical-settlement-rollback"};
    const response=await postCanonicalSettlement(f.database,1,body);
    assert.equal(response?.status,409);
    assert.equal(await count(f.database,"group_financial_settlements"),0);
    assert.equal(await count(f.database,"group_financial_settlement_events"),0);
    assert.equal(await f.database.prepare("SELECT COUNT(*) n FROM group_finance_write_operations WHERE idempotency_key=?").bind(body.idempotencyKey).first<number>("n"),0);
    assert.deepEqual(await f.database.prepare("SELECT id,total_paise,archived_at FROM group_financial_expenses WHERE id=31").first<any>(),{id:31,total_paise:1000,archived_at:null});
    assert.deepEqual(await f.database.prepare("SELECT expense_id,participant_id,owed_paise FROM group_financial_expense_shares WHERE expense_id=31").first<any>(),{expense_id:31,participant_id:22,owed_paise:1000});
  }finally{await closeFixture(f);}
});

test("canonical receiver can directly confirm a pending cash settlement without payer report or UTR",async()=>{
  const f=await fixture();
  try{
    await seedCanonicalDebt(f.database);
    const createdResponse=await postCanonicalSettlement(f.database,1,{payer:{kind:"member",userId:2},receiver:{kind:"member",userId:1},amountPaise:100,paymentMethod:"cash",idempotencyKey:"canonical-cash-direct-001"});
    assert.equal(createdResponse?.status,201,await createdResponse?.clone().text());
    const created=await createdResponse!.json() as any;
    assert.equal(created.status,"pending");
    const confirmed=await handleGroupFinance(new Request(`https://settleup.test/api/group-finance/settlements/${created.settlementId}/confirm`,{
      method:"POST",headers:{Authorization:`Bearer ${adminSessionToken}`,"Content-Type":"application/json"},body:JSON.stringify({idempotencyKey:"canonical-cash-recipient-confirm-001"}),
    }),{DB:f.database,SESSION_SECRET:secret});
    assert.equal(confirmed?.status,200,await confirmed?.clone().text());
    assert.equal((await confirmed!.json() as any).status,"confirmed");
    const stored=await f.database.prepare("SELECT status,confirmation_method,confirmation_evidence_reference FROM group_financial_settlements WHERE id=?").bind(created.settlementId).first<any>();
    assert.deepEqual(stored,{status:"confirmed",confirmation_method:"recipient_direct",confirmation_evidence_reference:null});
    assert.equal(await f.database.prepare("SELECT COUNT(*) n FROM group_financial_settlement_events WHERE settlement_id=? AND event_type='recipient_confirmed'").bind(created.settlementId).first<number>("n"),1);
    assert.equal(await f.database.prepare("SELECT COUNT(*) n FROM group_financial_settlement_events WHERE settlement_id=? AND event_type='outside_payment_reported'").bind(created.settlementId).first<number>("n"),0);
  }finally{await closeFixture(f);}
});

test("canonical Worker settlement enforces guest and admin confirmation policy and readiness",async()=>{
  const f=await fixture();
  try{
    await seedCanonicalDebt(f.database);
    // Registered member owes a guest: only the converted guest recipient may confirm.
    await f.database.prepare(`INSERT INTO group_financial_expenses(id,group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
      VALUES(32,1,23,1,'Guest credit','equal',300,300,'2026-11-29','guest-credit-seed')`).run();
    await f.database.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(1,32,22,300)").run();
    const memberToGuest=await postCanonicalSettlement(f.database,1,{payer:{kind:"member",userId:2},receiver:{kind:"guest",guestMemberId:11},amountPaise:200,idempotencyKey:"canonical-member-guest-01"});
    assert.equal(memberToGuest?.status,201,await memberToGuest?.clone().text());
    const first=await memberToGuest!.json() as any;assert.equal(first.upiUri,null,"guest UPI is not fabricated");
    const report=await handleGroupFinance(new Request(`https://settleup.test/api/group-finance/settlements/${first.settlementId}/report`,{
      method:"POST",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify({idempotencyKey:"canonical-member-guest-report",paymentReference:"UTR-GUEST"}),
    }),{DB:f.database,SESSION_SECRET:secret});assert.equal(report?.status,200);
    const adminConfirm=await handleGroupFinance(new Request(`https://settleup.test/api/group-finance/settlements/${first.settlementId}/confirm`,{
      method:"POST",headers:{Authorization:`Bearer ${adminSessionToken}`,"Content-Type":"application/json"},body:JSON.stringify({idempotencyKey:"canonical-admin-no-bypass"}),
    }),{DB:f.database,SESSION_SECRET:secret});assert.equal(adminConfirm?.status,409);
    assert.equal((await f.database.prepare("SELECT status FROM group_financial_settlements WHERE id=?").bind(first.settlementId).first<any>()).status,"recorded");

    // Guest-to-guest confirmation is an explicit evidence-checked admin exception.
    await f.database.prepare(`INSERT INTO group_financial_expenses(id,group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
      VALUES(33,1,23,1,'Guest to guest','equal',100,100,'2026-11-29','guest-guest-seed')`).run();
    await f.database.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(1,33,24,100)").run();
    const guestToGuest=await postCanonicalSettlement(f.database,1,{payer:{kind:"guest",guestMemberId:12},receiver:{kind:"guest",guestMemberId:11},amountPaise:75,idempotencyKey:"canonical-guests-admin-01"},adminSessionToken);
    assert.equal(guestToGuest?.status,201,await guestToGuest?.clone().text());
    const guestSettlement=await guestToGuest!.json() as any;
    const noEvidence=await handleGroupFinance(new Request(`https://settleup.test/api/group-finance/settlements/${guestSettlement.settlementId}/confirm`,{
      method:"POST",headers:{Authorization:`Bearer ${adminSessionToken}`,"Content-Type":"application/json"},body:JSON.stringify({idempotencyKey:"canonical-guests-no-evidence"}),
    }),{DB:f.database,SESSION_SECRET:secret});assert.equal(noEvidence?.status,409);
    const withEvidence=await handleGroupFinance(new Request(`https://settleup.test/api/group-finance/settlements/${guestSettlement.settlementId}/confirm`,{
      method:"POST",headers:{Authorization:`Bearer ${adminSessionToken}`,"Content-Type":"application/json"},body:JSON.stringify({idempotencyKey:"canonical-guests-with-evidence",evidenceReference:"admin-reviewed-attachment"}),
    }),{DB:f.database,SESSION_SECRET:secret});assert.equal(withEvidence?.status,200,await withEvidence?.clone().text());
    const event=await f.database.prepare("SELECT event_type,actor_user_id,evidence_reference FROM group_financial_settlement_events WHERE settlement_id=? AND event_type='admin_evidence_verified'").bind(guestSettlement.settlementId).first<any>();
    assert.deepEqual(event,{event_type:"admin_evidence_verified",actor_user_id:1,evidence_reference:"admin-reviewed-attachment"});

    await f.database.prepare("UPDATE group_finance_write_control SET settlement_mode='legacy' WHERE group_id=1").run();
    const blocked=await postCanonicalSettlement(f.database,1,{payer:{kind:"member",userId:2},receiver:{kind:"member",userId:1},amountPaise:1,idempotencyKey:"canonical-settlement-not-ready"});
    assert.equal(blocked?.status,409);
  }finally{await closeFixture(f);}
});

test("canonical Worker summary and expense readers include typed guest balances and preserve archived history",async()=>{
  const f=await fixture();
  try{
    await f.database.prepare("INSERT INTO group_financial_participants(id,group_id,user_id,display_name_snapshot) VALUES(21,1,1,'Admin'),(22,1,2,'Member')").run();
    await f.database.prepare("INSERT INTO group_financial_participants(id,group_id,guest_member_id,display_name_snapshot) VALUES(23,1,11,'Guest A')").run();
    await f.database.prepare(`INSERT INTO group_financial_expenses(id,group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
      VALUES(31,1,23,1,'Canonical guest expense','equal',100,100,'2026-11-29','canonical-reader-active')`).run();
    await f.database.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(1,31,22,100)").run();
    await f.database.prepare(`INSERT INTO group_financial_expenses(id,group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key,archived_at)
      VALUES(1,1,21,1,'Archived revision','equal',200,200,'2026-11-28','canonical-reader-archived','2026-11-29 00:00:00')`).run();
    await f.database.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(1,1,23,200)").run();
    await f.database.prepare(`INSERT INTO settlements(id,group_id,payer_user_id,receiver_user_id,amount_paise,payment_method,reference_code,upi_uri,status,notes,created_by,confirmed_at)
      VALUES(91,1,1,2,25,'UPI','legacy-ref','upi://pay?pa=old@upi','confirmed','legacy note',1,'2025-10-01 12:00:00')`).run();
    await f.database.prepare(`INSERT INTO group_financial_settlements(id,group_id,payer_participant_id,receiver_participant_id,amount_paise,payment_method,payment_channel,reference_code,status,created_by_user_id,source_legacy_settlement_id,idempotency_key)
      VALUES(91,1,21,22,25,'UPI','outside_manual','legacy-ref','confirmed',1,91,'backfill:legacy-91')`).run();
    await f.database.prepare(`INSERT INTO group_financial_settlement_legacy_details(settlement_id,group_id,source_legacy_settlement_id,source_legacy_upi_uri)
      VALUES(91,1,91,'upi://pay?pa=old@upi')`).run();
    const get=(path:string)=>handleGroupFinance(new Request(`https://settleup.test${path}`,{headers:{Authorization:`Bearer ${sessionToken}`}}),{DB:f.database,SESSION_SECRET:secret});
    const response=await get("/api/group-finance/groups/1/summary");assert.equal(response?.status,200,await response?.clone().text());
    const summary=await response!.json() as any;
    assert.equal(summary.totalExpenditurePaise,100);assert.equal(summary.expenses.length,1);
    const member=summary.members.find((value:any)=>value.userId===2),guest=summary.members.find((value:any)=>value.guestMemberId===11);
    assert.equal(member.netPaise,-125);assert.equal(guest.netPaise,100);assert.equal(guest.userId,null);
    assert.equal(summary.transfers.reduce((total:number,row:any)=>total+row.amountPaise,0),125);
    assert.equal(summary.transfers.find((row:any)=>row.to.guestMemberId===11)?.amountPaise,100);
    const legacySettlement=summary.settlements.find((value:any)=>value.source_legacy_settlement_id===91);
    assert.equal(legacySettlement.confirmationProvenance,"legacy_unknown");
    assert.equal(legacySettlement.confirmed_by_user_id,null);
    assert.equal(legacySettlement.legacyDetails.source_legacy_status,"confirmed");
    assert.equal(legacySettlement.events.length,0,"unknown historical confirmation provenance does not fabricate events");
    const all=await get("/api/group-finance/expenses?groupId=1");assert.equal(all?.status,200);
    assert.equal((await all!.json() as any).expenses.length,2,"history includes archived revisions");
    const archived=await get("/api/group-finance/expenses/1");assert.equal(archived?.status,200);assert.equal((await archived!.json() as any).expense.archived_at,"2026-11-29 00:00:00");
    assert.equal((await get("/api/group-finance/groups/3/summary"))?.status,409,"legacy group does not read a canonical ledger");
    assert.equal((await get("/api/group-finance/groups/2/summary"))?.status,403,"cross-group summary remains forbidden");
    assert.equal((await get("/api/group-finance/overview"))?.status,200);
  }finally{await closeFixture(f);}
});

test("Worker balance impact preview is read-only, guest-aware, version-checked and uses exact split paise",async()=>{
  const f=await fixture();
  try{
    await seedCanonicalDebt(f.database);
    const snapshot=async()=>Object.fromEntries(await Promise.all(["group_financial_expenses","group_financial_expense_shares","group_financial_participants","group_financial_expense_items","group_finance_write_operations","activity_logs","group_financial_settlements","group_financial_settlement_events"].map(async table=>[table,await count(f.database,table)])));
    const before=await snapshot();
    const send=(body:any,token=sessionToken)=>handleGroupFinance(new Request("https://settleup.test/api/group-finance/expenses/31/impact-preview",{
      method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify(body),
    }),{DB:f.database,SESSION_SECRET:secret});
    const proposals=[
      {splitMethod:"equal",totalPaise:101,participants:[{participant:{kind:"guest",guestMemberId:11}},{participant:{kind:"member",userId:2}}],items:[]},
      {splitMethod:"exact",totalPaise:101,participants:[{participant:{kind:"guest",guestMemberId:11},exactPaise:61},{participant:{kind:"member",userId:2},exactPaise:40}],items:[]},
      {splitMethod:"percentage",totalPaise:101,participants:[{participant:{kind:"guest",guestMemberId:11},basisPoints:5000},{participant:{kind:"member",userId:2},basisPoints:5000}],items:[]},
      {splitMethod:"itemized",taxPaise:1,tipPaise:0,discountPaise:0,participants:[],items:[{key:"preview-meal",name:"Meal",unitPricePaise:100,quantity:1,payer:{kind:"guest",guestMemberId:12},consumers:[{kind:"guest",guestMemberId:11},{kind:"member",userId:2}]}]},
    ];
    for(const proposal of proposals){
      const response=await send({mode:"replace",expectedVersion:1,title:"Preview only",expenseDate:"2026-11-30",payer:{kind:"member",userId:1},...proposal});
      assert.equal(response?.status,200,await response?.clone().text());const result=await response!.json() as any;
      assert.equal(result.preview.totalExpenditureAfterPaise,result.preview.totalExpenditureBeforePaise-1000+(proposal.splitMethod==="itemized"?101:(proposal.totalPaise??0)));
      assert.equal(result.preview.participantImpacts.reduce((sum:number,row:any)=>sum+row.deltaPaise,0),0,"payer credits reconcile to consumer shares");
      assert.equal(result.preview.settlementsChanged,false);assert.equal(result.preview.settlementRecordsChanged,0);
    }
    const archive=await send({mode:"archive",expectedVersion:1});assert.equal(archive?.status,200,await archive?.clone().text());
    const archivedPreview=await archive!.json() as any;assert.equal(archivedPreview.preview.totalExpenditureAfterPaise,archivedPreview.preview.totalExpenditureBeforePaise-1000);
    assert.equal((await send({mode:"archive",expectedVersion:2}))?.status,409,"stale expense versions cannot be previewed");
    const outsider="preview-outsider-session";await f.database.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,3,datetime('now','+1 day'))").bind(await hashToken(outsider,secret)).run();
    assert.equal((await send({mode:"archive",expectedVersion:1},outsider))?.status,403);
    assert.deepEqual(await snapshot(),before,"preview creates no financial rows, participants, operations, audit events or settlement changes");
  }finally{await closeFixture(f);}
});

test("actual Worker legacy expense create batches all rows with idempotent retry and injected rollback",async()=>{
  const f=await fixture();
  try{
    const body={groupId:3,paidByUserId:2,title:"Legacy atomic meal",category:"Food",splitMethod:"itemized",expenseDate:"2026-11-29",taxPaise:1,tipPaise:0,discountPaise:0,
      participants:[{userId:1},{userId:2}],items:[{key:"dish-1",name:"Meal",unitPricePaise:101,quantity:1,consumerUserIds:[1,2],paidByUserId:1}]};
    const send=(payload:any)=>handleExpenses(new Request("https://settleup.test/api/expenses",{method:"POST",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify(payload)}),{DB:f.database,SESSION_SECRET:secret});
    const keyed={...body,idempotencyKey:"legacy-expense-create-001"};
    const [first,retry]=await Promise.all([send(keyed),send(keyed)]);
    assert.ok([200,201].includes(first?.status??0),await first?.clone().text());
    assert.ok([200,201].includes(retry?.status??0),await retry?.clone().text());
    assert.equal(await count(f.database,"expenses"),1);
    assert.equal(await count(f.database,"expense_items"),1);
    assert.equal(await count(f.database,"expense_item_payers"),1);
    assert.equal(await count(f.database,"item_consumers"),2);
    assert.equal(await count(f.database,"expense_splits"),2);
    assert.equal(await count(f.database,"group_legacy_financial_operations"),1);

    const beforeCommitBody={...body,idempotencyKey:"legacy-expense-before-commit-01",title:"Pre-commit failure"};
    const preCommitDb=new Proxy(f.database,{get(target,property){const value=(target as any)[property];if(property==="batch")return async()=>{throw new Error("injected failure before D1 batch");};return typeof value==="function"?value.bind(target):value;}});
    const beforeCommit=await handleExpenses(new Request("https://settleup.test/api/expenses",{method:"POST",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify(beforeCommitBody)}),{DB:preCommitDb as D1Database,SESSION_SECRET:secret});
    assert.equal(beforeCommit?.status,409);
    assert.equal(await count(f.database,"expenses"),1,"failure before the atomic batch creates no expense");

    const lostBody={...body,idempotencyKey:"legacy-expense-response-lost-01",title:"Lost response meal"};
    const lostRequest=new Request("https://settleup.test/api/expenses",{method:"POST",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify(lostBody)});
    const committedDb=new Proxy(f.database,{get(target,property){const value=(target as any)[property];if(property==="batch")return async(statements:any[])=>{await value.call(target,statements);throw new Error("simulated response loss after commit");};return typeof value==="function"?value.bind(target):value;}});
    const lostResponse=await handleExpenses(lostRequest,{DB:committedDb as D1Database,SESSION_SECRET:secret});
    assert.equal(lostResponse?.status,200,await lostResponse?.clone().text());
    assert.equal((await lostResponse!.json() as any).replayed,true);
    assert.equal(await count(f.database,"expenses"),2,"a committed write whose response was lost is replayed, not duplicated");

    await f.database.prepare("CREATE TRIGGER fail_legacy_splits BEFORE INSERT ON expense_splits BEGIN SELECT RAISE(ABORT,'injected split failure'); END").run();
    const failed=await send({...body,idempotencyKey:"legacy-expense-failure-001",title:"Rollback meal"});
    assert.equal(failed?.status,409);
    assert.equal(await count(f.database,"expenses"),2);
    assert.equal(await count(f.database,"expense_items"),2);
    assert.equal(await count(f.database,"group_legacy_financial_operations"),2);
  }finally{await closeFixture(f);}
});

test("concurrent legacy Worker expense creates use native IDs and keep all children attached to the correct operation",async()=>{
  const f=await fixture();
  try{
    const make=(title:string,idempotencyKey:string,firstPrice:number,secondPrice:number)=>({
      groupId:3,paidByUserId:2,title,category:"Food",splitMethod:"itemized",expenseDate:"2026-11-30",idempotencyKey,
      participants:[{userId:1},{userId:2}],
      items:[
        {key:"first",name:`${title} first`,unitPricePaise:firstPrice,quantity:1,paidByUserId:1,consumerUserIds:[1,2]},
        {key:"second",name:`${title} second`,unitPricePaise:secondPrice,quantity:1,paidByUserId:2,consumerUserIds:[2]},
      ],
    });
    const send=(payload:any)=>handleExpenses(new Request("https://settleup.test/api/expenses",{method:"POST",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify(payload)}),{DB:f.database,SESSION_SECRET:secret});
    const [first,second]=await Promise.all([
      send(make("Concurrent A","legacy-native-create-A",101,103)),
      send(make("Concurrent B","legacy-native-create-B",107,109)),
    ]);
    assert.equal(first?.status,201,await first?.clone().text());assert.equal(second?.status,201,await second?.clone().text());
    const firstResult=await first!.json() as any,secondResult=await second!.json() as any;
    assert.notEqual(firstResult.expenseId,secondResult.expenseId);
    for(const [key,result] of [["legacy-native-create-A",firstResult],["legacy-native-create-B",secondResult]] as const){
      const expense=await f.database.prepare(`SELECT e.id,e.financial_operation_id,o.id operation_id,o.result_expense_id,json_extract(o.result_json,'$.expenseId') response_expense_id
        FROM expenses e JOIN group_legacy_financial_operations o ON o.id=e.financial_operation_id WHERE o.idempotency_key=?`).bind(key).first<any>();
      assert.equal(expense.id,result.expenseId);assert.equal(expense.operation_id,expense.financial_operation_id);
      assert.equal(expense.result_expense_id,result.expenseId);assert.equal(expense.response_expense_id,result.expenseId);
      const items=await f.database.prepare(`SELECT i.id,i.expense_id,i.client_key,p.paid_by_user_id
        FROM expense_items i JOIN expense_item_payers p ON p.item_id=i.id WHERE i.expense_id=? ORDER BY i.client_key`).bind(result.expenseId).all<any>();
      assert.equal(items.results?.length,2);assert.equal(new Set(items.results?.map((row:any)=>row.id)).size,2);
      assert.ok(items.results?.every((row:any)=>row.expense_id===result.expenseId));
      assert.deepEqual(items.results?.map((row:any)=>row.paid_by_user_id),[1,2]);
      assert.equal((await f.database.prepare(`SELECT COUNT(*) n FROM item_consumers c JOIN expense_items i ON i.id=c.item_id WHERE i.expense_id=?`).bind(result.expenseId).first<any>()).n,key.endsWith("A")?3:3);
      assert.equal((await f.database.prepare("SELECT COUNT(*) n FROM expense_splits WHERE expense_id=?").bind(result.expenseId).first<any>()).n,2);
    }
    const retry=await send(make("Concurrent A","legacy-native-create-A",101,103));assert.equal(retry?.status,200);assert.equal((await retry!.json() as any).replayed,true);
    const conflict=await send(make("Different payload","legacy-native-create-A",101,103));assert.equal(conflict?.status,409);
    const originalCount=await count(f.database,"expenses");
    await f.database.prepare("CREATE TRIGGER reject_concurrent_create BEFORE INSERT ON expense_splits BEGIN SELECT RAISE(ABORT,'injected concurrent create rollback'); END").run();
    const failed=await send(make("Rollback candidate","legacy-native-create-rollback",113,127));assert.equal(failed?.status,409);
    assert.equal(await count(f.database,"expenses"),originalCount);assert.equal(await count(f.database,"legacy_expense_revision_snapshots"),0);
    assert.equal(await f.database.prepare("SELECT COUNT(*) n FROM group_legacy_financial_operations WHERE idempotency_key='legacy-native-create-rollback'").first<any>().then((row:any)=>row.n),0);
  }finally{await closeFixture(f);}
});

test("legacy Worker settlement, UPI and expense routes reject non-legacy settlement mode without writes",async()=>{
  const f=await fixture();
  try{
    await f.database.prepare(`INSERT INTO settlements(group_id,payer_user_id,receiver_user_id,amount_paise,payment_method,status,notes,created_by)
      VALUES(3,2,1,25,'UPI','recorded','preserve this pending record',2)`).run();
    const original=await f.database.prepare("SELECT * FROM settlements WHERE group_id=3").first<any>();
    await f.database.prepare("UPDATE group_finance_write_control SET settlement_mode='dual_write' WHERE group_id=3").run();
    const post=(path:string,body:unknown)=>new Request(`https://settleup.test${path}`,{method:"POST",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify(body)});
    const settlement=await handleBalances(post("/api/balances/settlements",{groupId:3,payerUserId:2,receiverUserId:1,amountPaise:10,idempotencyKey:"dualwrite-settle-key-01"}),{DB:f.database,SESSION_SECRET:secret});
    assert.equal(settlement?.status,409);
    const confirm=await handleBalances(new Request("https://settleup.test/api/balances/settlements/1/confirm",{method:"POST",headers:{Authorization:`Bearer ${adminSessionToken}`}}),{DB:f.database,SESSION_SECRET:secret});
    assert.equal(confirm?.status,409);
    const qr=await handleBalances(post("/api/balances/upi-qr",{groupId:3,receiverUserId:1,amountPaise:25}),{DB:f.database,SESSION_SECRET:secret});
    assert.equal(qr?.status,409);
    const expense=await handleExpenses(post("/api/expenses",{groupId:3,paidByUserId:2,title:"Must remain blocked",category:"Food",splitMethod:"equal",totalPaise:10,participants:[{userId:2}],items:[],expenseDate:"2026-11-29",idempotencyKey:"dualwrite-expense-key-01"}),{DB:f.database,SESSION_SECRET:secret});
    assert.equal(expense?.status,409);
    assert.deepEqual(await f.database.prepare("SELECT * FROM settlements WHERE group_id=3").first<any>(),original);
    assert.equal(await count(f.database,"expenses"),0);
    assert.equal(await count(f.database,"group_legacy_financial_operations"),0);
    assert.equal((await f.database.prepare("SELECT phase,settlement_mode FROM group_finance_write_control WHERE group_id=3").first<any>()).phase,"legacy");
  }finally{await closeFixture(f);}
});

test("actual Worker archive preserves historical children and safely replays committed response loss",async()=>{
  const f=await fixture();
  try{
    const result=await f.database.prepare(`INSERT INTO expenses(group_id,paid_by_user_id,created_by_user_id,title,category,split_method,subtotal_paise,total_paise,expense_date)
      VALUES(3,2,1,'Archive Worker fixture','Food','equal',100,100,'2026-11-29')`).run();
    const expenseId=Number(result.meta.last_row_id);
    await f.database.prepare("INSERT INTO expense_splits(expense_id,user_id,owed_paise) VALUES(?,?,?)").bind(expenseId,2,100).run();
    const row=await f.database.prepare("SELECT updated_at FROM expenses WHERE id=?").bind(expenseId).first<any>();
    const payload={idempotencyKey:"worker-archive-operation-001",expectedUpdatedAt:row.updated_at,expectedVersion:1,reason:"test archive"};
    const request=()=>new Request(`https://settleup.test/api/expenses/${expenseId}`,{method:"DELETE",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify(payload)});
    const failAudit=await f.database.prepare(`CREATE TRIGGER fail_archive_audit BEFORE INSERT ON activity_logs WHEN NEW.action='expense_archived'
      BEGIN SELECT RAISE(ABORT,'injected archive audit failure'); END`).run();
    const failed=await handleExpenses(request(),{DB:f.database,SESSION_SECRET:secret});
    assert.equal(failed?.status,409);
    assert.equal((await f.database.prepare("SELECT archived_at FROM expenses WHERE id=?").bind(expenseId).first<any>()).archived_at,null);
    assert.equal(await count(f.database,"group_legacy_financial_operations"),0);
    await f.database.prepare("DROP TRIGGER fail_archive_audit").run();

    const dbProxy=new Proxy(f.database,{get(target,property){const value=(target as any)[property];if(property==="batch")return async(statements:any[])=>{await value.call(target,statements);throw new Error("simulated response loss after commit");};return typeof value==="function"?value.bind(target):value;}});
    const committed=await handleExpenses(request(),{DB:dbProxy as D1Database,SESSION_SECRET:secret});
    assert.equal(committed?.status,200,await committed?.clone().text());
    assert.equal((await committed!.json() as any).replayed,true);
    const replay=await handleExpenses(request(),{DB:f.database,SESSION_SECRET:secret});
    assert.equal(replay?.status,200);
    assert.equal((await replay!.json() as any).replayed,true);
    assert.ok((await f.database.prepare("SELECT archived_at FROM expenses WHERE id=?").bind(expenseId).first<any>()).archived_at);
    assert.equal(await count(f.database,"expense_splits"),1,"archive preserves historical split rows");
    assert.equal(await count(f.database,"group_legacy_financial_operations"),1);
    assert.equal(await count(f.database,"activity_logs"),1);
  }finally{await closeFixture(f);}
});

test("actual Worker expense edit replays a committed response loss before stale-version rejection",async()=>{
  const f=await fixture();
  try{
    const inserted=await f.database.prepare(`INSERT INTO expenses(group_id,paid_by_user_id,created_by_user_id,title,category,split_method,subtotal_paise,total_paise,expense_date)
      VALUES(3,2,1,'Edit fixture','Food','equal',100,100,'2026-11-29')`).run();
    const expenseId=Number(inserted.meta.last_row_id);
    await f.database.prepare("INSERT INTO expense_splits(expense_id,user_id,owed_paise) VALUES(?,?,?),(?,?,?)").bind(expenseId,1,50,expenseId,2,50).run();
    const original=await f.database.prepare("SELECT updated_at FROM expenses WHERE id=?").bind(expenseId).first<any>();
    const body={groupId:3,idempotencyKey:"worker-edit-response-lost-001",expectedUpdatedAt:original.updated_at,paidByUserId:1,title:"Edited fixture",category:"Food",splitMethod:"equal",expenseDate:"2026-11-29",totalPaise:120,
      participants:[{userId:1},{userId:2}],items:[]};
    const request=()=>new Request(`https://settleup.test/api/expenses/${expenseId}`,{method:"PUT",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify(body)});
    const dbProxy=new Proxy(f.database,{get(target,property){const value=(target as any)[property];if(property==="batch")return async(statements:any[])=>{await value.call(target,statements);throw new Error("simulated edit response loss");};return typeof value==="function"?value.bind(target):value;}});
    const response=await handleExpenses(request(),{DB:dbProxy as D1Database,SESSION_SECRET:secret});
    assert.equal(response?.status,200,await response?.clone().text());
    assert.equal((await response!.json() as any).replayed,true);
    const replay=await handleExpenses(request(),{DB:f.database,SESSION_SECRET:secret});
    assert.equal(replay?.status,200);
    assert.equal((await replay!.json() as any).replayed,true);
    assert.equal((await f.database.prepare("SELECT title,total_paise FROM expenses WHERE id=?").bind(expenseId).first<any>()).total_paise,120);
    assert.equal(await count(f.database,"expense_splits"),2);
    assert.equal((await f.database.prepare("SELECT COUNT(*) n FROM activity_logs WHERE action='expense_updated' AND entity_id=?").bind(expenseId).first<any>()).n,1);
  }finally{await closeFixture(f);}
});

test("legacy Worker expense edit snapshots item payers, consumers and splits before atomic replacement",async()=>{
  const f=await fixture();
  try{
    const seeded=await f.database.prepare(`INSERT INTO expenses(group_id,paid_by_user_id,created_by_user_id,title,category,split_method,subtotal_paise,total_paise,expense_date)
      VALUES(3,1,1,'Legacy before edit','Food','itemized',100,100,'2026-11-29')`).run();
    const id=Number(seeded.meta.last_row_id);
    const item=await f.database.prepare("INSERT INTO expense_items(expense_id,client_key,name,unit_price_paise,quantity,total_paise,category) VALUES(?, 'old','Old item',100,1,100,'Food')").bind(id).run();
    const itemId=Number(item.meta.last_row_id);
    await f.database.prepare("INSERT INTO expense_item_payers(item_id,paid_by_user_id) VALUES(?,1)").bind(itemId).run();
    await f.database.prepare("INSERT INTO item_consumers(item_id,user_id,share_weight) VALUES(?,?,1),(?,?,2)").bind(itemId,1,itemId,2).run();
    await f.database.prepare("INSERT INTO expense_splits(expense_id,user_id,owed_paise,item_subtotal_paise) VALUES(?,?,50,50),(?,?,50,50)").bind(id,1,id,2).run();
    const original=await f.database.prepare("SELECT updated_at,version FROM expenses WHERE id=?").bind(id).first<any>();
    const body={groupId:3,idempotencyKey:"worker-legacy-edit-history-001",expectedUpdatedAt:original.updated_at,expectedVersion:1,paidByUserId:2,title:"Legacy after edit",category:"Food",splitMethod:"itemized",expenseDate:"2026-11-29",totalPaise:200,
      participants:[{userId:1},{userId:2}],items:[{key:"new",name:"New item",unitPricePaise:200,quantity:1,paidByUserId:2,consumerUserIds:[1,2]}]};
    const send=(value:any)=>handleExpenses(new Request(`https://settleup.test/api/expenses/${id}`,{method:"PUT",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify(value)}),{DB:f.database,SESSION_SECRET:secret});
    const saved=await send(body);assert.equal(saved?.status,200,await saved?.clone().text());
    const snapshot=await f.database.prepare("SELECT expense_json,children_json,prior_version FROM legacy_expense_revision_snapshots WHERE expense_id=?").bind(id).first<any>();
    assert.equal(snapshot.prior_version,1);assert.equal(JSON.parse(snapshot.expense_json).title,"Legacy before edit");
    const history=JSON.parse(snapshot.children_json);assert.equal(history.items[0].name,"Old item");assert.deepEqual(history.items[0].payers,[{item_id:itemId,paid_by_user_id:1}]);
    assert.equal(history.items[0].consumers.length,2);assert.equal(history.splits.length,2);
    assert.deepEqual(await f.database.prepare("SELECT version,title,total_paise FROM expenses WHERE id=?").bind(id).first<any>(),{version:2,title:"Legacy after edit",total_paise:200});
    assert.equal((await f.database.prepare("SELECT COUNT(*) n FROM expense_splits WHERE expense_id=?").bind(id).first<any>()).n,2);
    assert.equal((await f.database.prepare("SELECT COUNT(*) n FROM expense_items WHERE expense_id=? AND name='New item'").bind(id).first<any>()).n,1);

    const state=await f.database.prepare("SELECT updated_at,version FROM expenses WHERE id=?").bind(id).first<any>();
    await f.database.prepare("CREATE TRIGGER fail_legacy_edit_split BEFORE INSERT ON expense_splits BEGIN SELECT RAISE(ABORT,'injected edit failure'); END").run();
    const failed=await send({...body,idempotencyKey:"worker-legacy-edit-failure-001",expectedUpdatedAt:state.updated_at,expectedVersion:2,title:"Must roll back",totalPaise:300,items:[{key:"bad",name:"Bad item",unitPricePaise:300,quantity:1,consumerUserIds:[1]}]});
    assert.equal(failed?.status,409);await f.database.prepare("DROP TRIGGER fail_legacy_edit_split").run();
    assert.deepEqual(await f.database.prepare("SELECT version,title,total_paise FROM expenses WHERE id=?").bind(id).first<any>(),{version:2,title:"Legacy after edit",total_paise:200});
    assert.equal(await count(f.database,"legacy_expense_revision_snapshots"),1);
    await assert.rejects(() => f.database.prepare("UPDATE legacy_expense_revision_snapshots SET expense_json='{}' WHERE expense_id=?").bind(id).run(),/immutable/);
    await assert.rejects(() => f.database.prepare("DELETE FROM legacy_expense_revision_snapshots WHERE expense_id=?").bind(id).run(),/immutable/);
    await assert.rejects(() => f.database.prepare("DELETE FROM expenses WHERE id=?").bind(id).run());
    assert.equal(await count(f.database,"legacy_expense_revision_snapshots"),1,"expense deletion cannot cascade away revision history");
    await assert.rejects(() => f.database.prepare("DELETE FROM groups WHERE id=3").run());
    assert.equal((await f.database.prepare("SELECT COUNT(*) n FROM groups WHERE id=3").first<any>()).n,1,"group deletion rolls back while historical snapshots reference its expense");
    assert.equal(await count(f.database,"legacy_expense_revision_snapshots"),1);

    const current=await f.database.prepare("SELECT updated_at,version FROM expenses WHERE id=?").bind(id).first<any>();
    const race=(key:string,title:string)=>send({...body,idempotencyKey:key,expectedUpdatedAt:current.updated_at,expectedVersion:2,title,totalPaise:220,items:[{key,name:title,unitPricePaise:220,quantity:1,consumerUserIds:[1,2]}]});
    const results=await Promise.all([race("worker-race-edit-a-001","Alpha"),race("worker-race-edit-b-001","Beta")]);
    assert.deepEqual(results.map(response=>response?.status).sort(),[200,409],JSON.stringify(await Promise.all(results.map(response=>response?.clone().text()))));
    assert.equal((await f.database.prepare("SELECT version FROM expenses WHERE id=?").bind(id).first<any>()).version,3);
    assert.equal(await count(f.database,"legacy_expense_revision_snapshots"),2);
    const revisions=await f.database.prepare("SELECT prior_version,expense_json FROM legacy_expense_revision_snapshots WHERE expense_id=? ORDER BY prior_version").bind(id).all<any>();
    assert.deepEqual(revisions.results.map((row:any)=>[row.prior_version,JSON.parse(row.expense_json).title]),[[1,"Legacy before edit"],[2,"Legacy after edit"]]);
  }finally{await closeFixture(f);}
});

test("canonical Worker archive is member-authorized, version-fenced, atomic, and idempotent",async()=>{
  const f=await fixture();
  try{
    await f.database.prepare("INSERT INTO group_financial_participants(id,group_id,user_id,display_name_snapshot) VALUES(1,1,2,'Member')").run();
    await f.database.prepare(`INSERT INTO group_financial_expenses(id,group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
      VALUES(1,1,1,1,'Canonical archive fixture','equal',99,99,'2026-11-29','canonical-archive-fixture')`).run();
    await f.database.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(1,1,1,99)").run();
    await f.database.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,3,datetime('now','+1 day'))").bind(await hashToken("outsider-session",secret)).run();
    const body={idempotencyKey:"canonical-archive-retry-001",expectedVersion:1,reason:"route test"};
    const request=(token=sessionToken)=>new Request("https://settleup.test/api/group-finance/expenses/1",{method:"DELETE",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify(body)});
    const denied=await handleGroupFinance(request("outsider-session"),{DB:f.database,SESSION_SECRET:secret});
    assert.equal(denied?.status,403,"outsider cannot cross group boundary");
    const reject=await f.database.prepare(`CREATE TRIGGER reject_canonical_archive BEFORE UPDATE OF archived_at ON group_financial_expenses
      BEGIN SELECT RAISE(ABORT,'injected archive failure'); END`).run();
    const failed=await handleGroupFinance(new Request("https://settleup.test/api/group-finance/expenses/1",{method:"DELETE",headers:{Authorization:`Bearer ${sessionToken}`,"Content-Type":"application/json"},body:JSON.stringify(body)}),{DB:f.database,SESSION_SECRET:secret});
    assert.equal(failed?.status,409);
    assert.equal((await f.database.prepare("SELECT archived_at,version FROM group_financial_expenses WHERE id=1").first<any>()).version,1);
    assert.equal(await count(f.database,"group_finance_write_operations"),0);
    await f.database.prepare("DROP TRIGGER reject_canonical_archive").run();
    const proxy=new Proxy(f.database,{get(target,property){const value=(target as any)[property];if(property==="batch")return async(statements:any[])=>{await value.call(target,statements);throw new Error("simulated response loss after commit");};return typeof value==="function"?value.bind(target):value;}});
    const committed=await handleGroupFinance(request(),{DB:proxy as D1Database,SESSION_SECRET:secret});
    assert.equal(committed?.status,200,await committed?.clone().text());
    assert.equal((await committed!.json() as any).replayed,true);
    const archived=await f.database.prepare("SELECT archived_at,version,archived_by_user_id FROM group_financial_expenses WHERE id=1").first<any>();
    assert.deepEqual([Boolean(archived.archived_at),archived.version,archived.archived_by_user_id],[true,2,2]);
    assert.equal(await count(f.database,"group_financial_expense_shares"),1,"archiving preserves canonical shares");
    assert.equal((await f.database.prepare("SELECT COUNT(*) n FROM activity_logs WHERE entity_type='finance_expense' AND entity_id=1 AND action='expense_archived'").first<any>()).n,1);
    const replay=await handleGroupFinance(request(),{DB:f.database,SESSION_SECRET:secret});
    assert.equal(replay?.status,200);
    assert.equal((await replay!.json() as any).replayed,true);
  }finally{await closeFixture(f);}
});

