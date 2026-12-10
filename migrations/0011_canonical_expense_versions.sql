-- Additive optimistic-concurrency version for canonical expense lifecycle writes.
-- Existing rows are retained and begin at version 1.
ALTER TABLE group_financial_expenses
  ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1);

CREATE INDEX IF NOT EXISTS idx_gfe_group_active_version
  ON group_financial_expenses(group_id, archived_at, version, id);
