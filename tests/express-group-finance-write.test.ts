import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";

const temporaryDir = fs.mkdtempSync(path.join(os.tmpdir(), "settleup-express-finance-"));
process.env.DB_PATH = path.join(temporaryDir, "isolated.sqlite");
process.env.NODE_ENV = "test";
process.env.SEED_DEMO_DATA = "false";
const { db, initializeDatabase } = await import("../server/db.ts");
const { hashToken } = await import("../server/security.ts");
initializeDatabase();
const token = "express-finance-member-session";
const adminToken = "express-finance-admin-session";
db.prepare("INSERT INTO users(id,full_name,email,password_hash) VALUES (1,'Admin','admin@express.test','hash'),(2,'Member','member@express.test','hash'),(3,'Outsider','out@express.test','hash')").run();
db.prepare("INSERT INTO groups(id,name,created_by) VALUES (1,'Express Fixture',1),(2,'Other',3)").run();
db.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES (1,1,'admin'),(1,2,'member'),(2,3,'admin')").run();
db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,2,datetime('now','+1 day'))").run(hashToken(token));
db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,1,datetime('now','+1 day'))").run(hashToken(adminToken));
db.prepare("INSERT INTO invitations(id,group_id,invited_by,token,expires_at) VALUES (1,1,1,'invite',datetime('now','+1 day'))").run();
db.prepare("INSERT INTO guest_sessions(id,token_hash,invitation_id,group_id,expires_at) VALUES (1,'guest-a',1,1,datetime('now','+1 day')),(2,'guest-b',1,1,datetime('now','+1 day'))").run();
db.prepare("INSERT INTO guest_members(id,group_id,source_session_id,display_name) VALUES (11,1,1,'Guest A'),(12,1,2,'Guest B')").run();
db.prepare("INSERT INTO group_finance_backfill_state(group_id,status,completed_at) VALUES (1,'ready',datetime('now'))").run();
db.prepare("INSERT INTO group_finance_write_control(group_id,phase,balances_ready) VALUES (1,'canonical',1)").run();
db.prepare("INSERT INTO groups(id,name,created_by) VALUES(3,'Legacy settlement fixture',1)").run();
db.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES(3,1,'admin'),(3,2,'member')").run();
db.prepare("INSERT INTO group_finance_write_control(group_id,phase) VALUES(3,'legacy')").run();
db.prepare("INSERT INTO groups(id,name,created_by) VALUES(4,'Canonical settlement guest fixture',1)").run();
db.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES(4,1,'admin'),(4,2,'member')").run();
db.prepare("INSERT INTO invitations(id,group_id,invited_by,token,expires_at) VALUES(2,4,1,'guest-fixture','2999-01-01')").run();
db.prepare("INSERT INTO guest_sessions(id,token_hash,invitation_id,group_id,expires_at) VALUES(3,'guest-c',2,4,'2999-01-01'),(4,'guest-d',2,4,'2999-01-01')").run();
db.prepare("INSERT INTO guest_members(id,group_id,source_session_id,display_name) VALUES(13,4,3,'Canonical guest C'),(14,4,4,'Canonical guest D')").run();
db.prepare("INSERT INTO group_finance_backfill_state(group_id,status,completed_at) VALUES(4,'ready',datetime('now'))").run();
db.prepare("INSERT INTO group_finance_write_control(group_id,phase,settlement_mode,balances_ready) VALUES(4,'canonical','canonical',1)").run();
const { groupFinanceRouter } = await import("../server/routes/groupFinance.ts");
const { expensesRouter } = await import("../server/routes/expenses.ts");
const { balancesRouter } = await import("../server/routes/balances.ts");
const { groupsRouter } = await import("../server/routes/groups.ts");
const { analyticsRouter } = await import("../server/routes/analytics.ts");
const app = express();
app.use(express.json());
app.use((req:any,_res:any,next:any)=>{req.cookies=Object.fromEntries(String(req.headers.cookie??"").split(";").map((part:string)=>part.trim()).filter(Boolean).map((part:string)=>{const at=part.indexOf("=");return [part.slice(0,at),decodeURIComponent(part.slice(at+1))];}));next();});
app.use("/api/group-finance", groupFinanceRouter);
app.use("/api/expenses", expensesRouter);
app.use("/api/balances", balancesRouter);
app.use("/api/groups", groupsRouter);
app.use("/api/analytics", analyticsRouter);
app.use((error: any, _req: any, res: any, _next: any) => res.status(error.status ?? 500).json({error:error.message,code:error.code}));
const server = app.listen(0, "127.0.0.1");
await new Promise<void>(resolve => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Could not start isolated Express test server.");
const url = `http://127.0.0.1:${address.port}/api/group-finance/expenses`;

async function post(body: unknown) {
  return fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

test("Express canonical expense writes retain typed guest participation and idempotency", async () => {
  const body = {
    groupId: 1, idempotencyKey: "express-itemized-request-01", payer: { kind: "guest", guestMemberId: 11 },
    title: "Guest split", expenseDate: "2026-11-29", splitMethod: "itemized", participants: [],
    taxPaise: 0, tipPaise: 0, discountPaise: 0,
    items: [{ key: "meal", name: "Meal", unitPricePaise: 101, quantity: 1, payer: { kind: "member", userId: 2 }, consumers: [{ kind: "guest", guestMemberId: 11 }, { kind: "member", userId: 1 }] }],
  };
  const first = await post(body);
  assert.equal(first.status, 201, await first.clone().text());
  const replay = await post(body);
  assert.equal(replay.status, 200);
  assert.equal((await replay.json() as any).replayed, true);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_expenses").get() as any).n, 1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_expense_items").get() as any).n, 1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_expense_shares").get() as any).n, 2);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_item_payers").get() as any).n, 1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_item_consumers").get() as any).n, 2);
});

