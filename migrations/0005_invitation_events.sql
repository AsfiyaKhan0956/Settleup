-- Append-only invitation lifecycle events. This does not alter invitations or memberships.
CREATE TABLE IF NOT EXISTS invitation_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invitation_id INTEGER NOT NULL,
  group_id INTEGER NOT NULL,
  actor_user_id INTEGER,
  guest_member_id INTEGER,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'link_generated', 'whatsapp_share_initiated', 'accepted', 'member_joined'
  )),
  event_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (invitation_id) REFERENCES invitations(id) ON DELETE CASCADE,
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (guest_member_id) REFERENCES guest_members(id) ON DELETE SET NULL,
  CHECK (actor_user_id IS NOT NULL OR guest_member_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_invitation_events_group_time
  ON invitation_events(group_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_invitation_events_invitation_type
  ON invitation_events(invitation_id, event_type, created_at);
