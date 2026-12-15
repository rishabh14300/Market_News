CREATE TABLE IF NOT EXISTS jobs (
  key TEXT PRIMARY KEY, chat_id TEXT, status TEXT NOT NULL DEFAULT 'pending',
  lease_until INTEGER NOT NULL DEFAULT 0, token TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_updated ON jobs(updated_at);
CREATE TABLE IF NOT EXISTS deliveries (
  key TEXT PRIMARY KEY, chat_id TEXT NOT NULL, parts TEXT NOT NULL, cursor INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, sent_at INTEGER
);
CREATE INDEX IF NOT EXISTS deliveries_created ON deliveries(created_at);
CREATE TABLE IF NOT EXISTS cache (
  key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cache_expiry ON cache(expires_at);
CREATE TABLE IF NOT EXISTS rate_limits (
  chat_id TEXT NOT NULL, bucket INTEGER NOT NULL, count INTEGER NOT NULL,
  PRIMARY KEY(chat_id, bucket)
);