test("Express canonical replacement preserves history and rolls back a failed revision link",async()=>{
  db.prepare("INSERT OR IGNORE INTO group_financial_participants(group_id,user_id,display_name_snapshot) VALUES(1,1,'Admin'),(1,2,'Member')").run();
  db.prepare("INSERT OR IGNORE INTO group_financial_participants(group_id,guest_member_id,display_name_snapshot) VALUES(1,11,'Guest A'),(1,12,'Guest B')").run();
  const payer=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=1 AND user_id=2").get() as {id:number};
  const guest=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=1 AND guest_member_id=11").get() as {id:number};
  const initialExpenseCount=(db.prepare("SELECT COUNT(*) n FROM group_financial_expenses").get() as any).n;
  const seeded=db.prepare(`INSERT INTO group_financial_expenses(group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
    VALUES(1,?,1,'Revision seed','equal',300,300,'2026-11-30','express-revision-seed')`).run(payer.id);
  const priorId=Number(seeded.lastInsertRowid);
  db.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(1,?,?,300)").run(priorId,guest.id);
  const itemId=Number(db.prepare(`INSERT INTO group_financial_expense_items(group_id,expense_id,client_key,name,unit_price_paise,quantity,total_paise,category)
    VALUES(1,?,'historic-line','Old line',300,1,300,'Food')`).run(priorId).lastInsertRowid);
  db.prepare("INSERT INTO group_financial_item_payers(group_id,item_id,payer_participant_id) VALUES(1,?,?)").run(itemId,payer.id);
  db.prepare("INSERT INTO group_financial_item_consumers(group_id,item_id,participant_id,allocated_paise,allocation_status) VALUES(1,?,?,300,'recorded')").run(itemId,guest.id);
  const endpoint=`${url}/${priorId}`;
  const replacement={expectedVersion:1,idempotencyKey:"express-revision-replace-001",payer:{kind:"guest",guestMemberId:12},title:"Replacement",description:"updated",notes:"",category:"Food",splitMethod:"exact",totalPaise:101,
    expenseDate:"2026-11-30",participants:[{participant:{kind:"guest",guestMemberId:11},exactPaise:41},{participant:{kind:"member",userId:2},exactPaise:60}],items:[]};
  const put=(body:any)=>fetch(endpoint,{method:"PUT",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify(body)});
  const first=await put(replacement);assert.equal(first.status,201,await first.clone().text());const result=await first.json() as any;
  const replacementId=Number(String(result.expenseId).replace("finance:",""));assert.ok(replacementId>0);
  assert.equal((db.prepare("SELECT archived_at IS NOT NULL archived,version FROM group_financial_expenses WHERE id=?").get(priorId) as any).archived,1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_expense_shares WHERE expense_id=?").get(priorId) as any).n,1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_item_payers WHERE item_id=?").get(itemId) as any).n,1);
  assert.deepEqual(db.prepare("SELECT prior_expense_id,replacement_expense_id FROM group_financial_expense_revisions WHERE prior_expense_id=?").get(priorId),{prior_expense_id:priorId,replacement_expense_id:replacementId});
  assert.equal((db.prepare("SELECT resulting_expense_id FROM group_finance_write_operations WHERE idempotency_key=?").get(replacement.idempotencyKey) as any).resulting_expense_id,replacementId);
  const retry=await put(replacement);assert.equal(retry.status,200);assert.equal((await retry.json() as any).replayed,true);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_expense_revisions").get() as any).n,1);
  db.exec("CREATE TRIGGER reject_revision_link BEFORE INSERT ON group_financial_expense_revisions BEGIN SELECT RAISE(ABORT,'injected revision link failure'); END");
  const failed=await put({...replacement,expectedVersion:1,idempotencyKey:"express-revision-rollback-001",title:"Must rollback"});
  assert.equal(failed.status,409);db.exec("DROP TRIGGER reject_revision_link");
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_expenses").get() as any).n,initialExpenseCount+2);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_expense_revisions").get() as any).n,1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_finance_write_operations WHERE idempotency_key='express-revision-rollback-001'").get() as any).n,0);
  assert.equal((db.prepare("SELECT archived_at FROM group_financial_expenses WHERE id=?").get(replacementId) as any).archived_at,null);
  const secondSeed=db.prepare(`INSERT INTO group_financial_expenses(group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
    VALUES(1,?,1,'Concurrent revision seed','equal',100,100,'2026-11-30','express-revision-concurrent-seed')`).run(payer.id);
  const secondId=Number(secondSeed.lastInsertRowid);const concurrentPut=(idempotencyKey:string,title:string)=>fetch(`${url}/${secondId}`,{method:"PUT",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},
    body:JSON.stringify({...replacement,expectedVersion:1,idempotencyKey,title})});
  const concurrent=await Promise.all([concurrentPut("express-edit-race-one-001","Race one"),concurrentPut("express-edit-race-two-001","Race two")]);
  assert.equal(concurrent.filter((response)=>response.status===201).length,1);
  assert.equal(concurrent.filter((response)=>response.status===409).length,1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_expense_revisions WHERE prior_expense_id=?").get(secondId) as any).n,1);
});

test("Express exact/percentage/equal methods accept guests; bad members and reused keys fail safely", async () => {
  const scenarios = [
    ["equal", [{ participant: { kind: "guest", guestMemberId: 11 } }, { participant: { kind: "member", userId: 1 } }], 100, {}],
    ["exact", [{ participant: { kind: "guest", guestMemberId: 11 }, exactPaise: 40 }, { participant: { kind: "member", userId: 1 }, exactPaise: 60 }], 100, {}],
    ["percentage", [{ participant: { kind: "guest", guestMemberId: 11 }, basisPoints: 2500 }, { participant: { kind: "member", userId: 1 }, basisPoints: 7500 }], 101, {}],
  ] as Array<[string, any[], number, Record<string, unknown>]>;
  for (const [method, participants, totalPaise, fields] of scenarios) {
    const result = await post({ groupId: 1, idempotencyKey: `express-${method}-key-001`, payer: { kind: "member", userId: 2 },
      title: `Split ${method}`, expenseDate: "2026-11-29", splitMethod: method, totalPaise, participants, items: [], ...fields });
    assert.equal(result.status, 201, `${method}: ${await result.clone().text()}`);
  }
  const bad = await post({ groupId: 1, idempotencyKey: "express-invalid-key-001", payer: { kind: "member", userId: 3 },
    title: "Invalid payer", expenseDate: "2026-11-29", splitMethod: "equal", totalPaise: 10,
    participants: [{ participant: { kind: "member", userId: 2 } }], items: [] });
  assert.equal(bad.status, 400);
  const changed = await post({ groupId: 1, idempotencyKey: "express-equal-key-001", payer: { kind: "member", userId: 2 },
    title: "Changed content", expenseDate: "2026-11-29", splitMethod: "equal", totalPaise: 100,
    participants: [{ participant: { kind: "member", userId: 1 } }], items: [] });
  assert.equal(changed.status, 409);
});

test("Express guest session cannot create an expense", async () => {
  const response = await fetch(url, { method: "POST", headers: { Authorization: "Bearer guest-a", "Content-Type": "application/json" }, body: JSON.stringify({ groupId: 1 }) });
  assert.equal(response.status, 401);
});

test("legacy Express expense and settlement mutations reject canonical mode atomically", async () => {
  const expense = await fetch(`${url.replace("/api/group-finance/expenses", "/api/expenses")}`, {
    method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},
    body:JSON.stringify({groupId:1,paidByUserId:2,title:"Must not bypass canonical",category:"Food",splitMethod:"equal",totalPaise:100,participants:[{userId:2}],items:[],expenseDate:"2026-11-29"}),
  });
  assert.equal(expense.status,409,await expense.clone().text());
  assert.equal((db.prepare("SELECT COUNT(*) n FROM expenses").get() as any).n,0);
  const settlement = await fetch(`${url.replace("/api/group-finance/expenses", "/api/balances/settlements")}`, {
    method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},
    body:JSON.stringify({groupId:1,payerUserId:2,receiverUserId:1,amountPaise:100,paymentMethod:"UPI",idempotencyKey:"legacy-reject-settlement-1"}),
  });
  assert.equal(settlement.status,409,await settlement.clone().text());
  assert.equal((db.prepare("SELECT COUNT(*) n FROM settlements").get() as any).n,0);
});

test("legacy Express routes reject dual-write settlement mode and preserve pending history",async()=>{
  db.prepare(`INSERT INTO settlements(group_id,payer_user_id,receiver_user_id,amount_paise,payment_method,status,notes,created_by)
    VALUES(3,2,1,25,'UPI','recorded','preserve pending legacy settlement',2)`).run();
  const original=db.prepare("SELECT * FROM settlements WHERE group_id=3").get();
  db.prepare("UPDATE group_finance_write_control SET settlement_mode='dual_write' WHERE group_id=3").run();
  const legacyUrl=url.replace("/api/group-finance/expenses","/api");
  const settlement=await fetch(`${legacyUrl}/balances/settlements`,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({groupId:3,payerUserId:2,receiverUserId:1,amountPaise:10,idempotencyKey:"express-dual-settlement-001"})});
  assert.equal(settlement.status,409,await settlement.clone().text());
  const confirm=await fetch(`${legacyUrl}/balances/settlements/1/confirm`,{method:"POST",headers:{Authorization:`Bearer ${adminToken}`}});
  assert.equal(confirm.status,409,await confirm.clone().text());
  const qr=await fetch(`${legacyUrl}/balances/upi-qr`,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({groupId:3,receiverUserId:1,amountPaise:25})});
  assert.equal(qr.status,409,await qr.clone().text());
  const expense=await fetch(`${legacyUrl}/expenses`,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({groupId:3,paidByUserId:2,title:"Blocked expense",category:"Food",splitMethod:"equal",totalPaise:10,participants:[{userId:2}],items:[],expenseDate:"2026-11-29"})});
  assert.equal(expense.status,409,await expense.clone().text());
  assert.deepEqual(db.prepare("SELECT * FROM settlements WHERE group_id=3").get(),original);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM expenses").get() as any).n,0);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_legacy_financial_operations").get() as any).n,0);
  db.prepare("UPDATE group_finance_write_control SET settlement_mode='legacy' WHERE group_id=3").run();
  db.prepare("DELETE FROM settlements WHERE group_id=3 AND notes='preserve pending legacy settlement'").run();
});

