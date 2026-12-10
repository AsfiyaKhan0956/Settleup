-- Preserve every existing settlement row while assigning durable request keys
-- to newly written legacy settlements.
ALTER TABLE settlements ADD COLUMN idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_settlements_idempotency
  ON settlements(group_id,created_by,idempotency_key)
  WHERE idempotency_key IS NOT NULL;
