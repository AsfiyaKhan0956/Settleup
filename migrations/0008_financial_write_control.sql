-- Additive, per-group control for coordinated legacy/canonical financial writes.
-- Existing groups deliberately remain legacy unless already mid-backfill/blocked.
CREATE TABLE IF NOT EXISTS group_finance_write_control (
  group_id INTEGER PRIMARY KEY,
  phase TEXT NOT NULL CHECK (phase IN ('legacy','backfill','blocked','canonical')),
  generation INTEGER NOT NULL DEFAULT 0 CHECK (generation >= 0),
  settlement_mode TEXT NOT NULL DEFAULT 'legacy' CHECK (settlement_mode IN ('legacy','dual_write','canonical')),
  balances_ready INTEGER NOT NULL DEFAULT 0 CHECK (balances_ready IN (0,1)),
  block_reason TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (balances_ready=0 OR phase='canonical'),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_gfwc_phase ON group_finance_write_control(phase,group_id);

INSERT OR IGNORE INTO group_finance_write_control(group_id,phase,block_reason)
SELECT g.id,
  CASE s.status WHEN 'running' THEN 'backfill' WHEN 'blocked' THEN 'blocked' ELSE 'legacy' END,
  CASE WHEN s.status='blocked' THEN s.error_code ELSE NULL END
FROM groups g LEFT JOIN group_finance_backfill_state s ON s.group_id=g.id;

CREATE TABLE IF NOT EXISTS group_finance_write_operations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  actor_user_id INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  attempt_token TEXT NOT NULL UNIQUE,
  operation_type TEXT NOT NULL CHECK (operation_type IN
    ('expense_create','expense_edit','expense_archive','settlement_create','settlement_confirm','guest_conversion')),
  target_expense_id INTEGER,
  expected_version INTEGER,
  resulting_expense_id INTEGER,
  result_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(group_id,actor_user_id,idempotency_key),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id,target_expense_id) REFERENCES group_financial_expenses(group_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id,resulting_expense_id) REFERENCES group_financial_expenses(group_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_gfwo_group_created ON group_finance_write_operations(group_id,created_at,id);
CREATE INDEX IF NOT EXISTS idx_gfwo_expense ON group_finance_write_operations(group_id,target_expense_id,id);

CREATE TABLE IF NOT EXISTS group_financial_expense_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  prior_expense_id INTEGER NOT NULL,
  replacement_expense_id INTEGER NOT NULL,
  operation_id INTEGER NOT NULL UNIQUE,
  actor_user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(group_id,prior_expense_id),
  UNIQUE(group_id,replacement_expense_id),
  CHECK(prior_expense_id <> replacement_expense_id),
  FOREIGN KEY(group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY(group_id,prior_expense_id) REFERENCES group_financial_expenses(group_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(group_id,replacement_expense_id) REFERENCES group_financial_expenses(group_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(operation_id) REFERENCES group_finance_write_operations(id) ON DELETE RESTRICT,
  FOREIGN KEY(actor_user_id) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_gffer_replacement ON group_financial_expense_revisions(group_id,replacement_expense_id);