test("canonical Express expense archive uses an immediate transaction and preserves shares", async () => {
  db.prepare("INSERT OR IGNORE INTO group_financial_participants(group_id,user_id,display_name_snapshot) VALUES(1,2,'Member')").run();
  const participant = db.prepare("SELECT id FROM group_financial_participants WHERE group_id=1 AND user_id=2").get() as { id: number };
  const result = db.prepare(`INSERT INTO group_financial_expenses(group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
    VALUES(1,?,2,'Canonical archive fixture','equal',75,75,'2026-11-29','express-canonical-archive-fixture')`).run(participant.id);
  const expenseId = Number(result.lastInsertRowid);
  db.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(1,?,?,75)").run(expenseId,participant.id);
  const archiveUrl = `${url.replace("/api/group-finance/expenses", "/api/group-finance/expenses")}/${expenseId}`;
  const body = { idempotencyKey: "express-canonical-archive-001", expectedVersion: 1, reason: "test" };
  const send = () => fetch(archiveUrl, { method: "DELETE", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  db.exec(`CREATE TRIGGER reject_express_canonical_archive BEFORE UPDATE OF archived_at ON group_financial_expenses
    BEGIN SELECT RAISE(ABORT,'injected archive failure'); END`);
  const failed = await send();
  assert.equal(failed.status, 409);
  assert.equal((db.prepare("SELECT version,archived_at FROM group_financial_expenses WHERE id=?").get(expenseId) as any).version,1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_finance_write_operations WHERE idempotency_key=?").get(body.idempotencyKey) as any).n,0);
  db.exec("DROP TRIGGER reject_express_canonical_archive");
  const [first, retry] = await Promise.all([send(),send()]);
  assert.equal(first.status,200,await first.clone().text());
  assert.equal(retry.status,200,await retry.clone().text());
  assert.equal((db.prepare("SELECT version,archived_by_user_id FROM group_financial_expenses WHERE id=?").get(expenseId) as any).version,2);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_expense_shares WHERE expense_id=?").get(expenseId) as any).n,1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM activity_logs WHERE entity_type='finance_expense' AND entity_id=? AND action='expense_archived'").get(expenseId) as any).n,1);
});

test("legacy Express expense archive is member-authorized, atomic, idempotent, and preserves children", async () => {
  const inserted = db.prepare(`INSERT INTO expenses(group_id,paid_by_user_id,created_by_user_id,title,category,split_method,subtotal_paise,total_paise,expense_date)
    VALUES(3,2,2,'Archive fixture','Food','equal',100,100,'2026-11-29')`).run();
  const expenseId = Number(inserted.lastInsertRowid);
  db.prepare("INSERT INTO expense_splits(expense_id,user_id,owed_paise) VALUES(?,?,?)").run(expenseId, 2, 100);
  const source = db.prepare("SELECT updated_at FROM expenses WHERE id=?").get(expenseId) as { updated_at: string };
  const archiveUrl = `${url.replace("/api/group-finance/expenses", "/api/expenses")}/${expenseId}`;
  const body = { idempotencyKey: "express-archive-idem-001", expectedUpdatedAt: source.updated_at, expectedVersion: 1, reason: "test archive" };
  const archive = () => fetch(archiveUrl, { method: "DELETE", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const first = await archive();
  assert.equal(first.status, 200, await first.clone().text());
  const replay = await archive();
  assert.equal(replay.status, 200);
  assert.equal((await replay.json() as any).archived, true);
  assert.equal((db.prepare("SELECT archived_at,archived_by_user_id FROM expenses WHERE id=?").get(expenseId) as any).archived_by_user_id, 2);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM expense_splits WHERE expense_id=?").get(expenseId) as any).n, 1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM activity_logs WHERE entity_id=? AND action='expense_archived'").get(expenseId) as any).n, 1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_legacy_financial_operations WHERE idempotency_key=?").get(body.idempotencyKey) as any).n, 1);
});

test("Express settlement route uses an immediate idempotent transaction",async()=>{
  const endpoint=url.replace("/api/group-finance/expenses","/api/balances/settlements");
  const seeded=db.prepare(`INSERT INTO expenses(group_id,paid_by_user_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date)
    VALUES(3,1,1,'Legacy settlement debt','equal',100,100,'2026-12-01')`).run();
  const expenseId=Number(seeded.lastInsertRowid);
  db.prepare("INSERT INTO expense_splits(expense_id,user_id,owed_paise) VALUES(?,?,100)").run(expenseId,2);
  const body={groupId:3,payerUserId:2,receiverUserId:1,amountPaise:67,paymentMethod:"UPI",referenceCode:"express-ref",idempotencyKey:"express-settlement-001"};
  const post=()=>fetch(endpoint,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify(body)});
  const recipientCannotReport=await fetch(endpoint,{method:"POST",headers:{Authorization:`Bearer ${adminToken}`,"Content-Type":"application/json"},body:JSON.stringify({...body,idempotencyKey:"express-recipient-report-001"})});
  assert.equal(recipientCannotReport.status,403);
  const first=await post(); assert.equal(first.status,201,await first.clone().text());
  assert.equal((await first.clone().json() as any).status,'recorded');
  const replay=await post(); assert.equal(replay.status,200); assert.equal((await replay.json() as any).replayed,true);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM settlements").get() as any).n,1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM activity_logs WHERE entity_type='settlement'").get() as any).n,1);
  const conflict=await fetch(endpoint,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({...body,amountPaise:68})});
  assert.equal(conflict.status,409);
  const overpay=await fetch(endpoint,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({...body,amountPaise:34,idempotencyKey:"express-settlement-overpay-001"})});
  assert.equal(overpay.status,409);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM settlements").get() as any).n,1);
  const id=(db.prepare("SELECT id FROM settlements WHERE idempotency_key=?").get(body.idempotencyKey) as any).id;
  const confirm=await fetch(`${endpoint}/${id}/confirm`,{method:'POST',headers:{Authorization:`Bearer ${adminToken}`}});
  assert.equal(confirm.status,200,await confirm.clone().text());
  assert.equal((db.prepare("SELECT status FROM settlements WHERE id=?").get(id) as any).status,'confirmed');
  db.prepare('DELETE FROM group_legacy_financial_operations WHERE idempotency_key LIKE ?').run('express-settlement-%');
  db.prepare('DELETE FROM activity_logs WHERE entity_type=\'settlement\' AND entity_id=?').run(id);
  db.prepare('DELETE FROM notifications WHERE group_id=3 AND user_id=1').run();
  db.prepare('DELETE FROM settlements WHERE group_id=3').run();
  db.prepare('DELETE FROM expense_splits WHERE expense_id=?').run(expenseId);
  db.prepare('DELETE FROM expenses WHERE id=?').run(expenseId);
});

