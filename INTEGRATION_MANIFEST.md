# SettleUp Final Coexistence Integration Manifest

This patch is measured against the actual original project archive `Settleup-zip.zip` (SHA-256 `AA7E4DB774795BB1DE071858BE0DE205B248D9CCCB248EC4D9E72D662CE6BC06`). It contains only changed/new project paths plus this manifest; it is not a complete project archive.

Project paths: 127 (75 modified, 52 new). ZIP entries include one additional copy of this manifest.

| Change | Relative path | Purpose |
|---|---|---|
| MODIFIED | `.env.example` | Non-secret environment variable template; contains placeholders only. |
| MODIFIED | `.gitignore` | Ignore rules for local state, build output, and generated artifacts. |
| MODIFIED | `assistant.ts` | Partner assistant prompt/response logic. |
| MODIFIED | `bun.lock` | Build/runtime configuration or lockfile required to support the integrated source and existing deployment architecture. |
| MODIFIED | `CHANGELOG.md` | Release notes for included integration changes. |
| MODIFIED | `cloudflare/analytics.ts` | Group/personal analytics Worker API. |
| MODIFIED | `cloudflare/assistant.ts` | Partner AI Help Assistant Worker API. |
| MODIFIED | `cloudflare/auth.ts` | Worker authentication compatibility and security behavior. |
| MODIFIED | `cloudflare/balance.ts` | Group balance and settlement Worker API integration. |
| MODIFIED | `cloudflare/db.ts` | Worker/D1 database helpers and types. |
| MODIFIED | `cloudflare/expenses.ts` | Group expense Worker API integration. |
| MODIFIED | `cloudflare/group.ts` | Group, guest identity, invitation lifecycle, and membership Worker API. |
| NEW | `cloudflare/groupFinance.ts` | Canonical Worker/D1 expense and participant financial write paths. |
| NEW | `cloudflare/groupFinanceBackfill.ts` | Resumable, fenced legacy-to-canonical group finance backfill for Worker/D1. |
| NEW | `cloudflare/groupFinanceRead.ts` | Canonical Worker/D1 participant-aware financial readers. |
| NEW | `cloudflare/groupFinanceWriteControl.ts` | Worker/D1 group phase, writer lease, fencing, and recovery controls. |
| NEW | `cloudflare/legacyExpenseOperations.ts` | Idempotent Worker/D1 legacy expense write, revision, and archive coordination. |
| MODIFIED | `cloudflare/manualBalances.ts` | Partner Manual Trip Balances API; remains distinct from Trip Ledger. |
| MODIFIED | `cloudflare/notifications.ts` | Partner notifications and activity API. |
| MODIFIED | `cloudflare/personal.ts` | Partner personal finance tracker API. |
| MODIFIED | `cloudflare/profile.ts` | Partner profile and settings API. |
| MODIFIED | `cloudflare/tripLedger.ts` | Itemized Trip Ledger Worker/D1 API. |
| NEW | `docs/financial-recovery-runbook.md` | Operational financial recovery documentation; no production operation is performed by this package. |
| MODIFIED | `export-settleup-local-data.mjs` | Existing local data transfer helper updated for compatible project schemas; review before invoking on real data. |
| MODIFIED | `index.html` | Application entry HTML and metadata for the integrated frontend. |
| MODIFIED | `metadata.json` | Project metadata consumed by the existing tooling. |
| NEW | `migrations/0004_item_payers_and_categories.sql` | Additive database migration; preserves existing rows while adding the named finance, invitation, recovery, or immutability schema. |
| NEW | `migrations/0005_invitation_events.sql` | Additive database migration; preserves existing rows while adding the named finance, invitation, recovery, or immutability schema. |
| NEW | `migrations/0006_group_financial_participants.sql` | Additive database migration; preserves existing rows while adding the named finance, invitation, recovery, or immutability schema. |
| NEW | `migrations/0007_group_finance_backfill_runs.sql` | Additive database migration; preserves existing rows while adding the named finance, invitation, recovery, or immutability schema. |
| NEW | `migrations/0008_financial_write_control.sql` | Additive database migration; preserves existing rows while adding the named finance, invitation, recovery, or immutability schema. |
| NEW | `migrations/0009_group_finance_writer_leases.sql` | Additive database migration; preserves existing rows while adding the named finance, invitation, recovery, or immutability schema. |
| NEW | `migrations/0010_atomic_financial_operations.sql` | Additive database migration; preserves existing rows while adding the named finance, invitation, recovery, or immutability schema. |
| NEW | `migrations/0011_canonical_expense_versions.sql` | Additive database migration; preserves existing rows while adding the named finance, invitation, recovery, or immutability schema. |
| NEW | `migrations/0012_canonical_settlement_upi_snapshot.sql` | Additive database migration; preserves existing rows while adding the named finance, invitation, recovery, or immutability schema. |
| NEW | `migrations/0013_legacy_settlement_idempotency.sql` | Additive database migration; preserves existing rows while adding the named finance, invitation, recovery, or immutability schema. |
| NEW | `migrations/0014_legacy_expense_revisions.sql` | Additive database migration; preserves existing rows while adding the named finance, invitation, recovery, or immutability schema. |
| NEW | `migrations/0015_backfill_fencing_and_recovery_audit.sql` | Additive database migration; preserves existing rows while adding the named finance, invitation, recovery, or immutability schema. |
| NEW | `migrations/0016_immutable_legacy_expense_revisions.sql` | Additive database migration; preserves existing rows while adding the named finance, invitation, recovery, or immutability schema. |
| MODIFIED | `package-lock.json` | Build/runtime configuration or lockfile required to support the integrated source and existing deployment architecture. |
| MODIFIED | `package.json` | Build/runtime configuration or lockfile required to support the integrated source and existing deployment architecture. |
| MODIFIED | `prepare-cloudflare-import.mjs` | Existing local data transfer helper updated for compatible project schemas; review before invoking on real data. |
| MODIFIED | `public/favicon.svg` | Favicon referenced by the integrated app entry. |
| NEW | `scripts/backfill-group-financial-ledger.ts` | Local backfill/support script for isolated environments; production use requires separate review and approval. |
| MODIFIED | `server.ts` | Backend entry and route dispatch integrating original, partner, and cumulative functionality through existing security layers. |
| MODIFIED | `server/db.ts` | SQLite schema initialization and additive migration support. |
| NEW | `server/financeWriteControl.ts` | SQLite write coordination, phase, lease, fencing, and recovery logic. |
| NEW | `server/groupFinanceRead.ts` | Canonical participant-aware SQLite financial readers. |
| NEW | `server/imageValidation.ts` | Safe image upload validation for the assistant/profile flows. |
| MODIFIED | `server/math.ts` | Shared legacy expense allocation and financial math helpers. |
| MODIFIED | `server/middleware.ts` | Authentication, authorization, and request middleware integration. |
| NEW | `server/personalAnalytics.ts` | Personal tracker analytics calculations for Express. |
| MODIFIED | `server/routes/analytics.ts` | Group and personal analytics API. |
| MODIFIED | `server/routes/assistant.ts` | Partner AI Help Assistant API. |
| MODIFIED | `server/routes/auth.ts` | Authentication route compatibility and authorization. |
| MODIFIED | `server/routes/balances.ts` | Express balances and settlement APIs. |
| MODIFIED | `server/routes/expenses.ts` | Express expense creation, edit, archive, and history APIs. |
| NEW | `server/routes/groupFinance.ts` | Express/SQLite canonical guest-aware financial APIs. |
| MODIFIED | `server/routes/groups.ts` | Express group, invitation, guest, and membership APIs. |
| MODIFIED | `server/routes/notifications.ts` | Partner notifications and activity API. |
| MODIFIED | `server/routes/personal.ts` | Partner personal finance tracker API. |
| MODIFIED | `server/routes/profile.ts` | Partner profile and settings API. |
| MODIFIED | `server/routes/tripLedger.ts` | Express itemized Trip Ledger API. |
| NEW | `server/smartAssistant.ts` | Partner assistant response logic and safety controls. |
| NEW | `shared/groupFinance.ts` | Shared typed financial participant and write models. |
| NEW | `shared/groupFinanceAnalytics.ts` | Canonical guest-aware group financial analytics. |
| NEW | `shared/groupFinanceImpact.ts` | Read-only participant-level balance impact calculations. |
| NEW | `shared/groupFinanceSettlement.ts` | Canonical settlement and confirmation calculations/types. |
| NEW | `shared/groupFinanceSummary.ts` | Canonical participant-aware balance and expense summaries. |
| NEW | `shared/itemCategory.ts` | Shared item category detection and classification. |
| NEW | `shared/paise.ts` | Integer-paise parsing, validation, and deterministic allocation primitives. |
| MODIFIED | `src/App.tsx` | Integrated application source or configuration required for the corresponding existing feature. |
| MODIFIED | `src/components/analytics/AnalyticsView.tsx` | Group and partner personal analytics UI. |
| NEW | `src/components/analytics/PersonalProgressGraph.tsx` | Group and partner personal analytics UI. |
| MODIFIED | `src/components/assistant/AiHelpAssistant.tsx` | Partner AI Help Assistant UI. |
| MODIFIED | `src/components/auth/AuthBackdropLayout.tsx` | Authentication layout and existing sign-in flows. |
| MODIFIED | `src/components/balances/BalancesView.tsx` | Group balances and settlement UI integrated with guest-aware financial readers. |
| MODIFIED | `src/components/balances/ManualTripBalancesView.tsx` | Partner Manual Trip Balances UI; distinct from the itemized Trip Ledger. |
| MODIFIED | `src/components/balances/TripLedgerView.tsx` | Existing itemized Trip Ledger UI, integrated alongside Manual Trip Balances. |
| MODIFIED | `src/components/charts/FinancialCharts.tsx` | Financial chart components and shared analytics rendering. |
| MODIFIED | `src/components/common/BrandMark.tsx` | Shared branded UI or application error handling. |
| NEW | `src/components/common/ErrorBoundary.tsx` | Shared branded UI or application error handling. |
| MODIFIED | `src/components/dashboard/DashboardView.tsx` | Dashboard financial summary and partner integration. |
| MODIFIED | `src/components/expenses/AddExpenseView.tsx` | Group expense UI integrated with guest participation and canonical APIs. |
| MODIFIED | `src/components/expenses/ExpensesHistoryView.tsx` | Group expense UI integrated with guest participation and canonical APIs. |
| MODIFIED | `src/components/groups/GroupsView.tsx` | Integrated group/member/guest/expense/settlement UI, including WhatsApp/QR-only invitations. |
| MODIFIED | `src/components/groups/GroupWorkspaceView.tsx` | Integrated group/member/guest/expense/settlement UI, including WhatsApp/QR-only invitations. |
| MODIFIED | `src/components/groups/GuestGroupView.tsx` | Integrated group/member/guest/expense/settlement UI, including WhatsApp/QR-only invitations. |
| MODIFIED | `src/components/groups/QrInviteScannerModal.tsx` | Integrated group/member/guest/expense/settlement UI, including WhatsApp/QR-only invitations. |
| MODIFIED | `src/components/landing/LandingPage.tsx` | Landing page and onboarding entry experience. |
| MODIFIED | `src/components/layout/AppShell.tsx` | Navigation and application shell integration for original and partner features. |
| MODIFIED | `src/components/notifications/NotificationsView.tsx` | Partner notifications and activity UI. |
| MODIFIED | `src/components/onboarding/OnboardingTour.tsx` | Partner onboarding tour. |
| MODIFIED | `src/components/personal/PersonalTrackerView.tsx` | Partner Personal Finance Tracker UI. |
| MODIFIED | `src/components/profile/ProfileSettingsView.tsx` | Partner Profile and Settings UI. |
| MODIFIED | `src/components/public/PublicPages.tsx` | Public pages and invite/scanner compatible entry points. |
| MODIFIED | `src/components/settlements/SettlementsView.tsx` | Frontend component integration for the named app feature. |
| MODIFIED | `src/components/three/HeroVaultScene.tsx` | Landing-page visual scene component. |
| MODIFIED | `src/index.css` | Integrated application source or configuration required for the corresponding existing feature. |
| MODIFIED | `src/main.tsx` | Integrated application source or configuration required for the corresponding existing feature. |
| MODIFIED | `src/services/api.ts` | Shared frontend API client contracts for original, partner, and financial features. |
| MODIFIED | `src/types/index.ts` | Integrated application source or configuration required for the corresponding existing feature. |
| MODIFIED | `src/utils/currency.ts` | Frontend utility supporting deterministic financial formatting or partner progress calculations. |
| NEW | `src/utils/idempotency.ts` | Frontend utility supporting deterministic financial formatting or partner progress calculations. |
| NEW | `src/utils/personalProgress.ts` | Frontend utility supporting deterministic financial formatting or partner progress calculations. |
| NEW | `tests/assistant-conversation.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| NEW | `tests/cloudflare-finance-write-control.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| NEW | `tests/cloudflare-group-creation-restriction.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| NEW | `tests/cloudflare-group-finance-backfill.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| NEW | `tests/cloudflare-group-finance-write.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| NEW | `tests/cloudflare-group-finance.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| NEW | `tests/cloudflare-guest-conversion.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| MODIFIED | `tests/cloudflare-invitations.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| MODIFIED | `tests/cloudflare-migrations.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| NEW | `tests/express-group-finance-write.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| NEW | `tests/finance-backfill.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| MODIFIED | `tests/financial.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| NEW | `tests/group-finance-analytics.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| NEW | `tests/group-finance-math.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| NEW | `tests/paise.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| NEW | `tests/personal-assistant.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| NEW | `tests/personal-progress.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| NEW | `tests/round2-fixes.test.ts` | Automated coverage for the named application behavior, migration, permission, concurrency, or financial invariant. |
| MODIFIED | `tsconfig.json` | Build/runtime configuration or lockfile required to support the integrated source and existing deployment architecture. |
| MODIFIED | `vite.config.ts` | Build/runtime configuration or lockfile required to support the integrated source and existing deployment architecture. |
| MODIFIED | `worker.ts` | Backend entry and route dispatch integrating original, partner, and cumulative functionality through existing security layers. |
| MODIFIED | `wrangler.jsonc` | Build/runtime configuration or lockfile required to support the integrated source and existing deployment architecture. |
| NEW | `INTEGRATION_MANIFEST.md` | This file; inventory of every project path in the patch. |
