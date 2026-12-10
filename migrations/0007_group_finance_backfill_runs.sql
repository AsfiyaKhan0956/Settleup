-- Additive resumable control state for canonical group-finance backfills.
CREATE TABLE IF NOT EXISTS group_finance_backfill_runs (
  group_id INTEGER PRIMARY KEY,
  phase TEXT NOT NULL CHECK (phase IN ('participants','expenses','settlements','reconcile','complete')),
  last_expense_id INTEGER NOT NULL DEFAULT 0 CHECK (last_expense_id >= 0),
  last_settlement_id INTEGER NOT NULL DEFAULT 0 CHECK (last_settlement_id >= 0),
  lease_token TEXT,
  lease_expires_at TEXT,
  started_by_user_id INTEGER,
  last_error_code TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (started_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_gffbr_lease ON group_finance_backfill_runs(lease_expires_at, group_id);

-- Legacy settlements have a UPI URI field that the canonical settlement table
-- intentionally does not reinterpret. Preserve it as source-only metadata.
CREATE TABLE IF NOT EXISTS group_financial_settlement_legacy_details (
  settlement_id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL,
  source_legacy_settlement_id INTEGER NOT NULL UNIQUE,
  source_legacy_upi_uri TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (settlement_id) REFERENCES group_financial_settlements(id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (source_legacy_settlement_id) REFERENCES settlements(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_gfsld_group ON group_financial_settlement_legacy_details(group_id, settlement_id);
