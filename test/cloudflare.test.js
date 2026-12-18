import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { resolve } from "node:path";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { scheduleAt } from "../src/automation.js";
import { createWorker } from "../src/cloudflare/worker.js";
import { Store } from "../src/cloudflare/store.js";
import { createService, processJob } from "../src/cloudflare/service.js";
import { splitMessage, telegram, TelegramError } from "../src/cloudflare/telegram.js";

const SECRET = "test_" + "x".repeat(40);
// Apply every migration in order, like `wrangler d1 migrations apply`.
async function migrate(db) {
  for (const file of fs.readdirSync("migrations").filter(name => name.endsWith(".sql")).sort()) {
    for (const sql of fs.readFileSync(`migrations/${file}`, "utf8").replace(/^\uFEFF/, "").split(";").filter(value => value.trim())) await db.prepare(sql).run();
  }
}
const update = (id = 1, text = "hi", chatId = 42) => ({ update_id: id, message: { chat: { id: chatId, type: "private" }, text } });
const request = (body, secret = SECRET, headers = {}) => new Request("https://example.com/telegram/webhook", { method: "POST", headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

test("webhook verifies secret and schema and only acknowledges durable enqueue", async () => {
  const jobs = [], worker = createWorker();
  const env = { TELEGRAM_WEBHOOK_SECRET: SECRET, JOBS: { send: async job => jobs.push(job) } };
  assert.equal((await worker.fetch(request(update(), "bad"), env)).status, 401);
  assert.equal((await worker.fetch(request(update(), "é".repeat(SECRET.length)), env)).status, 401);
  assert.equal((await worker.fetch(request("{"), env)).status, 400);
  assert.equal((await worker.fetch(request({}, SECRET, { "Content-Type": "text/plain" }), env)).status, 415);
  assert.equal((await worker.fetch(request("x".repeat(17000)), env)).status, 413);
  assert.equal((await worker.fetch(request(update()), env)).status, 200);
  assert.deepEqual(jobs, [{ kind: "update", id: 1, chatId: 42, text: "hi" }]);
  const group = update(2); group.message.chat.type = "group";
  await worker.fetch(request(group), env); assert.equal(jobs.length, 1);
  env.JOBS.send = async () => { throw new Error("queue unavailable"); };
  assert.equal((await worker.fetch(request(update()), env)).status, 503);
});

test("queue retries transient errors with bounded backoff and acknowledges success", async () => {
  let ack = 0, retry;
  const worker = createWorker(async job => { if (job.fail) throw Object.assign(new Error("timeout"), { retryAfter: 99999 }); });
  const message = fail => ({ body: { fail }, ack: () => ack++, retry: options => { retry = options; } });
  await worker.queue({ messages: [message(true), message(false)] }, {});
  assert.equal(ack, 1); assert.equal(retry.delaySeconds, 3600);
});

test("Telegram splitter preserves long lines and surrogate pairs; API errors never expose token", async () => {
  const text = "🙂".repeat(3000) + "a".repeat(5000);
  const parts = splitMessage(text);
  assert.equal(parts.join(""), text); assert.ok(parts.every(part => part.length <= 3800));
  await assert.rejects(telegram({ TELEGRAM_BOT_TOKEN: "never-log-me" }, "sendMessage", {}, async () => { throw new Error("https://api.telegram.org/botnever-log-me"); }), error => !error.message.includes("never-log-me"));
  await assert.rejects(telegram({ TELEGRAM_BOT_TOKEN: "test" }, "sendMessage", {}, async () => Response.json({ ok: false, error_code: 429, parameters: { retry_after: 12 } }, { status: 429 })), error => error.retryAfter === 12 && !error.permanent);
});

let mf, store;
before(async () => {
  mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: 'export default { fetch() { return new Response("ok"); } }', compatibilityDate: "2026-12-15", d1Databases: ["DB"] }));
  const db = await mf.getD1Database("DB");
  await migrate(db);
  store = new Store(db);
});
after(async () => { await mf?.dispose(); });