test("canonical Express settlements preserve UPI intent, partial limits, report and recipient confirmation",async()=>{
  db.prepare("UPDATE group_finance_write_control SET settlement_mode='canonical' WHERE group_id=1").run();
  db.prepare("UPDATE users SET upi_id='admin@upi' WHERE id=1").run();
  db.prepare(`INSERT INTO group_financial_participants(group_id,user_id,display_name_snapshot) VALUES(1,1,'Admin'),(1,2,'Member')
    ON CONFLICT(group_id,user_id) WHERE user_id IS NOT NULL DO NOTHING`).run();
  const admin=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=1 AND user_id=1").get() as {id:number};
  const member=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=1 AND user_id=2").get() as {id:number};
  const expense=db.prepare(`INSERT INTO group_financial_expenses(group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
    VALUES(?,?,1,'Settlement debt seed','equal',1000000,1000000,'2026-11-29','express-settlement-debt-seed')`).run(1,admin.id);
  db.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(1,?,?,1000000)").run(Number(expense.lastInsertRowid),member.id);
  const endpoint=url.replace("/api/group-finance/expenses","/api/group-finance/groups/1/settlements");
  const body={payer:{kind:"member",userId:2},receiver:{kind:"member",userId:1},amountPaise:6000,paymentMethod:"UPI",idempotencyKey:"express-canonical-settlement-001"};
  const create=()=>fetch(endpoint,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify(body)});
  const first=await create();assert.equal(first.status,201,await first.clone().text());const saved=await first.json() as any;
  assert.equal(saved.status,"pending");assert.equal(saved.amountPaise,6000);assert.equal(new URL(saved.upiUri).searchParams.get("pa"),"admin@upi");
  assert.equal((db.prepare("SELECT status,payment_channel,recipient_upi_id_snapshot,recipient_name_snapshot FROM group_financial_settlements WHERE id=?").get(saved.settlementId) as any).recipient_upi_id_snapshot,"admin@upi");
  const retry=await create();assert.equal(retry.status,200);assert.equal((await retry.json() as any).replayed,true);
  const tooMuch=await fetch(endpoint,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({...body,amountPaise:994001,idempotencyKey:"express-canonical-overpay-001"})});
  assert.equal(tooMuch.status,409);assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_settlements").get() as any).n,1);
  const reportEndpoint=`${url.replace("/api/group-finance/expenses","/api/group-finance/settlements")}/${saved.settlementId}/report`;
  const reportBody={idempotencyKey:"express-payment-report-001",paymentReference:"UTR-EXPRESS-1"};
  const report=()=>fetch(reportEndpoint,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify(reportBody)});
  const reported=await report();assert.equal(reported.status,200);assert.equal((await reported.json() as any).status,"recorded");
  const reportConflict=await fetch(reportEndpoint,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({idempotencyKey:"express-payment-report-001",paymentReference:"different-reference"})});
  assert.equal(reportConflict.status,409);
  const confirmEndpoint=`${url.replace("/api/group-finance/expenses","/api/group-finance/settlements")}/${saved.settlementId}/confirm`;
  const confirmBody={idempotencyKey:"express-recipient-confirm-001",evidenceReference:"recipient-checked"};
  const confirm=()=>fetch(confirmEndpoint,{method:"POST",headers:{Authorization:`Bearer ${adminToken}`,"Content-Type":"application/json"},body:JSON.stringify(confirmBody)});
  const confirmations=await Promise.all([confirm(),confirm()]);assert.ok(confirmations.every(response=>response.status===200));
  const confirmationConflict=await fetch(confirmEndpoint,{method:"POST",headers:{Authorization:`Bearer ${adminToken}`,"Content-Type":"application/json"},body:JSON.stringify({idempotencyKey:"express-recipient-confirm-001",evidenceReference:"different-evidence"})});
  assert.equal(confirmationConflict.status,409);
  const final=db.prepare("SELECT status,confirmed_by_user_id,confirmed_at,confirmation_method,confirmation_evidence_reference FROM group_financial_settlements WHERE id=?").get(saved.settlementId) as any;
  assert.equal(final.status,"confirmed");assert.equal(final.confirmed_by_user_id,1);assert.ok(final.confirmed_at);assert.equal(final.confirmation_method,"recipient");assert.equal(final.confirmation_evidence_reference,"recipient-checked");
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_settlement_events WHERE settlement_id=? AND event_type='recipient_confirmed'").get(saved.settlementId) as any).n,1);
});

test("canonical Express settlement batch rollback leaves no journal, settlement or event",async()=>{
  db.prepare("UPDATE group_finance_write_control SET settlement_mode='canonical' WHERE group_id=1").run();
  db.prepare("INSERT OR IGNORE INTO group_financial_participants(group_id,user_id,display_name_snapshot) VALUES(1,1,'Admin'),(1,2,'Member')").run();
  const admin=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=1 AND user_id=1").get() as {id:number};
  const member=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=1 AND user_id=2").get() as {id:number};
  const inserted=db.prepare(`INSERT INTO group_financial_expenses(group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
    VALUES(?,?,1,'Rollback seed','equal',100,100,'2026-11-29','express-settlement-rollback-seed')`).run(1,admin.id);
  db.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(1,?,?,100)").run(Number(inserted.lastInsertRowid),member.id);
  db.exec(`CREATE TRIGGER reject_canonical_settlement_event BEFORE INSERT ON group_financial_settlement_events
    WHEN NEW.event_type='created' BEGIN SELECT RAISE(ABORT,'injected canonical settlement audit failure'); END`);
  const endpoint=url.replace("/api/group-finance/expenses","/api/group-finance/groups/1/settlements");
  const response=await fetch(endpoint,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({payer:{kind:"member",userId:2},receiver:{kind:"member",userId:1},amountPaise:50,idempotencyKey:"express-settlement-rollback-001"})});
  assert.equal(response.status,409);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_settlements").get() as any).n,1,"no row from failed settlement");
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_finance_write_operations WHERE idempotency_key='express-settlement-rollback-001'").get() as any).n,0,"claim rolled back");
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_settlement_events WHERE event_key LIKE '%express-settlement-rollback-001'").get() as any).n,0,"event rolled back");
  db.exec("DROP TRIGGER reject_canonical_settlement_event");
});

test("canonical Express guest settlement permissions match the approved guest rules",async()=>{
  db.prepare("UPDATE users SET upi_id='member@upi' WHERE id=2").run();
  db.prepare("INSERT OR IGNORE INTO group_financial_participants(group_id,user_id,display_name_snapshot) VALUES(4,2,'Member')").run();
  db.prepare("INSERT OR IGNORE INTO group_financial_participants(group_id,guest_member_id,display_name_snapshot) VALUES(4,13,'Canonical guest C'),(4,14,'Canonical guest D')").run();
  const guest=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=4 AND guest_member_id=13").get() as {id:number};
  const guestB=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=4 AND guest_member_id=14").get() as {id:number};
  const member=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=4 AND user_id=2").get() as {id:number};
  const expense=db.prepare(`INSERT INTO group_financial_expenses(group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
    VALUES(?, ?,1,'Guest debt seed','equal',10000,10000,'2026-11-29','express-guest-settlement-seed')`).run(4,member.id);
  db.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(4,?,?,10000)").run(Number(expense.lastInsertRowid),guest.id);
  const endpoint=url.replace("/api/group-finance/expenses","/api/group-finance/groups/4/settlements");
  const create=await fetch(endpoint,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({payer:{kind:"guest",guestMemberId:13},receiver:{kind:"member",userId:2},amountPaise:5000,idempotencyKey:"express-guest-payer-001"})});
  assert.equal(create.status,201,await create.clone().text());const saved=await create.json() as any;
  assert.equal(saved.upiUri,"upi://pay?pa=member%40upi&pn=Member&am=50.00&cu=INR&tr="+encodeURIComponent(saved.paymentReference)+"&tn=SettleUp+"+encodeURIComponent(saved.paymentReference));
  const confirm=await fetch(`${url.replace("/api/group-finance/expenses","/api/group-finance/settlements")}/${saved.settlementId}/confirm`,{
    method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({idempotencyKey:"express-guest-recipient-confirm-001"}),
  });
  assert.equal(confirm.status,200,await confirm.clone().text());
  assert.equal((db.prepare("SELECT status,confirmed_by_user_id FROM group_financial_settlements WHERE id=?").get(saved.settlementId) as any).confirmed_by_user_id,2);
  db.prepare(`INSERT INTO group_financial_expenses(group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
    VALUES(?, ?,1,'Guest pair seed','equal',6000,6000,'2026-11-29','express-guest-pair-seed')`).run(4,guest.id);
  const pairExpense=db.prepare("SELECT last_insert_rowid() id").get() as {id:number};
  db.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(4,?,?,6000)").run(pairExpense.id,guestB.id);
  const guestPair=await fetch(endpoint,{method:"POST",headers:{Authorization:`Bearer ${adminToken}`,"Content-Type":"application/json"},body:JSON.stringify({payer:{kind:"guest",guestMemberId:14},receiver:{kind:"guest",guestMemberId:13},amountPaise:500,idempotencyKey:"express-two-guest-settlement"})});
  assert.equal(guestPair.status,201,await guestPair.clone().text());const pair=await guestPair.json() as any;assert.equal(pair.upiUri,null);
  const adminConfirm=await fetch(`${url.replace("/api/group-finance/expenses","/api/group-finance/settlements")}/${pair.settlementId}/confirm`,{
    method:"POST",headers:{Authorization:`Bearer ${adminToken}`,"Content-Type":"application/json"},body:JSON.stringify({idempotencyKey:"express-admin-guest-evidence",evidenceReference:"evidence-reviewed"}),
  });assert.equal(adminConfirm.status,200,await adminConfirm.clone().text());
  assert.deepEqual(db.prepare("SELECT event_type,actor_user_id,evidence_reference FROM group_financial_settlement_events WHERE settlement_id=? AND event_type='admin_evidence_verified'").get(pair.settlementId),
    {event_type:'admin_evidence_verified',actor_user_id:1,evidence_reference:'evidence-reviewed'});
});

