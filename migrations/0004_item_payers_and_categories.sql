-- Add item-level payer and category data while preserving every historical expense.
ALTER TABLE expense_items ADD COLUMN category TEXT NOT NULL DEFAULT 'Other';

CREATE TABLE IF NOT EXISTS expense_item_payers (
  item_id INTEGER PRIMARY KEY,
  paid_by_user_id INTEGER NOT NULL,
  FOREIGN KEY (item_id) REFERENCES expense_items(id) ON DELETE CASCADE,
  FOREIGN KEY (paid_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
);

ALTER TABLE trip_ledger_items ADD COLUMN category TEXT NOT NULL DEFAULT 'Other';
ALTER TABLE trip_ledger_items ADD COLUMN paid_by_participant_id INTEGER
  REFERENCES trip_ledger_participants(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_expense_item_payers_user ON expense_item_payers(paid_by_user_id, item_id);