test("D1 atomic claims reject overlap, replay done jobs and release failed jobs", async () => {
  const [a, b] = await Promise.all([store.claim("atomic", 42), store.claim("atomic", 42)]);
  const winner = a.token ? a : b;
  assert.equal([a, b].filter(value => value.token).length, 1);
  await store.finish("atomic", winner.token, false);
  const retry = await store.claim("atomic", 42); assert.ok(retry.token);
  await store.finish("atomic", retry.token, true);
  assert.equal((await store.claim("atomic", 42)).done, true);
});

test("partial delivery resumes at the failed part instead of resending recorded parts", async () => {
  const sent = [];
  const env = {};
  const first = createService(env, { store, telegram: async (method, payload) => { if (sent.length === 1) throw new TelegramError(429); sent.push(payload.text); } });
  await assert.rejects(first.send("parts", 42, async () => "a".repeat(8000)));
  assert.equal((await store.delivery("parts")).cursor, 1);
  const retry = createService(env, { store, telegram: async (method, payload) => sent.push(payload.text) });
  await retry.send("parts", 42, async () => assert.fail("Persisted output must be reused"));
  assert.equal(sent.join(""), "a".repeat(8000));
  await retry.send("parts", 42, async () => assert.fail("Already sent"));
  assert.equal(sent.length, 3);
});

test("greeting gets a menu immediately and queues both due briefs once per update", async () => {
  const sent = [], jobs = [];
  const env = { JOBS: { send: async job => jobs.push(job) } };
  const overrides = { store, now: () => new Date("2026-12-15T21:05:00+05:30"), telegram: async (method, payload) => sent.push(payload) };
  await processJob({ kind: "update", id: 100, chatId: 100, text: "hi" }, env, overrides);
  await processJob({ kind: "update", id: 100, chatId: 100, text: "hi" }, env, overrides);
  assert.equal(sent.length, 1); assert.ok(sent[0].reply_markup.keyboard);
  assert.deepEqual(jobs.map(job => job.edition), ["morning", "evening"]);
  assert.ok(jobs.every(job => job.chatId === 100));
});

test("blocked Telegram user is terminal; transient failure remains retryable", async () => {
  const env = {};
  await processJob({ kind: "update", id: 101, chatId: 101, text: "/help" }, env, { store, telegram: async () => { throw new TelegramError(403); } });
  assert.equal((await store.claim("update:101", 101)).done, true);
  await assert.rejects(processJob({ kind: "update", id: 102, chatId: 102, text: "/help" }, env, { store, telegram: async () => { throw new TelegramError(429, 10); } }));
  assert.ok((await store.claim("update:102", 102)).token);
});

test("per-chat rate limit caps provider work without blocking other chats", async () => {
  const replies = [], options = { store, telegram: async (method, payload) => replies.push(payload) };
  for (let i = 0; i < 8; i++) await processJob({ kind: "update", id: 200 + i, chatId: 200, text: "/help" }, {}, options);
  await processJob({ kind: "update", id: 210, chatId: 201, text: "/help" }, {}, options);
  assert.equal(replies.length, 8); assert.match(replies[6].text, /wait a minute/); assert.equal(replies[7].chat_id, 201);
});

