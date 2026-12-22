# SettleUp combined requested updates — 17 December 2026

This ZIP combines three narrowly scoped updates against the supplied `Settleup-com.zip` source: isolated Live Demo, Percentage Split display, and two-way settlement confirmation. It is a changed-files package, not a full project replacement.

## Included changes

### Live Demo isolation
- `worker.ts`: routes demo sessions and demo login to `DEMO_DB`; normal user sessions remain on `DB`.
- `cloudflare/db.ts`: declares optional `DEMO_DB`.
- `wrangler.jsonc`: adds the user's separate `settleup-demo-db` binding and leaves production `DB` unchanged.
- `demo/seed-live-demo.sql`: demo-only sample seed.
- `DEMO_DATABASE_SETUP.md`, `DEMO_CHANGE_MANIFEST.md`: initialization, verification, and deployment instructions.

### Percentage Split display
- `src/components/expenses/AddExpenseView.tsx`: derives percentage inputs from current item-wise participant shares; percentage inputs remain editable after switching to Percentage mode; no rupee amounts are added beside the percentage fields.

### Settlement confirmation
- `cloudflare/balance.ts`: legacy Cloudflare settlement confirmation accepts `pending` as well as `recorded`, retaining receiver/admin authorization, idempotency, audit activity, and notification behavior.
- `cloudflare/groupFinance.ts`: canonical Cloudflare settlement confirmation permits the actual registered receiver to confirm a pending settlement directly without a payer UTR/report. Existing report-then-confirm flow remains supported. Guest-to-guest admin evidence requirements remain unchanged. Canonical confirmation provenance distinguishes `recipient_direct` from `recipient_after_report`.
- `tests/cloudflare-group-finance-write.test.ts`: regression coverage for direct receiver confirmation of a pending cash settlement without a UTR/report.

## Safety boundaries
- No production D1 data or database IDs are modified by this ZIP.
- No migration is added or required for these source changes.
- The Live Demo seed must be run only against `settleup-demo-db`, never `settleup-db`. Follow `DEMO_DATABASE_SETUP.md`.
- Local Express / `better-sqlite3` settlement behavior is intentionally unchanged; the settlement fix targets the deployed Cloudflare Worker.
- Copy these root-relative files into the existing SettleUp project; do not replace the whole project folder.

## Verification status
- Source merge performed against `Settleup-com.zip`.
- The combined ZIP's path list and CRC integrity are checked.
- The direct-confirmation regression test is included; full project lint/test and live Cloudflare deployment are not claimed here.
