# Live Demo isolated D1 change manifest

This is a focused change set for the deployed Live Demo only.

## Files included

| File | Change | Purpose |
|---|---|---|
| `worker.ts` | Modified | Routes demo account sessions, demo login, demo invitation previews, and demo guest sessions to the demo D1 binding. Ordinary sessions remain on production `DB`. |
| `cloudflare/db.ts` | Modified | Adds optional `DEMO_DB` binding type. |
| `wrangler.jsonc` | Modified | Adds `DEMO_DB` using the user-provided database ID. Existing production `DB` binding is preserved unchanged. |
| `demo/seed-live-demo.sql` | New | Seeds the demo cohort and sample group, expense, settlement, personal-finance, and trip-ledger records into the new demo database. |
| `DEMO_DATABASE_SETUP.md` | New | Setup, verification, and deployment instructions. |

## Explicitly not changed

- `server/`, including Express and `better-sqlite3` local development.
- Frontend components and application UI.
- Production D1 schema, records, and migration history.
- Existing production `DB` binding name, database name, and database ID.
- Any non-demo API handler implementation.

## Verification performed

- Parsed `wrangler.jsonc` as JSON successfully.
- Applied the project's existing migrations 0001–0016 to an in-memory SQLite database, then ran the demo seed SQL.
- Verified seeded counts: 5 users, 3 groups, 6 expenses, 8 personal transactions, and 4 manual balances.
- Verified SQLite foreign-key integrity: no violations.
- Verified the demo password hash matches `Demo@1234` using Node's scrypt implementation.
- Type-checked the Worker dependency graph with TypeScript and temporary ambient declarations for the two external modules unavailable in this inspection environment (`bcryptjs` and `scrypt-js`). This is not a full project `npm run lint` or deployed Cloudflare integration test.

## Operational requirement

Before deploying this code, apply the existing project migrations to `settleup-demo-db`, then execute `demo/seed-live-demo.sql` against `settleup-demo-db` only. Do not run either command against `settleup-db`.
