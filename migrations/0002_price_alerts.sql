CREATE TABLE IF NOT EXISTS price_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, symbol TEXT NOT NULL, provider_symbol TEXT NOT NULL,
  name TEXT NOT NULL, kind TEXT, direction TEXT NOT NULL, target REAL NOT NULL, set_price REAL,
  created_at INTEGER NOT NULL, fired_at INTEGER
);
CREATE INDEX IF NOT EXISTS price_alerts_active ON price_alerts(fired_at, provider_symbol);
CREATE INDEX IF NOT EXISTS price_alerts_chat ON price_alerts(chat_id, fired_at);
