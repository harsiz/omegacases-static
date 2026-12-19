-- OmegaCases schema for Cloudflare D1.
-- CHECK constraints and triggers are the safety net: a D1 batch is one transaction,
-- so any overdraft or double-processing aborts the whole batch.

CREATE TABLE users (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-a'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))),
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password TEXT NOT NULL,
  profile_picture TEXT,
  balance REAL NOT NULL DEFAULT 0 CHECK (balance >= 0),
  zites_balance REAL NOT NULL DEFAULT 0 CHECK (zites_balance >= 0),
  admin INTEGER NOT NULL DEFAULT 0,
  plus INTEGER NOT NULL DEFAULT 0,
  cases INTEGER NOT NULL DEFAULT 0,
  cases_remaining INTEGER NOT NULL DEFAULT 0 CHECK (cases_remaining >= 0),
  session_token TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX users_session ON users(session_token);

CREATE TABLE items (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  name TEXT NOT NULL,
  image_url TEXT NOT NULL,
  rarity TEXT NOT NULL CHECK (rarity IN ('Common','Uncommon','Rare','Legendary','Omega')),
  likelihood REAL NOT NULL DEFAULT 10 CHECK (likelihood >= 0),
  market_price REAL NOT NULL DEFAULT 0,
  rap REAL NOT NULL DEFAULT 0,
  limited_time INTEGER NOT NULL DEFAULT 0,
  first_unboxed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE inventory (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  obtained_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX inventory_user ON inventory(user_id, obtained_at);
CREATE INDEX inventory_item ON inventory(item_id);

CREATE TABLE listings (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  seller_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  inventory_id TEXT NOT NULL REFERENCES inventory(id) ON DELETE CASCADE,
  price REAL NOT NULL CHECK (price > 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','sold','cancelled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX listings_one_active ON listings(inventory_id) WHERE status = 'active';
CREATE INDEX listings_status ON listings(status, created_at);
CREATE INDEX listings_item ON listings(item_id, status);
CREATE TRIGGER listings_final BEFORE UPDATE OF status ON listings WHEN OLD.status <> 'active'
BEGIN SELECT RAISE(ABORT, 'stale'); END;

CREATE TABLE sales (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  seller_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  buyer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  price REAL NOT NULL,
  sold_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX sales_item ON sales(item_id, sold_at);

CREATE TABLE deposits (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payment_id TEXT UNIQUE,
  order_id TEXT,
  amount_usd REAL NOT NULL,
  crypto TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','failed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TRIGGER deposits_once BEFORE UPDATE OF status ON deposits WHEN OLD.status = 'confirmed'
BEGIN SELECT RAISE(ABORT, 'stale'); END;

CREATE TABLE withdrawals (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount_usd REAL NOT NULL,
  fee_usd REAL NOT NULL DEFAULT 0,
  net_usd REAL NOT NULL,
  crypto TEXT NOT NULL,
  wallet_address TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processed','rejected')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE game_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE messages (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('dm','public')),
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX messages_type ON messages(type, created_at);
CREATE INDEX messages_receiver ON messages(receiver_id, read);
CREATE INDEX messages_sender ON messages(sender_id, created_at);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link TEXT,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX notifications_user ON notifications(user_id, created_at);

CREATE TABLE rolls (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  server_seed TEXT,
  server_seed_hash TEXT,
  client_seed TEXT,
  nonce INTEGER NOT NULL DEFAULT 0,
  float REAL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX rolls_time ON rolls(created_at);

CREATE TABLE battles (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joiner_id TEXT REFERENCES users(id),
  joiner2_id TEXT REFERENCES users(id),
  joiner3_id TEXT REFERENCES users(id),
  case_count INTEGER NOT NULL,
  exclusive INTEGER NOT NULL DEFAULT 0,
  max_players INTEGER NOT NULL DEFAULT 2,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','completed','cancelled')),
  winner_id TEXT REFERENCES users(id),
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX battles_status ON battles(status, created_at);
CREATE TRIGGER battles_final BEFORE UPDATE ON battles WHEN OLD.status <> 'waiting'
BEGIN SELECT RAISE(ABORT, 'stale'); END;
CREATE TRIGGER battles_slot1 BEFORE UPDATE OF joiner_id ON battles WHEN OLD.joiner_id IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'stale'); END;
CREATE TRIGGER battles_slot2 BEFORE UPDATE OF joiner2_id ON battles WHEN OLD.joiner2_id IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'stale'); END;
CREATE TRIGGER battles_slot3 BEFORE UPDATE OF joiner3_id ON battles WHEN OLD.joiner3_id IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'stale'); END;

CREATE TABLE battle_rolls (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  battle_id TEXT NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  round INTEGER NOT NULL,
  roll_index INTEGER NOT NULL,
  rap REAL NOT NULL,
  float REAL NOT NULL,
  server_seed TEXT NOT NULL,
  client_seed TEXT NOT NULL,
  nonce INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX battle_rolls_battle ON battle_rolls(battle_id, roll_index);

CREATE TABLE trades (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_balance REAL NOT NULL DEFAULT 0 CHECK (sender_balance >= 0),
  receiver_balance REAL NOT NULL DEFAULT 0 CHECK (receiver_balance >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','cancelled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX trades_sender ON trades(sender_id, created_at);
CREATE INDEX trades_receiver ON trades(receiver_id, created_at);
CREATE TRIGGER trades_final BEFORE UPDATE OF status ON trades WHEN OLD.status <> 'pending'
BEGIN SELECT RAISE(ABORT, 'stale'); END;

CREATE TABLE trade_items (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  trade_id TEXT NOT NULL REFERENCES trades(id) ON DELETE CASCADE,
  inventory_id TEXT NOT NULL REFERENCES inventory(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('sender','receiver'))
);
CREATE INDEX trade_items_trade ON trade_items(trade_id);

CREATE TABLE oauth_apps (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  client_id TEXT NOT NULL UNIQUE,
  client_secret TEXT NOT NULL,
  scopes TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE oauth_tokens (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  app_id TEXT NOT NULL REFERENCES oauth_apps(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL DEFAULT '[]',
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE mining_pools (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  host TEXT NOT NULL,
  port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
  ip_version TEXT NOT NULL DEFAULT 'auto',
  description TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  api_key_hash TEXT NOT NULL,
  api_key_prefix TEXT NOT NULL,
  last_heartbeat_at TEXT,
  uptime_pct_24h REAL NOT NULL DEFAULT 0,
  uptime_pct_7d REAL NOT NULL DEFAULT 0,
  total_shares_reported INTEGER NOT NULL DEFAULT 0,
  blocks_found INTEGER NOT NULL DEFAULT 0,
  member_count INTEGER NOT NULL DEFAULT 0,
  banned_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE mining_pool_members (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  pool_id TEXT NOT NULL REFERENCES mining_pools(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (pool_id, user_id)
);

CREATE TABLE mining_pool_heartbeats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pool_id TEXT NOT NULL REFERENCES mining_pools(id) ON DELETE CASCADE,
  ok INTEGER NOT NULL,
  latency_ms INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX heartbeats_pool ON mining_pool_heartbeats(pool_id, created_at);

CREATE TABLE mining_blocks (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  height INTEGER NOT NULL UNIQUE,
  hash TEXT NOT NULL,
  nonce TEXT NOT NULL,
  miner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  previous_hash TEXT NOT NULL,
  target TEXT NOT NULL,
  reward_zites REAL NOT NULL,
  pool_id TEXT REFERENCES mining_pools(id) ON DELETE SET NULL,
  found_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE mining_pool_shares (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  block_id TEXT NOT NULL REFERENCES mining_blocks(id) ON DELETE CASCADE,
  pool_id TEXT NOT NULL REFERENCES mining_pools(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shares INTEGER NOT NULL CHECK (shares >= 0),
  zites_credited REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX pool_shares_block ON mining_pool_shares(block_id);

CREATE TABLE zites_orders (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('buy','sell')),
  order_type TEXT NOT NULL CHECK (order_type IN ('market','limit')),
  price REAL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  remaining_quantity REAL NOT NULL CHECK (remaining_quantity >= 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','partial','filled','cancelled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX zites_book ON zites_orders(side, status, price);
CREATE INDEX zites_orders_user ON zites_orders(user_id, created_at);
CREATE TRIGGER zites_orders_final BEFORE UPDATE OF remaining_quantity ON zites_orders WHEN OLD.status IN ('filled','cancelled')
BEGIN SELECT RAISE(ABORT, 'stale'); END;

CREATE TABLE zites_trades (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  buy_order_id TEXT NOT NULL REFERENCES zites_orders(id) ON DELETE CASCADE,
  sell_order_id TEXT NOT NULL REFERENCES zites_orders(id) ON DELETE CASCADE,
  buyer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  price REAL NOT NULL,
  quantity REAL NOT NULL,
  executed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX zites_trades_time ON zites_trades(executed_at);

-- Uploaded images (avatars, item art). Kept in D1 so no R2 / credit card is needed.
CREATE TABLE files (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

INSERT INTO game_settings (key, value) VALUES
  ('rarity_price_caps', '{"Common":0.04,"Uncommon":0.1,"Rare":0.4,"Legendary":2,"Omega":800}'),
  ('case_prices', '[{"qty":10,"price":0.39},{"qty":100,"price":2.99},{"qty":1000,"price":9.99}]'),
  ('mining_target', '"00000fffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"'),
  ('mining_last_adj_height', '0'),
  ('zites_last_price', '0.05');

INSERT INTO items (name, image_url, rarity, likelihood, market_price, rap) VALUES
  ('Rusty Blade','https://placehold.co/200x200/cccccc/666666?text=Rusty+Blade','Common',40,0.01,0.01),
  ('Iron Dagger','https://placehold.co/200x200/cccccc/666666?text=Iron+Dagger','Common',30,0.02,0.02),
  ('Shadow Knife','https://placehold.co/200x200/4488ff/ffffff?text=Shadow+Knife','Uncommon',15,0.05,0.05),
  ('Neon Saber','https://placehold.co/200x200/00ccff/ffffff?text=Neon+Saber','Rare',8,0.2,0.2),
  ('Dragon Fang','https://placehold.co/200x200/ffaa00/ffffff?text=Dragon+Fang','Legendary',6,1,1),
  ('Omega Blade','https://placehold.co/200x200/ff2200/ffffff?text=Omega+Blade','Omega',1,25,25);
