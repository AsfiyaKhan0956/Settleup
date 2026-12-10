import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { handleGroups } from "../cloudflare/group.ts";
import { handleGroupFinance } from "../cloudflare/groupFinance.ts";
import { hashToken } from "../cloudflare/security.ts";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const secret="isolated-guest-conversion-secret";
const memberToken="conversion-member-session";
const adminToken="conversion-admin-session";

async function fixture(){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"settleup-guest-conversion-"));
  const miniflare=new Miniflare(convertV4MiniflareOptions({rootPath:directory,script:'export default {fetch(){return new Response("test")}}',modules:true,d1Databases:{DB:`guest-conversion-${crypto.randomUUID()}`},compatibilityDate:"2025-11-01"}));
  const DB=await miniflare.getD1Database("DB");
  for(const name of ["0001_initial_schema.sql","0002_guest_identity.sql","0003_email_invite_delivery.sql","0004_item_payers_and_categories.sql","0005_invitation_events.sql","0006_group_financial_participants.sql","0007_group_finance_backfill_runs.sql","0008_financial_write_control.sql","0009_group_finance_writer_leases.sql","0010_atomic_financial_operations.sql","0011_canonical_expense_versions.sql","0012_canonical_settlement_upi_snapshot.sql","0013_legacy_settlement_idempotency.sql"]){
    const sql=fs.readFileSync(path.join(root,"migrations",name),"utf8").replace(/^\s*--.*$/gm,"");
    for(const statement of sql.split(";").map(value=>value.trim()).filter(Boolean))await DB.prepare(statement).run();
  }
  await DB.prepare("INSERT INTO users(id,full_name,email,password_hash) VALUES(1,'Admin','admin@convert.test','x'),(2,'Member','member@convert.test','x')").run();
  await DB.prepare("INSERT INTO groups(id,name,created_by) VALUES(1,'Conversion group',1)").run();
  await DB.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES(1,1,'admin'),(1,2,'member')").run();
  await DB.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,2,datetime('now','+1 day')),(?,1,datetime('now','+1 day'))").bind(await hashToken(memberToken,secret),await hashToken(adminToken,secret)).run();
  await DB.prepare("INSERT INTO invitations(id,group_id,invited_by,token,expires_at) VALUES(1,1,1,'conversion-invite',datetime('now','+1 day'))").run();
  await DB.prepare("INSERT INTO guest_sessions(id,token_hash,invitation_id,group_id,expires_at) VALUES(1,'guest-session-a',1,1,datetime('now','+1 day')),(2,'guest-session-b',1,1,datetime('now','+1 day'))").run();
  await DB.prepare("INSERT INTO guest_members(id,group_id,source_session_id,display_name) VALUES(11,1,1,'Guest A'),(12,1,2,'Guest B')").run();
  await DB.prepare("UPDATE guest_sessions SET token_hash=?,guest_member_id=11 WHERE id=1").bind(await hashToken("guest-read-session",secret)).run();
  await DB.prepare("INSERT INTO group_finance_write_control(group_id,phase,settlement_mode,balances_ready) VALUES(1,'canonical','canonical',1)").run();
  await DB.prepare("INSERT INTO group_finance_backfill_state(group_id,status,completed_at) VALUES(1,'ready',datetime('now'))").run();
  const member=await DB.prepare("INSERT INTO group_financial_participants(group_id,user_id,display_name_snapshot) VALUES(1,2,'Member')").run();
  const guest=await DB.prepare("INSERT INTO group_financial_participants(group_id,guest_member_id,display_name_snapshot) VALUES(1,11,'Guest A')").run();
  const memberId=Number(member.meta.last_row_id),guestId=Number(guest.meta.last_row_id);
  await DB.prepare(`INSERT INTO group_financial_expenses(group_id,paid_by_participant_id,created_by_user_id,title,split_method,subtotal_paise,total_paise,expense_date,idempotency_key)
    VALUES(1,?,1,'Historical guest expense','equal',100,100,'2026-11-29','conversion-history-001')`).bind(guestId).run();
  const historical=await DB.prepare("SELECT id FROM group_financial_expenses WHERE idempotency_key='conversion-history-001'").first<{id:number}>();
  await DB.prepare("INSERT INTO group_financial_expense_shares(group_id,expense_id,participant_id,owed_paise) VALUES(1,?,?,100)").bind(historical!.id,guestId).run();
  return {directory,miniflare,DB,memberId,guestId};
}

