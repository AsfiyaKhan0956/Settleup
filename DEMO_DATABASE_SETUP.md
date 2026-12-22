# SettleUp Live Demo — isolated D1 setup

This change set is limited to the deployed Live Demo database path. The existing production binding remains `DB` → `settleup-db`. The new binding is `DEMO_DB` → `settleup-demo-db`.

## Safety boundary

- Do not change the existing `DB` binding or production database ID.
- Do not run the demo seed file against `settleup-db`.
- The seed file is intended to run once against the newly created, empty `settleup-demo-db` only.
- Normal account registration and ordinary account login continue to use production `DB`.
- Demo login sessions are created in `DEMO_DB`; subsequent requests carrying those sessions are routed to `DEMO_DB`.
- Local Express / `better-sqlite3` development code is not changed.

## Initialize the new demo database

Run these commands from the SettleUp project root after copying the changed files into the project:

```powershell
npx wrangler d1 migrations apply settleup-demo-db --remote
npx wrangler d1 execute settleup-demo-db --remote --file=./demo/seed-live-demo.sql
```

The first command applies the project's existing migrations to the new database. Wrangler tracks migration history separately for each D1 database. The second command inserts the existing sample demo cohort and sample workspace data. **Never substitute `settleup-db` in either command.**

Verify the new database before deployment:

```powershell
npx wrangler d1 execute settleup-demo-db --remote --command "SELECT COUNT(*) AS users FROM users; SELECT COUNT(*) AS groups FROM groups; SELECT COUNT(*) AS expenses FROM expenses; SELECT COUNT(*) AS personal_transactions FROM personal_transactions;"
```

Expected baseline counts: 5 demo users, 3 groups, 6 expenses, and 8 personal transactions.

Demo credentials remain:

- Email: `aarav@settleup.app`
- Password: `Demo@1234`

After initialization and verification, build and deploy the Worker using the project's normal deployment process. Do not deploy until the new D1 migrations and seed have completed successfully.

## Changed files

- `worker.ts`: chooses the request-scoped database using the demo session; explicit demo login and demo credentials use the demo database.
- `cloudflare/db.ts`: declares the optional `DEMO_DB` binding.
- `wrangler.jsonc`: adds the new `DEMO_DB` binding while preserving the existing production `DB` binding exactly.
- `demo/seed-live-demo.sql`: sample demo users, groups, expenses, settlements, personal-finance data, and trip-ledger data.

No production database migration or production data operation is included in this change set.
