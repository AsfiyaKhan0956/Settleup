import type { CloudflareEnv } from "./db.ts";

export type LegacyFinancialOperation =
  | "expense_create" | "expense_edit" | "expense_archive"
  | "settlement_create" | "settlement_confirm" | "guest_conversion";

export type LegacyWriteAcquire =
  | { ok: true; token: string }
  | { ok: false; code: string; message: string };

/** Acquires a non-expiring group writer lease. Backfill cannot start until release. */
export async function acquireLegacyFinancialWrite(
  env: CloudflareEnv,
  groupId: number,
  actorUserId: number,
  operation: LegacyFinancialOperation,
): Promise<LegacyWriteAcquire> {
  const token = crypto.randomUUID();
  const result = await env.DB.prepare(`INSERT INTO group_finance_writer_leases(group_id,token,actor_user_id,operation_type)
    SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM group_finance_write_control c
      WHERE c.group_id=? AND c.phase='legacy' AND c.settlement_mode='legacy')
      AND NOT EXISTS(SELECT 1 FROM group_finance_writer_leases w WHERE w.group_id=?)`)
    .bind(groupId,token,actorUserId,operation,groupId,groupId).run();
  if (result.meta.changes === 1) return {ok:true,token};

  const control = await env.DB.prepare("SELECT phase,settlement_mode FROM group_finance_write_control WHERE group_id=?")
    .bind(groupId).first<{phase:string;settlement_mode:string}>();
  if (!control) return {ok:false,code:"FINANCE_CONTROL_MISSING",message:"Financial writes are disabled until this group is prepared for coordinated finance."};
  if (control.phase === "backfill") return {ok:false,code:"FINANCE_BACKFILL_RETRY",message:"Financial history is reconciling. Retry this operation after reconciliation finishes."};
  if (control.phase === "blocked") return {ok:false,code:"FINANCE_GROUP_BLOCKED",message:"Financial writes are paused while this group requires reviewed recovery."};
  if (control.phase === "canonical") return {ok:false,code:"CANONICAL_FINANCE_REQUIRED",message:"This group requires the canonical financial write API."};
  if (control.phase === "legacy" && control.settlement_mode !== "legacy") return {ok:false,code:"CANONICAL_SETTLEMENT_REQUIRED",message:"This group's settlement path is not in legacy mode; use the coordinated canonical financial APIs."};
  return {ok:false,code:"FINANCE_WRITE_BUSY",message:"Another financial write is in progress for this group. Retry shortly."};
}

export async function releaseLegacyFinancialWrite(env: CloudflareEnv, groupId: number, token: string): Promise<void> {
  await env.DB.prepare("DELETE FROM group_finance_writer_leases WHERE group_id=? AND token=?").bind(groupId,token).run();
}

/** A failed multi-call Worker mutation may have committed a prefix; freeze the group for review. */
export async function blockAfterLegacyFinancialFailure(
  env: CloudflareEnv,
  groupId: number,
  token: string,
  code: string,
): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(`UPDATE group_finance_write_control SET phase='blocked',block_reason=?,generation=generation+1,updated_at=datetime('now')
      WHERE group_id=? AND phase='legacy' AND EXISTS(SELECT 1 FROM group_finance_writer_leases WHERE group_id=? AND token=?)`)
      .bind(code.slice(0,120),groupId,groupId,token),
    env.DB.prepare("DELETE FROM group_finance_writer_leases WHERE group_id=? AND token=?").bind(groupId,token),
  ]);
}

export function transitionResponse(result: Extract<LegacyWriteAcquire,{ok:false}>, json: (body: unknown,status?:number)=>Response): Response {
  return json({error:result.message,code:result.code},409);
}
