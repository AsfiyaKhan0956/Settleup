-- Permit historical revision snapshots to be removed only as part of an
-- authenticated, group-scoped deletion transaction.
CREATE TABLE IF NOT EXISTS group_deletion_authorizations (
  group_id INTEGER PRIMARY KEY,
  actor_user_id INTEGER NOT NULL,
  authorized_at TEXT NOT NULL DEFAULT (datetime('now'))
);

DROP TRIGGER IF EXISTS trg_legacy_expense_revision_snapshots_no_delete;
CREATE TRIGGER trg_legacy_expense_revision_snapshots_no_delete
BEFORE DELETE ON legacy_expense_revision_snapshots
WHEN NOT EXISTS (
  SELECT 1 FROM group_deletion_authorizations a WHERE a.group_id = OLD.group_id
)
BEGIN
  SELECT RAISE(ABORT, 'historical expense revision snapshots are immutable outside group deletion');
END;