test("canonical Express guest conversion preserves history, retries safely and serializes with expense writes",async()=>{
  const historicalGuest=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=4 AND guest_member_id=13").get() as {id:number};
  db.prepare(`INSERT INTO group_financial_expenses(group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
    VALUES(4,?,1,'Guest conversion history','equal',321,321,'2026-11-29','express-conversion-history-001')`).run(historicalGuest.id);
  const historicalExpense=db.prepare("SELECT id FROM group_financial_expenses WHERE idempotency_key='express-conversion-history-001'").get() as {id:number};
  db.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(4,?,?,321)").run(historicalExpense.id,historicalGuest.id);
  const claimA="express-conversion-claim-guest-c";
  db.prepare("INSERT INTO guest_finance_claims(guest_member_id,token_hash,expires_at) VALUES(13,?,datetime('now','+1 day'))").run(hashToken(claimA));
  const endpoint=url.replace("/api/group-finance/expenses","/api/groups/guest-session/convert");
  const convert=(claim:string,auth=token)=>fetch(endpoint,{method:"POST",headers:{Authorization:`Bearer ${auth}`,Cookie:`settleup_guest_finance_claim=${claim}`}});
  db.exec("CREATE TRIGGER reject_express_guest_conversion BEFORE UPDATE OF linked_user_id ON guest_members WHEN NEW.id=13 BEGIN SELECT RAISE(ABORT,'injected conversion failure'); END");
  const failed=await convert(claimA);assert.equal(failed.status,500);
  assert.equal((db.prepare("SELECT linked_user_id FROM guest_members WHERE id=13").get() as any).linked_user_id,null);
  assert.equal((db.prepare("SELECT consumed_at,reserved_user_id FROM guest_finance_claims WHERE guest_member_id=13").get() as any).consumed_at,null);
  assert.equal((db.prepare("SELECT canonical_participant_id FROM group_financial_participants WHERE guest_member_id=13").get() as any).canonical_participant_id,null);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_finance_write_operations WHERE group_id=4 AND operation_type='guest_conversion'").get() as any).n,0);
  db.exec("DROP TRIGGER reject_express_guest_conversion");
  const [first,retry]=await Promise.all([convert(claimA),convert(claimA)]);
  assert.equal(first.status,200,await first.clone().text());assert.equal(retry.status,200,await retry.clone().text());
  assert.equal((db.prepare("SELECT linked_user_id FROM guest_members WHERE id=13").get() as any).linked_user_id,2);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_members WHERE group_id=4 AND user_id=2").get() as any).n,1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_financial_participants WHERE group_id=4 AND user_id=2").get() as any).n,1);
  assert.equal((db.prepare("SELECT canonical_participant_id FROM group_financial_participants WHERE group_id=4 AND guest_member_id=13").get() as any).canonical_participant_id,
    (db.prepare("SELECT id FROM group_financial_participants WHERE group_id=4 AND user_id=2").get() as any).id);
  assert.deepEqual(db.prepare("SELECT paid_by_participant_id FROM group_financial_expenses WHERE id=?").get(historicalExpense.id),{paid_by_participant_id:historicalGuest.id});
  assert.deepEqual(db.prepare("SELECT participant_id,owed_paise FROM group_financial_expense_shares WHERE expense_id=?").get(historicalExpense.id),{participant_id:historicalGuest.id,owed_paise:321});
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_finance_write_operations WHERE group_id=4 AND actor_user_id=2 AND operation_type='guest_conversion'").get() as any).n,1);
  assert.equal((await (await convert(claimA)).json() as any).replayed,true);
  assert.equal((await convert(claimA,adminToken)).status,409,"another account cannot acquire the converted guest identity");

  const claimB="express-conversion-claim-guest-d";
  db.prepare("INSERT INTO guest_finance_claims(guest_member_id,token_hash,expires_at) VALUES(14,?,datetime('now','+1 day'))").run(hashToken(claimB));
  const write=fetch(url,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({
    groupId:4,idempotencyKey:"express-conversion-race-expense-001",payer:{kind:"guest",guestMemberId:14},title:"Concurrent converted guest expense",expenseDate:"2026-11-29",splitMethod:"equal",totalPaise:77,
    participants:[{participant:{kind:"guest",guestMemberId:14}}],items:[],
  })});
  const [converted,created]=await Promise.all([convert(claimB),write]);
  assert.equal(converted.status,200,await converted.clone().text());assert.equal(created.status,201,await created.clone().text());
  const share=db.prepare(`SELECT e.total_paise,s.owed_paise,COALESCE(p.canonical_participant_id,p.id) root_id
    FROM group_financial_expenses e JOIN group_financial_expense_shares s ON s.expense_id=e.id
    JOIN group_financial_participants p ON p.id=s.participant_id WHERE e.idempotency_key='express-conversion-race-expense-001'`).get() as any;
  assert.deepEqual(share,{total_paise:77,owed_paise:77,root_id:(db.prepare("SELECT id FROM group_financial_participants WHERE group_id=4 AND user_id=2").get() as any).id});
});

