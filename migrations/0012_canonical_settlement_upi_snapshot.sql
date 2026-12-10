-- Preserve the recipient details used to generate a direct, peer-to-peer UPI intent.
-- Existing legacy settlement details remain in their source-preservation table.
ALTER TABLE group_financial_settlements
  ADD COLUMN recipient_name_snapshot TEXT NOT NULL DEFAULT '';
ALTER TABLE group_financial_settlements
  ADD COLUMN recipient_upi_id_snapshot TEXT;
