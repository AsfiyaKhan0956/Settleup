# Financial recovery runbook

This runbook applies only to an isolated/local or separately approved staging environment. It does not authorize production D1 changes, migration application, cutover, or deployment.

## Journal interpretation

- A legacy operation is **complete** only when both `completed_at` and `result_json` are present and any non-null result expense/settlement ID resolves to a record in the same group.
- An operation missing either completion field, or whose result reference is inconsistent, is **uncertain**. It may represent an interrupted multi-step implementation or corrupted state. Never infer success from matching amounts or an existing row.
- A **recoverable checkpoint** is a backfill run, not an incomplete financial-operation row: its cursor advances in the same atomic D1 batch as the mapped records. A failed batch leaves both unchanged; a committed batch with a lost response leaves both committed. After an administrator fences an expired backfill generation, it can resume from that cursor using idempotent source references.
- There is no automatic repair action for an uncertain journal entry. Inspect the source expense/settlement, children, audit activity, and operation details; preserve all rows. Record a reviewed decision outside the application. Until an explicitly designed repair is approved, keep the group blocked.

## Inspect a group

1. A registered group administrator requests `GET /api/group-finance/groups/{groupId}/recovery`.
2. Review the group phase, settlement mode, `balances_ready`, block reason, backfill cursor/generation, lease presence/expiry, writer-lease presence, operation journal classifications, and source/canonical record counts.
3. The endpoint writes an `inspect` event to `group_finance_recovery_events`. It never exposes a lease token or changes financial rows.
4. If a lease is still valid, wait for the invocation to finish; do not take it over.

## Resume an abandoned backfill

1. Confirm the backfill lease is expired and no legacy financial operation is uncertain.
2. Confirm no group writer lease exists. An unexpired lease cannot be fenced through this action.
3. A group administrator submits `POST /api/group-finance/groups/{groupId}/recovery` with action `fence_abandoned_backfill`, a reason, and an idempotency key.
4. The atomic D1 batch conditionally increments the fencing generation and clears only that expired backfill lease; an audit event records the prior generation and actor.
5. Retry the ordinary backfill endpoint. It reacquires with another incremented generation and resumes idempotently from the last committed cursor. Inspect reconciliation before any separate cutover review.

The D1 backfill writes are grouped per expense/settlement batch. A cursor advances in the same batch as its rows; failed batches roll back together. Every backfill DML statement checks the current generation and unexpired token. A stale Worker cannot write after takeover.

## Block an uncertain operation

1. Inspect the entry and the referenced financial records without editing them.
2. A group administrator may submit action `mark_uncertain_blocked` with a reason and idempotency key. The group phase becomes `blocked`, backfill readiness becomes blocked, the backfill generation is invalidated, and the operation journal is preserved unchanged.
3. Do not mark the operation complete, synthesize a settlement/payment event, or delete/rewrite source or canonical rows.
4. Recovery remains manual and review-gated. This release does not provide an endpoint to rewrite an uncertain operation or clear a legacy writer lease.

## Legacy writer lease with unknown liveness

1. Inspect the group and the writer lease through the recovery endpoint. Lease age alone is not proof that the writer stopped.
2. If the old invocation cannot be proven terminated, an administrator may submit `block_legacy_writer_group` with a reason and idempotency key.
3. The action transitions the group to `blocked`, invalidates any backfill generation, and records the actor/reason. It deliberately preserves the lease row; it does not claim the lease owner has stopped.
4. Subsequent legacy financial writes are rejected by their in-transaction `phase='legacy'` conditions, and canonical writes are rejected by their canonical readiness conditions.
5. Keep the group blocked until the invocation's termination and its financial outcome are reviewed. There is no automated lease-delete or operation-completion action.

## Legacy writer leases

Legacy Worker writer leases have no fencing generation in the existing schema. An age-only takeover is unsafe. The recovery API never clears one. If a legacy writer lease is abandoned, preserve it, keep the group blocked, and require a separately reviewed operational procedure that proves the old Worker invocation can no longer execute before any future implementation adds a safe release path.

## SQLite behavior

The local SQLite backfill uses `BEGIN IMMEDIATE` through `better-sqlite3`'s `.immediate()` transaction. The phase claim, incomplete-journal check, participant/financial backfill, reconciliation, and readiness write share the transaction. Process exit before commit rolls the transaction back; after commit, rerun is idempotent. A journal entry that is uncertain causes a committed blocked state before an error is reported.

## Recovery is not rollback

Never reverse financial history by deleting or truncating expense, settlement, guest, membership, or ledger data. A blocked group remains blocked until its source/canonical state and operation journal are reviewed. Restoring a tested backup is an operational database recovery procedure and requires a separately approved maintenance plan; it must not be used to erase valid later transactions.