test("canonical Express overview, group summary and expense history use one guest-aware integer rollup",async()=>{
  db.prepare("INSERT INTO groups(id,name,created_by) VALUES(5,'Canonical reader fixture',1)").run();
  db.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES(5,1,'admin'),(5,2,'member')").run();
  db.prepare("INSERT INTO invitations(id,group_id,invited_by,token,expires_at) VALUES(3,5,1,'reader-fixture','2999-01-01')").run();
  db.prepare("INSERT INTO guest_sessions(id,token_hash,invitation_id,group_id,expires_at) VALUES(5,?,3,5,'2999-01-01')").run(hashToken("reader-raw-token"));
  db.prepare("INSERT INTO guest_members(id,group_id,source_session_id,display_name) VALUES(15,5,5,'Reader guest')").run();
  db.prepare("UPDATE guest_sessions SET guest_member_id=15 WHERE id=5").run();
  db.prepare("INSERT INTO group_finance_write_control(group_id,phase,settlement_mode,balances_ready) VALUES(5,'canonical','canonical',1)").run();
  db.prepare("INSERT INTO group_finance_backfill_state(group_id,status,completed_at) VALUES(5,'ready',datetime('now'))").run();
  db.prepare("INSERT INTO group_financial_participants(group_id,user_id,display_name_snapshot) VALUES(5,1,'Admin'),(5,2,'Member')").run();
  db.prepare("INSERT INTO group_financial_participants(group_id,guest_member_id,display_name_snapshot) VALUES(5,15,'Reader guest')").run();
  const guest=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=5 AND guest_member_id=15").get() as {id:number};
  const member=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=5 AND user_id=2").get() as {id:number};
  db.prepare(`INSERT INTO group_financial_expenses(group_id,paid_by_participant_id,created_by_user_id,title,category,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
    VALUES(?, ?,1,'Current guest expense','Food','equal',100,100,'2026-11-29','express-reader-current')`).run(5,guest.id);
  const active=db.prepare("SELECT last_insert_rowid() id").get() as {id:number};
  db.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(5,?,?,100)").run(active.id,member.id);
  db.prepare(`INSERT INTO group_financial_expenses(group_id,paid_by_participant_id,created_by_user_id,title,category,split_method,subtotal_paise,total_paise,expense_date,idempotency_key,archived_at)
    VALUES(?, ?,1,'Archived guest revision','Food','equal',200,200,'2026-11-28','express-reader-archived','2026-11-29 00:00:00')`).run(5,member.id);
  const archived=db.prepare("SELECT last_insert_rowid() id").get() as {id:number};
  db.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(5,?,?,200)").run(archived.id,guest.id);
  db.prepare(`INSERT INTO settlements(id,group_id,payer_user_id,receiver_user_id,amount_paise,payment_method,reference_code,upi_uri,status,notes,created_by,confirmed_at)
    VALUES(91,5,1,2,25,'UPI','legacy-ref','upi://pay?pa=old@upi','confirmed','legacy note',1,'2025-10-01 12:00:00')`).run();
  const admin=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=5 AND user_id=1").get() as {id:number};
  db.prepare(`INSERT INTO group_financial_settlements(id,group_id,payer_participant_id,receiver_participant_id,amount_paise,payment_method,payment_channel,reference_code,status,created_by_user_id,source_legacy_settlement_id,idempotency_key)
    VALUES(91,5,?,?,25,'UPI','outside_manual','legacy-ref','confirmed',1,91,'backfill:legacy-91')`).run(admin.id,member.id);
  db.prepare(`INSERT INTO group_financial_settlement_legacy_details(settlement_id,group_id,source_legacy_settlement_id,source_legacy_upi_uri)
    VALUES(91,5,91,'upi://pay?pa=old@upi')`).run();
  const prefix=url.replace("/api/group-finance/expenses", "/api/group-finance");
  const get=(path:string)=>fetch(`${prefix}${path}`,{headers:{Authorization:`Bearer ${token}`}});
  const response=await get("/groups/5/summary");assert.equal(response.status,200,await response.clone().text());const summary=await response.json() as any;
  assert.equal(summary.totalExpenditurePaise,100);assert.equal(summary.expenses.length,1);
  assert.equal(summary.members.find((row:any)=>row.userId===2).netPaise,-125);assert.equal(summary.members.find((row:any)=>row.guestMemberId===15).netPaise,100);
  assert.equal(summary.members.find((row:any)=>row.guestMemberId===15).userId,null);
  const legacySettlement=summary.settlements.find((row:any)=>row.source_legacy_settlement_id===91);
  assert.equal(legacySettlement.confirmationProvenance,"legacy_unknown");assert.equal(legacySettlement.confirmed_by_user_id,null);
  assert.equal(legacySettlement.legacyDetails.source_legacy_status,"confirmed");assert.equal(legacySettlement.events.length,0,"no historical confirmation event is fabricated");
  const history=await get("/expenses?groupId=5");assert.equal(history.status,200);assert.equal((await history.json() as any).expenses.length,2);
  const one=await get(`/expenses/${archived.id}`);assert.equal(one.status,200);assert.equal((await one.json() as any).expense.archived_at,"2026-11-29 00:00:00");
  assert.equal((await get("/groups/3/summary")).status,409);assert.equal((await get("/groups/2/summary")).status,403);
  const overview=await get("/overview");assert.equal(overview.status,200);assert.ok(((await overview.json() as any).groupSummaries).some((row:any)=>row.groupId===5));
  const analytics=await fetch(`${url.replace("/api/group-finance/expenses","/api/analytics/summary?groupId=5&days=180")}`,{headers:{Authorization:`Bearer ${token}`}});
  assert.equal(analytics.status,200,await analytics.clone().text());const stats=await analytics.json() as any;
  assert.equal(stats.byGroup.find((row:any)=>row.group_id===5).total_paise,100,"analytics reads active canonical expense once");
  assert.equal(stats.byCategory.find((row:any)=>row.category==='Food').total_paise,100);
  assert.equal(stats.settlementStats.settled_paise,25,"legacy-source settlement is represented once through canonical settlement history");
  assert.equal(stats.memberContributions.find((row:any)=>row.guest_member_id===15).paid_paise,100,"guest payer credit is retained in analytics");
  const exportResponse=await fetch(`${url.replace("/api/group-finance/expenses","/api/analytics/export.csv?groupId=5")}`,{headers:{Authorization:`Bearer ${token}`}});
  assert.equal(exportResponse.status,200);const csv=await exportResponse.text();
  assert.match(csv,/C-\d+/);assert.match(csv,/Current guest expense/);assert.match(csv,/Archived guest revision/);
  const guestView=await fetch(`${url.replace("/api/group-finance/expenses","/api/groups/guest-session/view")}`,{headers:{Cookie:"settleup_guest_sid=reader-raw-token"}});
  assert.equal(guestView.status,200,await guestView.clone().text());const guestData=await guestView.json() as any;
  assert.equal(guestData.members.find((row:any)=>row.guest_member_id===15).id,null,"guest read view does not fabricate negative user IDs");
  assert.equal(guestData.balances.members.find((row:any)=>row.guestMemberId===15).netPaise,100);
});

test("Express balance impact preview is read-only, guest-aware, version-checked and uses exact split paise",async()=>{
  db.prepare("UPDATE group_finance_write_control SET settlement_mode='canonical' WHERE group_id=1").run();
  db.prepare("INSERT OR IGNORE INTO group_financial_participants(group_id,user_id,display_name_snapshot) VALUES(1,1,'Admin'),(1,2,'Member')").run();
  db.prepare("INSERT OR IGNORE INTO group_financial_participants(group_id,guest_member_id,display_name_snapshot) VALUES(1,11,'Guest A'),(1,12,'Guest B')").run();
  const payer=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=1 AND user_id=2").get() as {id:number};
  const guest=db.prepare("SELECT id FROM group_financial_participants WHERE group_id=1 AND guest_member_id=11").get() as {id:number};
  const created=db.prepare(`INSERT INTO group_financial_expenses(group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
    VALUES(1,?,1,'Preview seed','equal',1000,1000,'2026-11-30','express-impact-preview-seed')`).run(payer.id);
  const expenseId=Number(created.lastInsertRowid);
  db.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(1,?,?,1000)").run(expenseId,guest.id);
  const snapshot=()=>Object.fromEntries(["group_financial_expenses","group_financial_expense_shares","group_financial_participants","group_financial_expense_items","group_finance_write_operations","activity_logs","group_financial_settlements","group_financial_settlement_events"].map(table=>[table,(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as any).n]));
  const before=snapshot();
  const send=(body:any,auth=token)=>fetch(`${url}/${expenseId}/impact-preview`,{method:"POST",headers:{Authorization:`Bearer ${auth}`,"Content-Type":"application/json"},body:JSON.stringify(body)});
  const proposals=[
    {splitMethod:"equal",totalPaise:101,participants:[{participant:{kind:"guest",guestMemberId:11}},{participant:{kind:"member",userId:2}}],items:[]},
    {splitMethod:"exact",totalPaise:101,participants:[{participant:{kind:"guest",guestMemberId:11},exactPaise:61},{participant:{kind:"member",userId:2},exactPaise:40}],items:[]},
    {splitMethod:"percentage",totalPaise:101,participants:[{participant:{kind:"guest",guestMemberId:11},basisPoints:5000},{participant:{kind:"member",userId:2},basisPoints:5000}],items:[]},
    {splitMethod:"itemized",taxPaise:1,tipPaise:0,discountPaise:0,participants:[],items:[{key:"preview-meal",name:"Meal",unitPricePaise:100,quantity:1,payer:{kind:"guest",guestMemberId:12},consumers:[{kind:"guest",guestMemberId:11},{kind:"member",userId:2}]}]},
  ];
  for(const proposal of proposals){
    const response=await send({mode:"replace",expectedVersion:1,title:"Preview only",expenseDate:"2026-11-30",payer:{kind:"member",userId:1},...proposal});
    assert.equal(response.status,200,await response.clone().text());const result=await response.json() as any;
    assert.equal(result.preview.totalExpenditureAfterPaise,result.preview.totalExpenditureBeforePaise-1000+(proposal.splitMethod==="itemized"?101:(proposal.totalPaise??0)));
    assert.equal(result.preview.participantImpacts.reduce((sum:number,row:any)=>sum+row.deltaPaise,0),0);
    assert.equal(result.preview.settlementsChanged,false);assert.equal(result.preview.settlementRecordsChanged,0);
  }
  const archive=await send({mode:"archive",expectedVersion:1});assert.equal(archive.status,200,await archive.clone().text());
  const archived=await archive.json() as any;assert.equal(archived.preview.totalExpenditureAfterPaise,archived.preview.totalExpenditureBeforePaise-1000);
  assert.equal((await send({mode:"archive",expectedVersion:2})).status,409);
  const outsiderToken="express-impact-outsider";db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,3,datetime('now','+1 day'))").run(hashToken(outsiderToken));
  assert.equal((await send({mode:"archive",expectedVersion:1},outsiderToken)).status,403);
  assert.deepEqual(snapshot(),before,"preview creates no database rows or financial mutations");
});

