-- buyer protection fee taken on a sale
ALTER TABLE sales ADD COLUMN fee REAL NOT NULL DEFAULT 0;

-- live support chat: one thread per player, answered by any admin
CREATE TABLE support_messages (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_admin INTEGER NOT NULL DEFAULT 0,
  content TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX support_thread ON support_messages(user_id, created_at);
CREATE INDEX support_unread ON support_messages(from_admin, read);
