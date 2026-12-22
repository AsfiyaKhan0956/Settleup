# SettleUp — Consolidated Requested Fixes

## Included changes

1. **Group deletion**
   - Removed the “Only if settled” wording and removed the unsettled-balance restriction.
   - Added a clear permanent-deletion confirmation.
   - Deletes only the selected group's legacy and canonical finance records, guests, invitations, activity, and group-owned metadata in FK-safe order.
   - Uses an authorization marker for the immutable legacy revision-snapshot trigger. The marker is created and removed within the same D1 batch as the deletion.
   - Requires the new migration `0017_group_deletion_authorization.sql`.

2. **My Groups total spent**
   - Adds active canonical expenses that have no legacy source row to the existing legacy total.
   - Avoids counting backfilled canonical copies twice.

3. **Quick Split**
   - Renamed “Your trips” to “Your splits”.
   - Added deletion of one complete owner-controlled split, including its settlements, expenses, items, shares, and participants.
   - Preserves other splits and detaches legacy manual-balance records rather than deleting that separate feature's data.

4. **Money Assistant**
   - Includes the previously verified SQL column fix in `cloudflare/assistant.ts`.

## Explicitly unchanged

- Receiver settlement confirmation/payment workflow.
- Live Demo.
- Existing unrelated group data, personal finance records, and other Quick Splits.
- Production Cloudflare resources; this ZIP does not deploy or run migrations.

## Validation performed

- All migrations `0001` through `0017` applied successfully to a disposable in-memory SQLite database.
- Group deletion SQL smoke test passed with legacy and canonical records plus an immutable revision snapshot; a second group remained intact.
- Quick Split deletion SQL smoke test passed; the other split and its expense remained intact.
- TypeScript/TSX transpile syntax checks passed for all five changed source files.

## Validation limitation

A full TypeScript project check and application test suite were not run because this working environment does not contain the project's installed dependencies (`vite/client` is unavailable). No production D1 migration or deployment was performed.

## Changed/new files

- `cloudflare/group.ts`
- `cloudflare/tripLedger.ts`
- `cloudflare/assistant.ts`
- `src/components/groups/GroupWorkspaceView.tsx`
- `src/components/balances/TripLedgerView.tsx`
- `migrations/0017_group_deletion_authorization.sql`
- `SettleUp_Money_Assistant_Fix_Report.txt`
- `SettleUp_Requested_Fixes_Report.md`