test("legacy Express expense edits preserve prior item, payer, consumer and split history with versioned retries",async()=>{
  const inserted=db.prepare(`INSERT INTO expenses(group_id,paid_by_user_id,created_by_user_id,title,category,split_method,subtotal_paise,total_paise,expense_date)
    VALUES(3,1,1,'Legacy revision before','Food','itemized',100,100,'2026-11-30')`).run();
  const expenseId=Number(inserted.lastInsertRowid);
  const oldItem=Number(db.prepare(`INSERT INTO expense_items(expense_id,client_key,name,unit_price_paise,quantity,total_paise,category)
    VALUES(?, 'old-tea','Old tea',100,1,100,'Food')`).run(expenseId).lastInsertRowid);
  db.prepare('INSERT INTO expense_item_payers(item_id,paid_by_user_id) VALUES(?,1)').run(oldItem);
  db.prepare('INSERT INTO item_consumers(item_id,user_id,share_weight) VALUES(?,?,1),(?,?,2)').run(oldItem,1,oldItem,2);
  db.prepare('INSERT INTO expense_splits(expense_id,user_id,owed_paise) VALUES(?,?,50),(?,?,50)').run(expenseId,1,expenseId,2);
  const original=db.prepare('SELECT * FROM expenses WHERE id=?').get(expenseId) as any;
  const beforeBalance=await (await fetch(`${url.replace('/api/group-finance/expenses','/api/balances/overview')}`,{headers:{Authorization:`Bearer ${token}`}})).json() as any;
  const beforeTotal=beforeBalance.groupSummaries.find((row:any)=>row.groupId===3).totalExpenditurePaise;
  const endpoint=`${url.replace('/api/group-finance/expenses','/api/expenses')}/${expenseId}`;
  const payload={groupId:3,idempotencyKey:'express-legacy-edit-version-01',expectedUpdatedAt:original.updated_at,expectedVersion:1,paidByUserId:2,title:'Legacy revision after',category:'Food',splitMethod:'itemized',expenseDate:'2026-11-30',totalPaise:200,taxPaise:0,tipPaise:0,discountPaise:0,
    participants:[{userId:1},{userId:2}],items:[{key:'new-meal',name:'New meal',unitPricePaise:200,quantity:1,paidByUserId:2,consumerUserIds:[1,2]}]};
  const send=(body:any)=>fetch(endpoint,{method:'PUT',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const saved=await send(payload);assert.equal(saved.status,200,await saved.clone().text());assert.equal((await saved.json() as any).version,2);
  const revision=db.prepare('SELECT * FROM legacy_expense_revision_snapshots WHERE expense_id=?').get(expenseId) as any;
  assert.equal(revision.prior_version,1);assert.equal(revision.actor_user_id,2);
  const oldSnapshot=JSON.parse(revision.expense_json),oldChildren=JSON.parse(revision.children_json);
  assert.equal(oldSnapshot.title,'Legacy revision before');assert.equal(oldSnapshot.version,1);
  assert.deepEqual(oldChildren.items[0].payers,[{item_id:oldItem,paid_by_user_id:1}]);
  assert.equal(oldChildren.items[0].consumers.length,2);assert.equal(oldChildren.splits.length,2);
  assert.equal((db.prepare('SELECT version,title,total_paise FROM expenses WHERE id=?').get(expenseId) as any).version,2);
  assert.deepEqual(db.prepare('SELECT name,paid_by_user_id FROM expense_items i JOIN expense_item_payers p ON p.item_id=i.id WHERE i.expense_id=?').get(expenseId),{name:'New meal',paid_by_user_id:2});
  assert.equal((db.prepare('SELECT COUNT(*) n FROM item_consumers c JOIN expense_items i ON i.id=c.item_id WHERE i.expense_id=?').get(expenseId) as any).n,2);
  assert.equal((db.prepare('SELECT SUM(owed_paise) total FROM expense_splits WHERE expense_id=?').get(expenseId) as any).total,200);
  const replay=await send(payload);assert.equal(replay.status,200);assert.equal((await replay.json() as any).replayed,true);
  const conflict=await send({...payload,title:'Different request'});assert.equal(conflict.status,409);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM legacy_expense_revision_snapshots WHERE expense_id=?').get(expenseId) as any).n,1);
  assert.throws(()=>db.prepare("UPDATE legacy_expense_revision_snapshots SET expense_json='{}' WHERE expense_id=?").run(expenseId),/immutable/);
  assert.throws(()=>db.prepare('DELETE FROM legacy_expense_revision_snapshots WHERE expense_id=?').run(expenseId),/immutable/);
  assert.throws(()=>db.prepare('DELETE FROM expenses WHERE id=?').run(expenseId),/FOREIGN KEY constraint failed/);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM legacy_expense_revision_snapshots WHERE expense_id=?').get(expenseId) as any).n,1);
  const afterBalance=await (await fetch(`${url.replace('/api/group-finance/expenses','/api/balances/overview')}`,{headers:{Authorization:`Bearer ${token}`}})).json() as any;
  assert.equal(afterBalance.groupSummaries.find((row:any)=>row.groupId===3).totalExpenditurePaise,beforeTotal+100);
  const analytics=await fetch(`${url.replace('/api/group-finance/expenses','/api/analytics/summary?groupId=3&days=365')}`,{headers:{Authorization:`Bearer ${token}`}});
  assert.equal(analytics.status,200);assert.ok((await analytics.json() as any).byGroup.find((row:any)=>row.group_id===3).total_paise>=200);
  const concurrentA={...payload,idempotencyKey:'express-legacy-edit-concurrent-A',expectedVersion:2,expectedUpdatedAt:(db.prepare('SELECT updated_at FROM expenses WHERE id=?').get(expenseId) as any).updated_at,title:'Concurrent A',totalPaise:210,items:[{key:'a',name:'A',unitPricePaise:210,quantity:1,consumerUserIds:[1,2]}]};
  const concurrentB={...concurrentA,idempotencyKey:'express-legacy-edit-concurrent-B',title:'Concurrent B',totalPaise:220,items:[{key:'b',name:'B',unitPricePaise:220,quantity:1,consumerUserIds:[1,2]}]};
  const results=await Promise.all([send(concurrentA),send(concurrentB)]);assert.deepEqual(results.map(row=>row.status).sort(),[200,409]);
  const activeVersion=(db.prepare('SELECT version FROM expenses WHERE id=?').get(expenseId) as any).version;assert.equal(activeVersion,3);
  const snapshotCount=(db.prepare('SELECT COUNT(*) n FROM legacy_expense_revision_snapshots WHERE expense_id=?').get(expenseId) as any).n;
  db.exec(`CREATE TRIGGER reject_legacy_revision_split BEFORE INSERT ON expense_splits BEGIN SELECT RAISE(ABORT,'injected legacy revision failure'); END`);
  const failed=await send({...concurrentA,idempotencyKey:'express-legacy-edit-rollback',expectedVersion:3,expectedUpdatedAt:(db.prepare('SELECT updated_at FROM expenses WHERE id=?').get(expenseId) as any).updated_at});
  assert.equal(failed.status,409);db.exec('DROP TRIGGER reject_legacy_revision_split');
  assert.equal((db.prepare('SELECT version FROM expenses WHERE id=?').get(expenseId) as any).version,3);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM legacy_expense_revision_snapshots WHERE expense_id=?').get(expenseId) as any).n,snapshotCount);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM legacy_expense_revision_snapshots WHERE expense_id=? AND prior_version=1').get(expenseId) as any).n,1);
  const current=db.prepare('SELECT updated_at,version FROM expenses WHERE id=?').get(expenseId) as any;
  const archive=await fetch(endpoint,{method:'DELETE',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({idempotencyKey:'express-legacy-edit-archive',expectedUpdatedAt:current.updated_at,expectedVersion:current.version,reason:'test'})});
  assert.equal(archive.status,200,await archive.clone().text());
  assert.equal((db.prepare('SELECT archived_at,version FROM expenses WHERE id=?').get(expenseId) as any).version,4);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM expense_splits WHERE expense_id=?').get(expenseId) as any).n,2,'archival preserves the active revision children');
  const editArchived=await send({...concurrentA,idempotencyKey:'express-edit-after-archive',expectedVersion:4,expectedUpdatedAt:(db.prepare('SELECT updated_at FROM expenses WHERE id=?').get(expenseId) as any).updated_at});
  assert.equal(editArchived.status,409);
});

