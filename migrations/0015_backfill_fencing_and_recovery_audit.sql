-- A monotonically increasing generation fences every resumable Worker backfill write.
ALTER TABLE group_finance_backfill_runs ADD COLUMN fencing_generation INTEGER NOT NULL DEFAULT 0
  CHECK (fencing_generation >= 0);

-- Append-only audit of inspection and reviewed recovery decisions. No financial data is stored here.
CREATE TABLE IF NOT EXISTS group_finance_recovery_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  actor_user_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('inspect','fence_abandoned_backfill','mark_uncertain_blocked','block_legacy_writer_group')),
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  inspected_phase TEXT,
  inspected_backfill_generation INTEGER,
  inspected_lease_token_hash TEXT,
  inspected_operation_id INTEGER,
  inspected_writer_actor_user_id INTEGER,
  inspected_writer_operation_type TEXT,
  inspected_writer_started_at TEXT,
  outcome TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (group_id,actor_user_id,idempotency_key),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (inspected_operation_id) REFERENCES group_legacy_financial_operations(id) ON DELETE RESTRICT,
  FOREIGN KEY (inspected_writer_actor_user_id) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_group_finance_recovery_group_time
  ON group_finance_recovery_events(group_id,created_at,id);