async function createClaim(DB:D1Database,guestId:number,rawToken:string){
  await DB.prepare("INSERT INTO guest_finance_claims(guest_member_id,token_hash,expires_at) VALUES(?,?,datetime('now','+1 day'))")
    .bind(guestId,await hashToken(rawToken,secret)).run();
}
function convertRequest(rawToken:string,token=memberToken){
  return new Request("https://settleup.test/api/groups/guest-session/convert",{method:"POST",headers:{Authorization:`Bearer ${token}`,Cookie:`settleup_guest_finance_claim=${rawToken}`}});
}

test("canonical Worker guest conversion is atomic, idempotent, and preserves historical participant references",async()=>{
  const f=await fixture();
  try{
    await createClaim(f.DB,11,"claim-guest-a");
    const guestView=await handleGroups(new Request("https://settleup.test/api/groups/guest-session/view",{headers:{Cookie:"settleup_guest=guest-read-session"}}),{DB:f.DB,SESSION_SECRET:secret});
    assert.equal(guestView?.status,200,await guestView?.clone().text());
    const readOnly=await guestView!.json() as any;const guestBalance=readOnly.balances.members.find((row:any)=>row.guestMemberId===11);
    assert.equal(guestBalance.paidPaise,100);assert.equal(guestBalance.owedPaise,100);assert.equal(guestBalance.netPaise,0);
    assert.equal(readOnly.members.find((row:any)=>row.guest_member_id===11).id,null,"guest view does not fabricate a numeric user ID");
    await f.DB.prepare("CREATE TRIGGER reject_guest_conversion_link BEFORE UPDATE OF linked_user_id ON guest_members BEGIN SELECT RAISE(ABORT,'injected conversion failure'); END").run();
    const failed=await handleGroups(convertRequest("claim-guest-a"),{DB:f.DB,SESSION_SECRET:secret});assert.equal(failed?.status,409);
    assert.equal((await f.DB.prepare("SELECT linked_user_id FROM guest_members WHERE id=11").first<any>()).linked_user_id,null);
    assert.equal((await f.DB.prepare("SELECT consumed_at,reserved_user_id FROM guest_finance_claims WHERE guest_member_id=11").first<any>()).consumed_at,null);
    assert.equal((await f.DB.prepare("SELECT canonical_participant_id FROM group_financial_participants WHERE guest_member_id=11").first<any>()).canonical_participant_id,null);
    assert.equal((await f.DB.prepare("SELECT COUNT(*) n FROM group_finance_write_operations WHERE operation_type='guest_conversion'").first<any>()).n,0);
    await f.DB.prepare("DROP TRIGGER reject_guest_conversion_link").run();
    const [a,b]=await Promise.all([
      handleGroups(convertRequest("claim-guest-a"),{DB:f.DB,SESSION_SECRET:secret}),
      handleGroups(convertRequest("claim-guest-a"),{DB:f.DB,SESSION_SECRET:secret}),
    ]);
    assert.ok([200].includes(a?.status??0),await a?.clone().text());
    assert.ok([200].includes(b?.status??0),await b?.clone().text());
    const linked=await f.DB.prepare("SELECT linked_user_id FROM guest_members WHERE id=11").first<any>();assert.deepEqual(linked,{linked_user_id:2});
    assert.equal((await f.DB.prepare("SELECT COUNT(*) n FROM group_members WHERE group_id=1 AND user_id=2").first<any>()).n,1);
    assert.equal((await f.DB.prepare("SELECT COUNT(*) n FROM group_financial_participants WHERE group_id=1 AND user_id=2").first<any>()).n,1);
    const ids=await f.DB.prepare("SELECT id,canonical_participant_id FROM group_financial_participants WHERE group_id=1 AND guest_member_id=11").first<any>();
    assert.equal(ids.canonical_participant_id,f.memberId);assert.equal((await f.DB.prepare("SELECT id FROM group_financial_participants WHERE id=?").bind(ids.id).first<any>()).id,f.guestId);
    assert.deepEqual(await f.DB.prepare("SELECT paid_by_participant_id FROM group_financial_expenses WHERE idempotency_key='conversion-history-001'").first<any>(),{paid_by_participant_id:f.guestId});
    assert.deepEqual(await f.DB.prepare("SELECT participant_id,owed_paise FROM group_financial_expense_shares WHERE expense_id=(SELECT id FROM group_financial_expenses WHERE idempotency_key='conversion-history-001')").first<any>(),{participant_id:f.guestId,owed_paise:100});
    assert.equal((await f.DB.prepare("SELECT COUNT(*) n FROM group_finance_write_operations WHERE operation_type='guest_conversion' AND group_id=1 AND actor_user_id=2").first<any>()).n,1);
    const retry=await handleGroups(convertRequest("claim-guest-a"),{DB:f.DB,SESSION_SECRET:secret});
    assert.equal(retry?.status,200);assert.equal((await retry!.json() as any).replayed,true);
    const other=await handleGroups(convertRequest("claim-guest-a",adminToken),{DB:f.DB,SESSION_SECRET:secret});assert.equal(other?.status,409);
  }finally{await f.miniflare.dispose();fs.rmSync(f.directory,{recursive:true,force:true});}
});