test("Worker bundle executes authenticated webhook, D1 and queue delivery in workerd", async () => {
  const sent = [];
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true, scriptPath: resolve(".worker-build/worker.js"), compatibilityDate: "2026-12-15",
    d1Databases: ["DB"], queueProducers: { JOBS: "jobs" }, queueConsumers: { jobs: { maxBatchSize: 1, maxBatchTimeout: 0 } },
    bindings: { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_WEBHOOK_SECRET: SECRET, BROADCASTS_ENABLED: "false" },
    outboundService: async req => {
      if (new URL(req.url).hostname === "api.telegram.org") { sent.push(await req.json()); return Response.json({ ok: true, result: { message_id: 1 } }); }
      return new Response("Unexpected provider call", { status: 500 });
    },
  }));
  try {
    const db = await runtime.getD1Database("DB");
    await migrate(db);
    assert.equal((await runtime.dispatchFetch("https://example.com/health")).status, 200);
    const call = () => runtime.dispatchFetch("https://example.com/telegram/webhook", { method: "POST", headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": SECRET }, body: JSON.stringify(update(500, "/help")) });
    assert.equal((await call()).status, 200);
    for (let i = 0; i < 100; i++) {
      if ((await db.prepare("SELECT status FROM jobs WHERE key='update:500'").first())?.status === "done") break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(sent.length, 1); assert.match(sent[0].text, /What I can do/);
    await call(); await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(sent.length, 1);
    // Exercise welcome -> queue -> due briefs with real D1 and no provider network.
    await db.prepare("INSERT INTO cache (key,value,expires_at) VALUES ('news:v1','{}',?1)").bind(Date.now() + 600000).run();
    await db.prepare("INSERT INTO cache (key,value,expires_at) VALUES ('prices:v1','[]',?1)").bind(Date.now() + 600000).run();
    const due = scheduleAt().due.length;
    await runtime.dispatchFetch("https://example.com/telegram/webhook", { method: "POST", headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": SECRET }, body: JSON.stringify(update(501, "/start", 87)) });
    for (let i = 0; i < 100; i++) {
      const rows = await db.prepare("SELECT COUNT(*) AS count FROM jobs WHERE chat_id='87' AND status='done'").first();
      const deliveries = await db.prepare("SELECT COUNT(*) AS count FROM deliveries WHERE chat_id='87' AND sent_at IS NOT NULL").first();
      if (rows.count === 1 && deliveries.count === 1 + due) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const personal = sent.filter(payload => payload.chat_id === 87);
    assert.equal(personal.length, 1 + due); assert.ok(personal[0].reply_markup.keyboard);
  } finally { await runtime.dispose(); }
});


test("persistent per-person daily brief jobs skip duplicates and keep recipients separate", async () => {
  const sent = [], options = { store, now: () => new Date("2026-12-15T21:05:00+05:30"),
    telegram: async (method, payload) => sent.push(payload), providers: { fetchNews: async () => ({}), fetchPrices: async () => [] } };
  const job = { kind: "digest", date: "2026-12-15", edition: "morning", chatId: 700 };
  await processJob(job, {}, options); await processJob(job, {}, options);
  await processJob({ ...job, chatId: 701 }, {}, options);
  await processJob({ ...job, edition: "evening" }, {}, options);
  assert.deepEqual(sent.map(payload => payload.chat_id), [700, 701, 700]);
  assert.match(sent[0].text, /MORNING/); assert.match(sent[2].text, /EVENING/);
});

test("scheduled ticks queue price-alert and breaking-news checks, never a trends broadcast", async () => {
  const jobs = [], sent = [];
  // 08:00 IST: no brief is due yet, so the only queued job should be the alert check.
  const options = { store, now: () => new Date("2026-12-15T08:00:00+05:30"), telegram: async (method, payload) => sent.push(payload), providers: { fetchNews: async () => ({}) } };
  await processJob({ kind: "tick", at: Date.now() }, { BROADCASTS_ENABLED: "true", TELEGRAM_CHAT_ID: "42", JOBS: { send: async job => jobs.push(job) } }, options);
  assert.deepEqual(jobs.map(job => job.kind), ["price-alerts", "alert", "movers"]);
  // A "trends" job queued before this change must be dropped, not sent.
  await processJob({ kind: "trends", at: Date.now(), chatId: 800 }, { BROADCASTS_ENABLED: "true" }, options);
  assert.equal(sent.length, 0);
});

test("/stock adds a bull vs bear debate, reuses it within the hour, and degrades gracefully", async () => {
  const sent = [];
  let debates = 0;
  const quote = stock => ({ ...stock, providerSymbol: `${stock.symbol}.NS`, kind: "stock", name: stock.name || stock.symbol, price: 1000, marketTime: Date.now(), reference: null });
  const options = (writeStockDebate) => ({ store, telegram: async (method, payload) => sent.push(payload),
    providers: { fetchNews: async () => ({}), fetchStock: async stock => quote(stock), writeStockDebate } });
  const debate = async ({ report }) => { debates++; assert.match(report, /💰 Price:/); return "⚔️ Bull vs Bear\n🐂 up\n🐻 down\n⚖️ Verdict: Neutral"; };

  await processJob({ kind: "update", id: 900, chatId: 900, text: "HDFC" }, { GROQ_API_KEY: "test" }, options(debate));
  // A natural question with a typo hits the same stock and reuses the cached debate.
  await processJob({ kind: "update", id: 901, chatId: 901, text: "when to buy hdfc bnak?" }, { GROQ_API_KEY: "test" }, options(debate));
  assert.equal(debates, 1, "second request in the same hour reuses the cached debate");
  assert.match(sent[0].text, /HDFC/); assert.match(sent[0].text, /Bull vs Bear/); assert.match(sent[1].text, /Bull vs Bear/);

  await processJob({ kind: "update", id: 902, chatId: 902, text: "Infosys" }, { GROQ_API_KEY: "test" }, options(async () => { throw new Error("Groq down"); }));
  assert.match(sent[2].text, /💰 Price:/); assert.match(sent[2].text, /debate is unavailable/);

  await processJob({ kind: "update", id: 903, chatId: 903, text: "Infosys" }, {}, options(async () => assert.fail("no AI key: no debate")));
  assert.doesNotMatch(sent[3].text, /Bull vs Bear|debate/);
});

test("old scheduled ticks are discarded instead of broadcasting an overdue backlog", async () => {
  const jobs = [];
  await processJob({ kind: "tick", at: Date.now() - 3600e3 }, { BROADCASTS_ENABLED: "true", TELEGRAM_CHAT_ID: "42", JOBS: { send: async job => jobs.push(job) } }, { store });
  assert.equal(jobs.length, 0);
});

// ---------------- Price alerts ----------------
const MARKET_OPEN = new Date("2026-12-16T11:00:00+05:30"); // Wednesday, market hours
const alertOptions = (sent, price, overrides = {}) => ({
  store, now: () => overrides.now || MARKET_OPEN, telegram: overrides.telegram || (async (method, payload) => sent.push(payload)),
  providers: { fetchNews: async () => ({}), fetchStock: async stock => ({ ...stock, providerSymbol: stock.providerSymbol || `${stock.symbol}.NS`, kind: stock.kind || "stock", name: stock.name, price: typeof price === "function" ? price() : price, marketTime: (overrides.now || MARKET_OPEN).getTime() - 60e3, reference: null }) },
});
let alertUpdate = 5000;
const say = (chatId, text, options) => processJob({ kind: "update", id: alertUpdate++, chatId, text }, {}, options);

test("price alerts: set, list, delete and clear only touch the sender's own alerts", async () => {
  const sent = [], options = alertOptions(sent, 1244);
  await say(7001, "alert reliance above 1300", options);
  assert.match(sent.at(-1).text, /Alert #\d+ set/); assert.match(sent.at(-1).text, /above ₹1,300/); assert.match(sent.at(-1).text, /Now: ₹1,244/);
  await say(7001, "alert me when reliance falls below ₹1,200", options);
  await say(7002, "alert reliance above 1250", options); // another user
  await say(7001, "/alerts", options);
  const list = sent.at(-1).text;
  assert.match(list, /Reliance Industries above ₹1,300/); assert.match(list, /Reliance Industries below ₹1,200/); assert.doesNotMatch(list, /1,250/);
  const [first] = await store.listAlerts(7001);
  await say(7002, `/delalert ${first.id}`, options); // cannot delete someone else's alert
  assert.match(sent.at(-1).text, /No active alert/);
  await say(7001, `/delalert ${first.id}`, options);
  assert.match(sent.at(-1).text, new RegExp(`Deleted alert #${first.id}`));
  await say(7001, "/alert clear", options);
  assert.match(sent.at(-1).text, /Deleted 1 alert/);
  assert.equal((await store.listAlerts(7001)).length, 0); assert.equal((await store.listAlerts(7002)).length, 1);
  await store.clearAlerts(7002);
});

test("price alerts: refuses levels already crossed, far-away levels, unknown stocks and more than 10", async () => {
  const sent = [], options = alertOptions(sent, 1244);
  await say(7003, "alert reliance above 1200", options);
  assert.match(sent.at(-1).text, /already above ₹1,200 \(now ₹1,244\)/);
  await say(7003, "alert reliance above 5000", options);
  assert.match(sent.at(-1).text, /very far from the current price/);
  await say(7003, "alert blahblah above 10", options);
  assert.match(sent.at(-1).text, /couldn't find/);
  await say(7003, "/alert", options);
  assert.match(sent.at(-1).text, /alert RELIANCE above 1300/);
  for (let i = 0; i < 10; i++) await store.addAlert({ chatId: 7003, symbol: "RELIANCE", providerSymbol: "RELIANCE.NS", name: "Reliance", direction: "above", target: 1300 + i, setPrice: 1244 });
  const before = sent.length;
  await processJob({ kind: "update", id: alertUpdate++, chatId: 7003, text: "alert tcs above 9999" }, {}, alertOptions(sent, 9000));
  assert.match(sent.at(-1).text, /already have 10 alerts/); assert.equal(sent.length, before + 1);
  await store.clearAlerts(7003);
});

test("price alerts: checker fires once per crossed alert, only in market hours and only on fresh prices", async () => {
  const sent = [];
  let price = 1244;
  await say(7010, "alert reliance above 1300", alertOptions(sent, 1244));
  await say(7011, "alert reliance below 1200", alertOptions(sent, 1244));
  sent.length = 0;
  const run = async (opts) => {
    await store.put("quote:RELIANCE.NS", null, 0); // each run sees the new test price, not the 30s cache
    await processJob({ kind: "price-alerts", at: Date.now() + Math.random() }, {}, opts);
  };

  await run(alertOptions(sent, () => price)); // nothing crossed
  assert.equal(sent.length, 0);
  price = 1305;
  await run(alertOptions(sent, () => price, { now: new Date("2026-12-16T18:00:00+05:30") })); // after market hours
  assert.equal(sent.length, 0, "no checks outside market hours");
  await run(alertOptions(sent, () => price, { now: new Date("2026-12-19T11:00:00+05:30") })); // Saturday
  assert.equal(sent.length, 0, "no checks on weekends");
  await run(alertOptions(sent, () => price));
  assert.equal(sent.length, 1); assert.equal(sent[0].chat_id, 7010);
  assert.match(sent[0].text, /Price alert/); assert.match(sent[0].text, /now ₹1,305, above your level ₹1,300/);
  await run(alertOptions(sent, () => price));
  assert.equal(sent.length, 1, "an alert fires only once");
  assert.equal((await store.listAlerts(7010)).length, 0); assert.equal((await store.listAlerts(7011)).length, 1);
  await store.clearAlerts(7011);
});

test("price alerts: stale quotes never fire and a blocked user does not stop other alerts", async () => {
  const sent = [];
  await say(7020, "alert reliance above 1300", alertOptions(sent, 1244));
  await say(7021, "alert reliance above 1290", alertOptions(sent, 1244));
  sent.length = 0;
  await store.put("quote:RELIANCE.NS", null, 0);
  const stale = alertOptions(sent, 1305);
  stale.providers.fetchStock = async stock => ({ ...stock, providerSymbol: "RELIANCE.NS", kind: "stock", name: "Reliance", price: 1305, marketTime: MARKET_OPEN.getTime() - 2 * 3600e3, reference: null });
  await processJob({ kind: "price-alerts", at: Date.now() + 1 }, {}, stale);
  assert.equal(sent.length, 0, "2-hour-old price must not trigger");
  await store.put("quote:RELIANCE.NS", null, 0); // drop cached stale quote
  const blocked = alertOptions(sent, 1305, { telegram: async (method, payload) => { if (payload.chat_id === 7020) throw new TelegramError(403); sent.push(payload); } });
  await processJob({ kind: "price-alerts", at: Date.now() + 2 }, {}, blocked);
  assert.deepEqual(sent.map(p => p.chat_id), [7021]);
  assert.equal((await store.listAlerts(7020)).length, 0, "blocked user's alert is switched off, not retried forever");
});

// ---------------- F&O movers ----------------
test("movers: a big F&O move is sent once with the news that explains it; quiet stocks and repeats are not", async () => {
  const { STOCKS } = await import("../src/market.js");
  const zydus = STOCKS.find(s => s.symbol === "ZYDUSLIFE"), tcs = STOCKS.find(s => s.symbol === "TCS");
  const at = new Date("2026-12-16T14:00:00+05:30"), t = at.getTime();
  await store.put(`alerts:${scheduleAt(at).date}`, null, 0);
  await store.put("news:v1", null, 0);
  const sent = [];
  let zydusPct = 6.41, searches = 0;
  const headline = (title, minutesAgo, source = "Business Standard") => ({ category: "india", source, title, summary: "", published: new Date(t - minutesAgo * 60e3).toISOString() });
  const options = {
    store, now: () => at, telegram: async (method, payload) => sent.push(payload),
    providers: {
      fetchNews: async () => ({ india: [
        headline("Zydus Lifesciences surges 8% on huge volumes; here's why", 120),
        headline("Zydus Lifesciences receives USFDA EIR for Ahmedabad plant", 300, "ET"),
        headline("BEL bags orders worth Rs 572 crore", 20, "Moneycontrol"),
        headline("Stocks to watch today: Infosys, Wipro", 10),
      ] }),
      fetchMoves: async () => [
        { stock: zydus, price: 1333.5, changePct: zydusPct, time: t - 60e3 },
        { stock: tcs, price: 4000, changePct: 1.2, time: t - 60e3 },
      ],
      searchNews: async () => { searches++; return []; },
      fetchStock: async () => ({ indicators: { volumeRatio: 4.6 } }),
    },
  };
  const run = () => processJob({ kind: "movers", at: Date.now() + Math.random(), chatId: 99 }, { BROADCASTS_ENABLED: "true" }, options);
  await run();
  assert.equal(sent.length, 1);
  const text = sent[0].text;
  assert.match(text, /🚀 Big F&O mover\n/);
  assert.match(text, /📈 Zydus Lifesciences \+6\.4% \(₹1,333\.5\) · volume 4\.6× normal/);
  assert.match(text, /📰 Zydus Lifesciences surges 8%/);
  assert.match(text, /USFDA EIR/);
  assert.match(text, /• Bharat Electronics: BEL bags orders worth Rs 572 crore \(Moneycontrol\)/, "important stock news without a big move is included");
  assert.doesNotMatch(text, /TCS|Stocks to watch/);
  assert.equal(searches, 0, "no extra search when our feeds already explain the move");
  await run();
  assert.equal(sent.length, 1, "same move and news are not repeated");
  zydusPct = 10.4;
  await run();
  assert.equal(sent.length, 2, "a move that doubles is sent again");
  assert.match(sent[1].text, /\+10\.4%/); assert.doesNotMatch(sent[1].text, /Bharat Electronics/);
});

test("movers: searches the stock's own news when feeds have none, admits when nothing is found, and respects market hours and the daily cap", async () => {
  const { STOCKS } = await import("../src/market.js");
  const sail = STOCKS.find(s => s.symbol === "SAIL"), infy = STOCKS.find(s => s.symbol === "INFY");
  const at = new Date("2026-12-15T11:00:00+05:30"), t = at.getTime(), date = scheduleAt(at).date;
  await store.put(`alerts:${date}`, null, 0);
  await store.put("news:v1", null, 0);
  const sent = [];
  const opts = (now, moves, search) => ({
    store, now: () => now, telegram: async (method, payload) => sent.push(payload),
    providers: { fetchNews: async () => ({}), fetchMoves: async () => moves, searchNews: search, fetchStock: async () => { throw new Error("down"); } },
  });
  const moves = [{ stock: sail, price: 120, changePct: -7.2, time: t - 60e3 }, { stock: infy, price: 1500, changePct: 5.5, time: t - 60e3 }];
  const search = async query => query.includes("Infosys") ? [{ title: "Infosys shares jump 5% after large US deal win", source: "Mint", published: new Date(t - 30 * 60e3) }] : [];
  await processJob({ kind: "movers", at: Date.now() + 1, chatId: 99 }, { BROADCASTS_ENABLED: "true" }, opts(new Date("2026-12-15T18:00:00+05:30"), moves, search));
  assert.equal(sent.length, 0, "not after market hours");
  await processJob({ kind: "movers", at: Date.now() + 2, chatId: 99 }, { BROADCASTS_ENABLED: "true" }, opts(at, [{ ...moves[0], time: t - 3 * 3600e3 }], search));
  assert.equal(sent.length, 0, "stale quotes (e.g. exchange holiday) are ignored");
  await processJob({ kind: "movers", at: Date.now() + 3, chatId: 99 }, { BROADCASTS_ENABLED: "true" }, opts(at, moves, search));
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /🚀 Big F&O movers/);
  assert.match(sent[0].text, /📉 SAIL −7\.2% \(₹120\)\nNo news found yet/);
  assert.match(sent[0].text, /📈 Infosys \+5\.5% \(₹1,500\)\n📰 Infosys shares jump 5% after large US deal win \(Mint\)/);
  assert.ok(sent[0].text.indexOf("SAIL") < sent[0].text.indexOf("Infosys"), "biggest move first");
  // Daily cap is shared with the market alerts.
  await store.put(`alerts:${date}`, { sentKeys: {}, moves: {}, count: 8 }, 3600);
  await processJob({ kind: "movers", at: Date.now() + 4, chatId: 99 }, { BROADCASTS_ENABLED: "true" }, opts(at, [{ stock: sail, price: 105, changePct: -12, time: t - 60e3 }], search));
  assert.equal(sent.length, 1, "no mover alerts once 8 alerts went out today");
  await store.put(`alerts:${date}`, null, 0);
});

test("channel: /start and /help show the channel link only when a valid one is set; evening brief includes today's movers", async () => {
  const sent = [];
  const options = { store, now: () => new Date("2026-12-16T19:30:00+05:30"), telegram: async (method, payload) => sent.push(payload), providers: { fetchNews: async () => ({}) } };
  await processJob({ kind: "update", id: 9101, chatId: 7100, text: "/help" }, { CHANNEL_LINK: "https://t.me/market_news_india" }, options);
  assert.match(sent.at(-1).text, /join https:\/\/t\.me\/market_news_india$/);
  await processJob({ kind: "update", id: 9102, chatId: 7101, text: "/help" }, { CHANNEL_LINK: "javascript:alert(1)" }, options);
  assert.doesNotMatch(sent.at(-1).text, /join/);
  // Evening brief reads the moves saved by the market-hours scan.
  const date = scheduleAt(new Date("2026-12-16T19:30:00+05:30")).date;
  await store.put(`day-moves:${date}`, [{ symbol: "ZYDUSLIFE", name: "Zydus Lifesciences", price: 1333.5, changePct: 6.41 }, { symbol: "PATANJALI", name: "Patanjali Foods", price: 313, changePct: -5.15 }], 3600);
  const brief = { ...options, providers: { fetchNews: async () => ({}), fetchPrices: async () => [] } };
  await processJob({ kind: "digest", date, edition: "evening", chatId: -1001234567890 }, {}, brief);
  const text = sent.filter(p => p.chat_id === -1001234567890).map(p => p.text).join("\n");
  assert.match(text, /EVENING MARKET BRIEF/);
  assert.match(text, /🏆 TODAY'S F&O MOVERS\n📈 Top gainers\n• Zydus Lifesciences \+6\.4%[\s\S]*📉 Top losers\n• Patanjali Foods −5\.2%/);
});

test("movers scan saves today's moves for the evening brief even after the daily alert cap", async () => {
  const { STOCKS } = await import("../src/market.js");
  const at = new Date("2026-12-14T15:30:00+05:30"), t = at.getTime(), date = scheduleAt(at).date;
  await store.put(`alerts:${date}`, { sentKeys: {}, moves: {}, count: 8 }, 3600);
  const moves = STOCKS.slice(0, 60).map((stock, i) => ({ stock, price: 100 + i, changePct: i / 10, time: t - 60e3 }));
  await processJob({ kind: "movers", at: Date.now() + 7, chatId: 99 }, { BROADCASTS_ENABLED: "true" }, { store, now: () => at, telegram: async () => { throw new Error("must not send"); }, providers: { fetchNews: async () => ({}), fetchMoves: async () => moves } });
  const saved = await store.get(`day-moves:${date}`);
  assert.equal(saved.length, 60);
  assert.deepEqual(Object.keys(saved[0]).sort(), ["changePct", "name", "price", "symbol"]);
  await store.put(`alerts:${date}`, null, 0);
});

test("movers: a move sent without news gets a follow-up once the reason is published; morning brief lists pre-open stock news", async () => {
  const { STOCKS } = await import("../src/market.js");
  const bse = STOCKS.find(s => s.symbol === "BSE");
  const date = scheduleAt(new Date("2026-12-18T09:50:00+05:30")).date;
  await store.put(`alerts:${date}`, null, 0); await store.put("news:v1", null, 0);
  const sent = [], queries = [];
  let feed = [];
  const at = time => ({
    store, now: () => new Date(`2026-12-18T${time}:00+05:30`), telegram: async (method, payload) => sent.push(payload),
    providers: { fetchNews: async () => ({ india: feed }), fetchPrices: async () => [], fetchStock: async () => ({ indicators: {} }),
      fetchMoves: async () => [{ stock: bse, price: 4154.7, changePct: 5.1, time: new Date(`2026-12-18T${time}:00+05:30`).getTime() - 60e3 }],
      searchNews: async query => { queries.push(query); return []; } },
  });
  await processJob({ kind: "movers", at: Date.now() + 11, chatId: 99 }, { BROADCASTS_ENABLED: "true" }, at("09:50"));
  assert.match(sent.at(-1).text, /BSE Ltd \+5\.1%[\s\S]*No news found yet/);
  assert.equal(queries[0], '"BSE Ltd" OR "BSE shares"');
  // 10:00: the explanation is now in the feed.
  await store.put("news:v1", null, 0);
  feed = [{ category: "india", source: "Business Upturn", title: "Why are BSE shares rallying over 5% today? Explained", summary: "", published: "2026-12-18T04:28:45Z" }];
  await processJob({ kind: "movers", at: Date.now() + 12, chatId: 99 }, { BROADCASTS_ENABLED: "true" }, at("10:00"));
  assert.equal(sent.length, 2);
  assert.match(sent[1].text, /^🔎 Reason found for earlier move\n• BSE Ltd \(\+5\.1% earlier\): Why are BSE shares rallying over 5% today\? Explained \(Business Upturn\)/);
  assert.doesNotMatch(sent[1].text, /Big F&O mover/, "the same move is not re-sent");
  await processJob({ kind: "movers", at: Date.now() + 13, chatId: 99 }, { BROADCASTS_ENABLED: "true" }, at("10:10"));
  assert.equal(sent.length, 2, "reason is sent only once");
  // Next morning-style brief: evening-before company news shows in the pre-open list.
  await store.put("news:v1", null, 0);
  feed = [{ category: "india", source: "Business Standard", title: "BSE raises options transaction fees to match NSE, cuts cash segment charges", summary: "", published: "2026-12-17T14:15:00Z" }];
  await processJob({ kind: "digest", date, edition: "morning", chatId: 99 }, {}, at("08:45"));
  assert.match(sent.at(-1).text, /📌 F&O STOCKS IN THE NEWS BEFORE OPEN\n• BSE Ltd: BSE raises options transaction fees/);
  await store.put(`alerts:${date}`, null, 0);
});
