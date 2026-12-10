-- Additive support for native-ID legacy Worker writes and recoverable edit history.
-- Existing expenses remain active, retain their IDs, and begin at version 1.
ALTER TABLE expenses ADD COLUMN financial_operation_id INTEGER
  REFERENCES group_legacy_financial_operations(id) ON DELETE RESTRICT;
ALTER TABLE expenses ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1);

CREATE UNIQUE INDEX IF NOT EXISTS ux_expenses_financial_operation
  ON expenses(financial_operation_id) WHERE financial_operation_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS legacy_expense_revision_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  expense_id INTEGER NOT NULL,
  prior_version INTEGER NOT NULL CHECK (prior_version >= 1),
  operation_id INTEGER NOT NULL UNIQUE,
  actor_user_id INTEGER NOT NULL,
  expense_json TEXT NOT NULL CHECK (json_valid(expense_json)),
  children_json TEXT NOT NULL CHECK (json_valid(children_json)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (group_id, expense_id, prior_version),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE RESTRICT,
  FOREIGN KEY (operation_id) REFERENCES group_legacy_financial_operations(id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_legacy_expense_revisions_expense
  ON legacy_expense_revision_snapshots(group_id, expense_id, prior_version);
