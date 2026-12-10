import { db } from "./db.ts";

export class FinanceWriteControlError extends Error {
  readonly status = 409;
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "FinanceWriteControlError";
  }
}

/** Call inside BEGIN IMMEDIATE so the phase check and write share the SQLite lock. */
export function assertLegacyFinanceWritable(groupId: number): void {
  const control = db.prepare("SELECT phase,settlement_mode FROM group_finance_write_control WHERE group_id=?")
    .get(groupId) as { phase: string; settlement_mode: string } | undefined;
  if (!control) throw new FinanceWriteControlError("FINANCE_CONTROL_MISSING", "Financial writes are disabled until the group is prepared.");
  if (control.phase === "backfill") throw new FinanceWriteControlError("FINANCE_BACKFILL_RETRY", "Financial history is reconciling. Retry this operation shortly.");
  if (control.phase === "blocked") throw new FinanceWriteControlError("FINANCE_GROUP_BLOCKED", "Financial writes are paused while this group requires reviewed recovery.");
  if (control.phase === "canonical") throw new FinanceWriteControlError("CANONICAL_FINANCE_REQUIRED", "This group requires the canonical financial write API.");
  if (control.phase !== "legacy") throw new FinanceWriteControlError("FINANCE_GROUP_BLOCKED", "Financial writes are unavailable for this group.");
  if (control.settlement_mode !== "legacy") throw new FinanceWriteControlError("CANONICAL_SETTLEMENT_REQUIRED", "This group's settlement path is not in legacy mode; use the coordinated canonical financial APIs.");
}
