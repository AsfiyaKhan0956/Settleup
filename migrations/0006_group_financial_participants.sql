-- Additive canonical group-finance ledger. Legacy finance tables remain unchanged.
CREATE TABLE IF NOT EXISTS group_financial_participants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  user_id INTEGER,
  guest_member_id INTEGER,
  display_name_snapshot TEXT NOT NULL,
  canonical_participant_id INTEGER,
  identity_retired_at TEXT,
  identity_retirement_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (group_id, id),
  CHECK (user_id IS NOT NULL OR guest_member_id IS NOT NULL OR identity_retired_at IS NOT NULL),
  CHECK (canonical_participant_id IS NULL OR canonical_participant_id <> id),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (guest_member_id) REFERENCES guest_members(id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id, canonical_participant_id)
    REFERENCES group_financial_participants(group_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_gfp_group_user
  ON group_financial_participants(group_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_gfp_group_guest
  ON group_financial_participants(group_id, guest_member_id) WHERE guest_member_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gfp_canonical
  ON group_financial_participants(group_id, canonical_participant_id);

CREATE TABLE IF NOT EXISTS group_financial_expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  paid_by_participant_id INTEGER NOT NULL,
  created_by_user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Other',
  split_method TEXT NOT NULL CHECK (split_method IN ('equal','exact','percentage','shares','itemized')),
  subtotal_paise INTEGER NOT NULL CHECK (subtotal_paise >= 0),
  tax_paise INTEGER NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  tip_paise INTEGER NOT NULL DEFAULT 0 CHECK (tip_paise >= 0),
  discount_paise INTEGER NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  total_paise INTEGER NOT NULL CHECK (total_paise > 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  expense_date TEXT NOT NULL,
  receipt_data_url TEXT,
  source_legacy_expense_id INTEGER UNIQUE,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL DEFAULT '',
  archived_at TEXT,
  archived_by_user_id INTEGER,
  archive_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (group_id, id),
  UNIQUE (group_id, created_by_user_id, idempotency_key),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id, paid_by_participant_id) REFERENCES group_financial_participants(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (archived_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (source_legacy_expense_id) REFERENCES expenses(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_gfe_group_date ON group_financial_expenses(group_id, expense_date, id);
CREATE INDEX IF NOT EXISTS idx_gfe_group_payer ON group_financial_expenses(group_id, paid_by_participant_id);

CREATE TABLE IF NOT EXISTS group_financial_expense_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  expense_id INTEGER NOT NULL,
  source_legacy_item_id INTEGER UNIQUE,
  client_key TEXT,
  name TEXT NOT NULL,
  unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise > 0),
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  total_paise INTEGER NOT NULL CHECK (total_paise > 0),
  category TEXT NOT NULL DEFAULT 'Other',
  UNIQUE (group_id, id),
  FOREIGN KEY (group_id, expense_id) REFERENCES group_financial_expenses(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (source_legacy_item_id) REFERENCES expense_items(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_gfei_expense ON group_financial_expense_items(expense_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_gfei_client_key ON group_financial_expense_items(group_id, expense_id, client_key) WHERE client_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS group_financial_expense_shares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  expense_id INTEGER NOT NULL,
  participant_id INTEGER NOT NULL,
  owed_paise INTEGER NOT NULL CHECK (owed_paise >= 0),
  item_subtotal_paise INTEGER NOT NULL DEFAULT 0,
  shared_charges_paise INTEGER NOT NULL DEFAULT 0,
  share_meta TEXT NOT NULL DEFAULT '',
  source_legacy_split_id INTEGER UNIQUE,
  FOREIGN KEY (group_id, expense_id) REFERENCES group_financial_expenses(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id, participant_id) REFERENCES group_financial_participants(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (source_legacy_split_id) REFERENCES expense_splits(id) ON DELETE RESTRICT,
  UNIQUE (expense_id, participant_id)
);
CREATE INDEX IF NOT EXISTS idx_gfes_participant ON group_financial_expense_shares(participant_id, expense_id);

CREATE TABLE IF NOT EXISTS group_financial_item_consumers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  item_id INTEGER NOT NULL,
  participant_id INTEGER NOT NULL,
  share_weight INTEGER NOT NULL DEFAULT 1 CHECK (share_weight > 0),
  allocated_paise INTEGER CHECK (allocated_paise IS NULL OR allocated_paise >= 0),
  allocation_status TEXT NOT NULL DEFAULT 'recorded' CHECK (allocation_status IN ('recorded','legacy_not_recorded')),
  source_legacy_consumer_id INTEGER UNIQUE,
  FOREIGN KEY (group_id, item_id) REFERENCES group_financial_expense_items(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id, participant_id) REFERENCES group_financial_participants(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (source_legacy_consumer_id) REFERENCES item_consumers(id) ON DELETE RESTRICT,
  UNIQUE (item_id, participant_id),
  CHECK ((allocation_status = 'recorded' AND allocated_paise IS NOT NULL) OR
         (allocation_status = 'legacy_not_recorded' AND allocated_paise IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_gfic_participant ON group_financial_item_consumers(participant_id, item_id);

CREATE TABLE IF NOT EXISTS group_financial_item_payers (
  group_id INTEGER NOT NULL,
  item_id INTEGER PRIMARY KEY,
  payer_participant_id INTEGER NOT NULL,
  source_legacy_item_id INTEGER UNIQUE,
  FOREIGN KEY (group_id, item_id) REFERENCES group_financial_expense_items(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id, payer_participant_id) REFERENCES group_financial_participants(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (source_legacy_item_id) REFERENCES expense_item_payers(item_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_gfip_payer ON group_financial_item_payers(payer_participant_id, item_id);

CREATE TABLE IF NOT EXISTS group_financial_settlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  payer_participant_id INTEGER NOT NULL,
  receiver_participant_id INTEGER NOT NULL,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  payment_method TEXT NOT NULL,
  payment_channel TEXT NOT NULL CHECK (payment_channel IN ('outside_manual','provider_verified')),
  reference_code TEXT NOT NULL DEFAULT '',
  provider_name TEXT,
  provider_transaction_id TEXT UNIQUE,
  evidence_reference TEXT,
  status TEXT NOT NULL DEFAULT 'recorded' CHECK (status IN ('pending','recorded','confirmed')),
  created_by_user_id INTEGER,
  created_by_guest_member_id INTEGER,
  source_legacy_settlement_id INTEGER UNIQUE,
  idempotency_key TEXT NOT NULL,
  confirmed_by_user_id INTEGER,
  confirmed_at TEXT,
  confirmation_method TEXT,
  confirmation_evidence_reference TEXT,
  confirmation_evidence_data_url TEXT,
  notes TEXT NOT NULL DEFAULT '',
  payment_date TEXT NOT NULL DEFAULT (date('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (group_id, created_by_user_id, idempotency_key),
  UNIQUE (group_id, created_by_guest_member_id, idempotency_key),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id, payer_participant_id) REFERENCES group_financial_participants(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id, receiver_participant_id) REFERENCES group_financial_participants(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by_guest_member_id) REFERENCES guest_members(id) ON DELETE RESTRICT,
  FOREIGN KEY (confirmed_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (source_legacy_settlement_id) REFERENCES settlements(id) ON DELETE RESTRICT,
  CHECK (payer_participant_id <> receiver_participant_id),
  CHECK (created_by_user_id IS NOT NULL OR created_by_guest_member_id IS NOT NULL),
  CHECK (NOT (created_by_user_id IS NOT NULL AND created_by_guest_member_id IS NOT NULL)),
  CHECK ((status = 'confirmed' AND
          ((confirmed_by_user_id IS NOT NULL AND confirmed_at IS NOT NULL) OR
           source_legacy_settlement_id IS NOT NULL)) OR status <> 'confirmed'),
  CHECK (payment_channel <> 'provider_verified' OR
         (provider_name IS NOT NULL AND provider_transaction_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_gfs_group_status ON group_financial_settlements(group_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_gfs_payer ON group_financial_settlements(payer_participant_id, group_id);
CREATE INDEX IF NOT EXISTS idx_gfs_receiver ON group_financial_settlements(receiver_participant_id, group_id);

CREATE TABLE IF NOT EXISTS group_financial_settlement_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  settlement_id INTEGER NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('created','outside_payment_reported','recipient_confirmed','admin_evidence_verified','provider_verified','reversed')),
  event_key TEXT NOT NULL UNIQUE,
  actor_user_id INTEGER,
  actor_guest_member_id INTEGER,
  payment_reference TEXT,
  evidence_reference TEXT,
  evidence_data_url TEXT,
  payment_method TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (settlement_id) REFERENCES group_financial_settlements(id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_guest_member_id) REFERENCES guest_members(id) ON DELETE RESTRICT,
  CHECK (actor_user_id IS NOT NULL OR actor_guest_member_id IS NOT NULL),
  CHECK (NOT (actor_user_id IS NOT NULL AND actor_guest_member_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_gfse_settlement_time ON group_financial_settlement_events(settlement_id,created_at,id);
CREATE INDEX IF NOT EXISTS idx_gfse_group_time ON group_financial_settlement_events(group_id,created_at,id);

CREATE TABLE IF NOT EXISTS guest_finance_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guest_member_id INTEGER NOT NULL UNIQUE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  reserved_user_id INTEGER,
  reserved_at TEXT,
  consumed_at TEXT,
  converted_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (guest_member_id) REFERENCES guest_members(id) ON DELETE RESTRICT,
  FOREIGN KEY (reserved_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (converted_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CHECK ((reserved_user_id IS NULL) = (reserved_at IS NULL)),
  CHECK ((consumed_at IS NULL) = (converted_user_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_gfc_expiry ON guest_finance_claims(expires_at, consumed_at);

CREATE TABLE IF NOT EXISTS group_finance_backfill_state (
  group_id INTEGER PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('pending','running','ready','blocked')),
  source_row_count INTEGER NOT NULL DEFAULT 0 CHECK (source_row_count >= 0),
  source_paise_checksum TEXT NOT NULL DEFAULT '',
  completed_at TEXT,
  error_code TEXT,
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_gfbs_status ON group_finance_backfill_state(status, group_id);
