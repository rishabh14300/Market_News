export class Store {
  constructor(db) { this.db = db; }
  async claim(key, chatId, now = Date.now()) {
    const token = crypto.randomUUID();
    await this.db.prepare("INSERT OR IGNORE INTO jobs (key,chat_id,created_at,updated_at) VALUES (?1,?2,?3,?3)").bind(key, chatId == null ? null : String(chatId), now).run();
    const result = await this.db.prepare("UPDATE jobs SET status='processing',lease_until=?1,token=?2,updated_at=?3 WHERE key=?4 AND status!='done' AND lease_until<=?3")
      .bind(now + 15 * 60e3, token, now, key).run();
    if (result.meta.changes) return { token };
    const row = await this.db.prepare("SELECT status FROM jobs WHERE key=?1").bind(key).first();
    return { done: row?.status === "done" };
  }
  async finish(key, token, done) {
    await this.db.prepare("UPDATE jobs SET status=?1,lease_until=0,updated_at=?2 WHERE key=?3 AND token=?4")
      .bind(done ? "done" : "pending", Date.now(), key, token).run();
  }
  async delivery(key) { return this.db.prepare("SELECT * FROM deliveries WHERE key=?1").bind(key).first(); }
  async createDelivery(key, chatId, parts) {
    await this.db.prepare("INSERT OR IGNORE INTO deliveries (key,chat_id,parts,created_at) VALUES (?1,?2,?3,?4)")
      .bind(key, String(chatId), JSON.stringify(parts), Date.now()).run();
    return this.delivery(key);
  }
  async advance(key, cursor, complete) {
    await this.db.prepare("UPDATE deliveries SET cursor=?1,sent_at=?2 WHERE key=?3")
      .bind(cursor, complete ? Date.now() : null, key).run();
  }
  async get(key) {
    const row = await this.db.prepare("SELECT value FROM cache WHERE key=?1 AND expires_at>?2").bind(key, Date.now()).first();
    return row ? JSON.parse(row.value) : null;
  }
  async put(key, value, ttlSeconds) {
    await this.db.prepare("INSERT INTO cache (key,value,expires_at) VALUES (?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value=excluded.value,expires_at=excluded.expires_at")
      .bind(key, JSON.stringify(value), Date.now() + ttlSeconds * 1000).run();
  }
  async allow(chatId) {
    const bucket = Math.floor(Date.now() / 60000);
    const row = await this.db.prepare("INSERT INTO rate_limits (chat_id,bucket,count) VALUES (?1,?2,1) ON CONFLICT(chat_id,bucket) DO UPDATE SET count=count+1 RETURNING count")
      .bind(String(chatId), bucket).first();
    return row.count;
  }
  // --- Per-user price alerts (one-shot: switched off once triggered; expire after 30 days) ---
  async addAlert({ chatId, symbol, providerSymbol, name, kind, direction, target, setPrice }) {
    const row = await this.db.prepare("INSERT INTO price_alerts (chat_id,symbol,provider_symbol,name,kind,direction,target,set_price,created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9) RETURNING id")
      .bind(String(chatId), symbol, providerSymbol, name, kind || null, direction, target, setPrice ?? null, Date.now()).first();
    return row.id;
  }
  async listAlerts(chatId) {
    return (await this.db.prepare("SELECT * FROM price_alerts WHERE chat_id=?1 AND fired_at IS NULL ORDER BY id").bind(String(chatId)).all()).results;
  }
  async deleteAlert(chatId, id) {
    return (await this.db.prepare("DELETE FROM price_alerts WHERE chat_id=?1 AND id=?2 AND fired_at IS NULL").bind(String(chatId), id).run()).meta.changes;
  }
  async clearAlerts(chatId) {
    return (await this.db.prepare("DELETE FROM price_alerts WHERE chat_id=?1 AND fired_at IS NULL").bind(String(chatId)).run()).meta.changes;
  }
  async activeAlerts(limit = 500) {
    return (await this.db.prepare("SELECT * FROM price_alerts WHERE fired_at IS NULL ORDER BY id LIMIT ?1").bind(limit).all()).results;
  }
  async markAlertFired(id) {
    await this.db.prepare("UPDATE price_alerts SET fired_at=?1 WHERE id=?2 AND fired_at IS NULL").bind(Date.now(), id).run();
  }
  async prune() {
    const cutoff = Date.now() - 7 * 24 * 3600e3;
    await this.db.batch([
      this.db.prepare("DELETE FROM price_alerts WHERE (fired_at IS NOT NULL AND fired_at<?1) OR created_at<?2").bind(cutoff, Date.now() - 30 * 24 * 3600e3),
      this.db.prepare("DELETE FROM jobs WHERE updated_at<?1").bind(cutoff),
      this.db.prepare("DELETE FROM deliveries WHERE created_at<?1").bind(cutoff),
      this.db.prepare("DELETE FROM cache WHERE expires_at<?1").bind(Date.now()),
      this.db.prepare("DELETE FROM rate_limits WHERE bucket<?1").bind(Math.floor(Date.now() / 60000) - 60),
    ]);
  }
}
