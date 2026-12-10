import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { acquireLegacyFinancialWrite, blockAfterLegacyFinancialFailure, releaseLegacyFinancialWrite } from "../cloudflare/groupFinanceWriteControl.ts";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");

async function fixture(){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"settleup-write-control-"));
  const miniflare=new Miniflare(convertV4MiniflareOptions({rootPath:directory,script:'export default {fetch(){return new Response("test")}}',modules:true,d1Databases:{DB:"isolated-control"},compatibilityDate:"2025-11-01"}));
  const DB=await miniflare.getD1Database("DB");
  for(const file of ["0001_initial_schema.sql","0002_guest_identity.sql","0003_email_invite_delivery.sql","0006_group_financial_participants.sql","0007_group_finance_backfill_runs.sql","0008_financial_write_control.sql","0009_group_finance_writer_leases.sql"]){
    const sql=fs.readFileSync(path.join(root,"migrations",file),"utf8").replace(/^\s*--.*$/gm,"");
    for(const statement of sql.split(";").map(s=>s.trim()).filter(Boolean)) await DB.prepare(statement).run();
  }
  await DB.prepare("INSERT INTO users(id,full_name,email,password_hash) VALUES(1,'Admin','admin@lease.test','x')").run();
  await DB.prepare("INSERT INTO groups(id,name,created_by) VALUES(1,'Lease group',1)").run();
  await DB.prepare("INSERT INTO group_members(group_id,user_id,role) VALUES(1,1,'admin')").run();
  await DB.prepare("INSERT INTO group_finance_write_control(group_id,phase) VALUES(1,'legacy')").run();
  return {directory,miniflare,DB};
}

test("only one Worker legacy writer lease wins and it fences backfill start",async()=>{
  const f=await fixture();
  try{
    const [a,b]=await Promise.all([
      acquireLegacyFinancialWrite({DB:f.DB} as any,1,1,"expense_create"),
      acquireLegacyFinancialWrite({DB:f.DB} as any,1,1,"settlement_create"),
    ]);
    assert.equal([a,b].filter(v=>v.ok).length,1);
    assert.equal([a,b].filter(v=>!v.ok&&v.code==="FINANCE_WRITE_BUSY").length,1);
    const transition=await f.DB.prepare(`UPDATE group_finance_write_control SET phase='backfill' WHERE group_id=1 AND phase='legacy'
      AND NOT EXISTS(SELECT 1 FROM group_finance_writer_leases WHERE group_id=1)`).run();
    assert.equal(transition.meta.changes,0);
    const winner=a.ok?a:b;
    if(!winner.ok) throw new Error("No writer acquired the lease");
    await releaseLegacyFinancialWrite({DB:f.DB} as any,1,"another-writers-token");
    assert.equal((await f.DB.prepare("SELECT COUNT(*) n FROM group_finance_writer_leases WHERE group_id=1").first<any>()).n,1,
      "a different operation token cannot release the active writer");
    await releaseLegacyFinancialWrite({DB:f.DB} as any,1,winner.token);
    const acquired=await f.DB.prepare(`UPDATE group_finance_write_control SET phase='backfill' WHERE group_id=1 AND phase='legacy'
      AND NOT EXISTS(SELECT 1 FROM group_finance_writer_leases WHERE group_id=1)`).run();
    assert.equal(acquired.meta.changes,1);
    const rejected=await acquireLegacyFinancialWrite({DB:f.DB} as any,1,1,"expense_archive");
    assert.deepEqual(rejected.ok?{ok:true}:rejected,{ok:false,code:"FINANCE_BACKFILL_RETRY",message:"Financial history is reconciling. Retry this operation after reconciliation finishes."});
  }finally{await f.miniflare.dispose();fs.rmSync(f.directory,{recursive:true,force:true});}
});

test("a crashed Worker leaves a non-expiring fence; backfill stays blocked rather than stealing it",async()=>{
  const f=await fixture();
  try{
    const lease=await acquireLegacyFinancialWrite({DB:f.DB} as any,1,1,"expense_edit");
    assert.equal(lease.ok,true);
    // Simulate process death by deliberately not releasing the token.
    const retry=await acquireLegacyFinancialWrite({DB:f.DB} as any,1,1,"expense_create");
    assert.equal(retry.ok,false);
    if(!retry.ok)assert.equal(retry.code,"FINANCE_WRITE_BUSY");
    const transition=await f.DB.prepare(`UPDATE group_finance_write_control SET phase='backfill' WHERE group_id=1 AND phase='legacy'
      AND NOT EXISTS(SELECT 1 FROM group_finance_writer_leases WHERE group_id=1)`).run();
    assert.equal(transition.meta.changes,0);
    assert.equal((await f.DB.prepare("SELECT COUNT(*) n FROM group_finance_writer_leases").first<any>()).n,1);
  }finally{await f.miniflare.dispose();fs.rmSync(f.directory,{recursive:true,force:true});}
});

test("partial legacy Worker mutation blocks the group and releases its lease",async()=>{
  const f=await fixture();
  try{
    const lease=await acquireLegacyFinancialWrite({DB:f.DB} as any,1,1,"settlement_confirm");
    assert.equal(lease.ok,true);
    if(!lease.ok)return;
    await blockAfterLegacyFinancialFailure({DB:f.DB} as any,1,lease.token,"PARTIAL_WRITE");
    assert.equal((await f.DB.prepare("SELECT phase,block_reason FROM group_finance_write_control WHERE group_id=1").first<any>()).phase,"blocked");
    assert.equal((await f.DB.prepare("SELECT COUNT(*) n FROM group_finance_writer_leases").first<any>()).n,0);
    const next=await acquireLegacyFinancialWrite({DB:f.DB} as any,1,1,"expense_create");
    assert.equal(next.ok,false);
  }finally{await f.miniflare.dispose();fs.rmSync(f.directory,{recursive:true,force:true});}
});

test("legacy lease acquisition requires both legacy phase and legacy settlement mode",async()=>{
  const f=await fixture();
  try{
    await f.DB.prepare("UPDATE group_finance_write_control SET settlement_mode='dual_write' WHERE group_id=1").run();
    const result=await acquireLegacyFinancialWrite({DB:f.DB} as any,1,1,"settlement_create");
    assert.equal(result.ok,false);
    if(!result.ok)assert.equal(result.code,"CANONICAL_SETTLEMENT_REQUIRED");
    assert.equal((await f.DB.prepare("SELECT COUNT(*) n FROM group_finance_writer_leases").first<any>()).n,0);
  }finally{await f.miniflare.dispose();fs.rmSync(f.directory,{recursive:true,force:true});}
});
