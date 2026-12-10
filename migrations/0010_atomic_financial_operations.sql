-- Additive idempotency and soft-archive support for atomic legacy mutations.
ALTER TABLE expense_items ADD COLUMN client_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS ux_expense_items_client_key
  ON expense_items(expense_id,client_key) WHERE client_key IS NOT NULL;

ALTER TABLE expenses ADD COLUMN archived_at TEXT;
ALTER TABLE expenses ADD COLUMN archived_by_user_id INTEGER REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE expenses ADD COLUMN archive_reason TEXT;
CREATE INDEX IF NOT EXISTS idx_expenses_group_active_date
  ON expenses(group_id,archived_at,expense_date,id);

CREATE TABLE IF NOT EXISTS group_legacy_financial_operations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  actor_user_id INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  operation_type TEXT NOT NULL CHECK(operation_type IN ('expense_create','expense_edit','expense_archive','settlement_create','settlement_confirm','guest_conversion')),
  target_expense_id INTEGER,
  planned_expense_id INTEGER,
  planned_settlement_id INTEGER,
  result_expense_id INTEGER,
  result_settlement_id INTEGER,
  result_json TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT(datetime('now')),
  UNIQUE(group_id,actor_user_id,idempotency_key),
  FOREIGN KEY(group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY(actor_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY(target_expense_id) REFERENCES expenses(id) ON DELETE RESTRICT,
  FOREIGN KEY(result_expense_id) REFERENCES expenses(id) ON DELETE RESTRICT,
  FOREIGN KEY(result_settlement_id) REFERENCES settlements(id) ON DELETE RESTRICT,
  CHECK((completed_at IS NULL)=(result_json IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_glfo_group_created ON group_legacy_financial_operations(group_id,created_at,id);
