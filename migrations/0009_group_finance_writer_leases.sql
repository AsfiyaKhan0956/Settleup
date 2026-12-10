-- A non-expiring per-group lease fences multi-statement Worker legacy writes
-- against backfill start. Failed/abandoned leases require reviewed recovery.
CREATE TABLE IF NOT EXISTS group_finance_writer_leases (
  group_id INTEGER PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  actor_user_id INTEGER NOT NULL,
  operation_type TEXT NOT NULL CHECK (operation_type IN
    ('expense_create','expense_edit','expense_archive','settlement_create','settlement_confirm','guest_conversion')),
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_gfwl_actor_time ON group_finance_writer_leases(actor_user_id,started_at);
