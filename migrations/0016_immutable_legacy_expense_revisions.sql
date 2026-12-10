-- Historical legacy expense revisions are append-only. New snapshots remain
-- insertable by the expense edit transaction; existing snapshots cannot be
-- rewritten or removed through application routes or direct SQL.
CREATE TRIGGER IF NOT EXISTS trg_legacy_expense_revision_snapshots_no_update
BEFORE UPDATE ON legacy_expense_revision_snapshots
BEGIN
  SELECT RAISE(ABORT, 'historical expense revision snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_legacy_expense_revision_snapshots_no_delete
BEFORE DELETE ON legacy_expense_revision_snapshots
BEGIN
  SELECT RAISE(ABORT, 'historical expense revision snapshots are immutable');
END;