test("Express recovery inspection and uncertain-operation block are admin-only, audited and idempotent",async()=>{
  const groupId=3;
  const uncertainId=Number(db.prepare(`INSERT INTO group_legacy_financial_operations(group_id,actor_user_id,idempotency_key,request_hash,operation_type)
    VALUES(3,1,'express-uncertain-journal-01','unknown','settlement_confirm')`).run().lastInsertRowid);
  const endpoint=`${url.replace('/api/group-finance/expenses','/api/group-finance/groups/3/recovery')}`;
  const inspect=(authorization:string)=>fetch(endpoint,{headers:{Authorization:authorization}});
  assert.equal((await inspect(`Bearer ${token}`)).status,403);
  const inspection=await inspect(`Bearer ${adminToken}`);assert.equal(inspection.status,200);
  assert.deepEqual((await inspection.json() as any).unresolvedOperationIds,[uncertainId]);
  const payload={action:'mark_uncertain_blocked',idempotencyKey:'express-recovery-block-01',reason:'Could not establish original operation outcome'};
  const send=(body:any)=>fetch(endpoint,{method:'POST',headers:{Authorization:`Bearer ${adminToken}`,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const denied=await fetch(endpoint,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(payload)});assert.equal(denied.status,403);
  const blocked=await send(payload);assert.equal(blocked.status,200,await blocked.clone().text());
  assert.equal((db.prepare('SELECT phase,block_reason FROM group_finance_write_control WHERE group_id=?').get(groupId) as any).phase,'blocked');
  assert.deepEqual(db.prepare("SELECT completed_at,result_json FROM group_legacy_financial_operations WHERE id=?").get(uncertainId),{completed_at:null,result_json:null});
  const audit=db.prepare("SELECT actor_user_id,action,outcome,reason FROM group_finance_recovery_events WHERE idempotency_key=?").get(payload.idempotencyKey) as any;
  assert.deepEqual(audit,{actor_user_id:1,action:'mark_uncertain_blocked',outcome:'group_blocked_for_review',reason:payload.reason});
  assert.equal((await send(payload)).status,200);
  assert.equal((await send({...payload,reason:'Different decision text'})).status,409);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM group_finance_recovery_events WHERE group_id=?').get(groupId) as any).n,2);
});

test("Express recovery fences only an expired backfill generation and requires review before reacquisition",async()=>{
  db.prepare("INSERT INTO groups(id,name,created_by) VALUES(6,'Expired backfill',1)").run();
  db.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES(6,1,'admin')").run();
  db.prepare("INSERT INTO group_finance_write_control(group_id,phase) VALUES(6,'backfill')").run();
  db.prepare(`INSERT INTO group_finance_backfill_runs(group_id,phase,lease_token,lease_expires_at,fencing_generation)
    VALUES(6,'expenses','sqlite-abandoned','2000-01-01 00:00:00',4)`).run();
  const endpoint=`${url.replace('/api/group-finance/expenses','/api/group-finance/groups/6/recovery')}`;
  const send=(payload:any)=>fetch(endpoint,{method:'POST',headers:{Authorization:`Bearer ${adminToken}`,'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const payload={action:'fence_abandoned_backfill',idempotencyKey:'express-fence-backfill-001',reason:'Confirmed old invocation cannot be presumed live; invalidate its generation'};
  assert.equal((await send(payload)).status,200);
  assert.deepEqual(db.prepare('SELECT lease_token,fencing_generation FROM group_finance_backfill_runs WHERE group_id=6').get(),{lease_token:null,fencing_generation:5});
  assert.equal((await send(payload)).status,200);
  assert.equal((await send({...payload,reason:'Conflicting recovery decision'})).status,409);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_finance_recovery_events WHERE group_id=6 AND action='fence_abandoned_backfill'").get() as any).n,1);
});

test("Express recovery blocks legacy writes while preserving an unproven writer lease",async()=>{
  db.prepare("INSERT INTO groups(id,name,created_by) VALUES(7,'Writer lease review',1)").run();
  db.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES(7,1,'admin')").run();
  db.prepare("INSERT INTO group_finance_write_control(group_id,phase) VALUES(7,'legacy')").run();
  db.prepare("INSERT INTO group_finance_writer_leases(group_id,token,actor_user_id,operation_type) VALUES(7,'preserve-this-lease',1,'expense_create')").run();
  const endpoint=`${url.replace('/api/group-finance/expenses','/api/group-finance/groups/7/recovery')}`;
  const payload={action:'block_legacy_writer_group',idempotencyKey:'express-block-legacy-writer-01',reason:'Cannot establish that the old invocation has stopped'};
  const send=()=>fetch(endpoint,{method:'POST',headers:{Authorization:`Bearer ${adminToken}`,'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const blocked=await send();assert.equal(blocked.status,200,await blocked.clone().text());
  assert.deepEqual(db.prepare('SELECT phase,block_reason FROM group_finance_write_control WHERE group_id=7').get(),{phase:'blocked',block_reason:'legacy_writer_requires_review'});
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_finance_writer_leases WHERE group_id=7 AND token='preserve-this-lease'").get() as any).n,1);
  const legacyUrl=url.replace('/api/group-finance/expenses','/api/expenses');
  const attempt=await fetch(legacyUrl,{method:'POST',headers:{Authorization:`Bearer ${adminToken}`,'Content-Type':'application/json'},body:JSON.stringify({groupId:7,idempotencyKey:'write-after-legacy-block-001',paidByUserId:1,title:'Denied write',category:'Food',splitMethod:'equal',totalPaise:1,participants:[{userId:1}],items:[],expenseDate:'2026-12-01'})});
  assert.equal(attempt.status,409,await attempt.clone().text());
  assert.equal((await send()).status,200);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM group_finance_recovery_events WHERE idempotency_key=?").get(payload.idempotencyKey) as any).n,1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM expenses WHERE group_id=7").get() as any).n,0);
});

test("Express group creation initializes an empty group as canonical atomically", async () => {
  const response = await fetch(url.replace("/api/group-finance/expenses", "/api/groups"), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Canonical new group" }),
  });
  assert.equal(response.status, 201, await response.clone().text());
  const groupId = Number((await response.json() as any).groupId);
  assert.deepEqual(db.prepare("SELECT status FROM group_finance_backfill_state WHERE group_id=?").get(groupId), { status: "ready" });
  assert.deepEqual(db.prepare("SELECT phase,settlement_mode,balances_ready FROM group_finance_write_control WHERE group_id=?").get(groupId),
    { phase: "canonical", settlement_mode: "canonical", balances_ready: 1 });
  assert.deepEqual(db.prepare("SELECT role FROM group_members WHERE group_id=? AND user_id=2").get(groupId), { role: "admin" });
});

test.after(async () => {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  db.close();
  fs.rmSync(temporaryDir, { recursive: true, force: true });
});