test("canonical Worker conversion racing an expense write retains one guest identity and complete records",async()=>{
  const f=await fixture();
  try{
    await createClaim(f.DB,12,"claim-guest-b");
    const proxy=new Proxy(f.DB,{get(target,property){const value=(target as any)[property];if(property==="batch")return async(statements:any[])=>{await value.call(target,statements);throw new Error("simulated lost conversion response after commit");};return typeof value==="function"?value.bind(target):value;}});
    const conversion=handleGroups(convertRequest("claim-guest-b"),{DB:proxy as D1Database,SESSION_SECRET:secret});
    const expense=handleGroupFinance(new Request("https://settleup.test/api/group-finance/expenses",{method:"POST",headers:{Authorization:`Bearer ${memberToken}`,"Content-Type":"application/json"},body:JSON.stringify({
      groupId:1,idempotencyKey:"conversion-race-expense-001",payer:{kind:"guest",guestMemberId:12},title:"Concurrent guest meal",expenseDate:"2026-11-29",splitMethod:"equal",totalPaise:77,
      participants:[{participant:{kind:"guest",guestMemberId:12}}],items:[],
    })}),{DB:f.DB,SESSION_SECRET:secret});
    const [converted,created]=await Promise.all([conversion,expense]);
    assert.equal(converted?.status,200,await converted?.clone().text());assert.equal((await converted!.json() as any).replayed,true);assert.equal(created?.status,201,await created?.clone().text());
    assert.equal((await f.DB.prepare("SELECT COUNT(*) n FROM group_financial_participants WHERE group_id=1 AND guest_member_id=12").first<any>()).n,1);
    assert.equal((await f.DB.prepare("SELECT COUNT(*) n FROM group_financial_expenses WHERE idempotency_key='conversion-race-expense-001'").first<any>()).n,1);
    const share=await f.DB.prepare(`SELECT e.total_paise,s.owed_paise,COALESCE(p.canonical_participant_id,p.id) root_id
      FROM group_financial_expenses e JOIN group_financial_expense_shares s ON s.expense_id=e.id
      JOIN group_financial_participants p ON p.id=s.participant_id WHERE e.idempotency_key='conversion-race-expense-001'`).first<any>();
    assert.equal(share.total_paise,77);assert.equal(share.owed_paise,77);
    assert.equal(share.root_id,(await f.DB.prepare("SELECT id FROM group_financial_participants WHERE group_id=1 AND user_id=2").first<any>()).id);
  }finally{await f.miniflare.dispose();fs.rmSync(f.directory,{recursive:true,force:true});}
});
