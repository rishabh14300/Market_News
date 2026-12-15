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
  for (const sql of fs.readFileSync("migrations/0001_bot.sql", "utf8").replace(/^\uFEFF/, "").split(";").filter(value => value.trim())) await db.prepare(sql).run();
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
    for (const sql of fs.readFileSync("migrations/0001_bot.sql", "utf8").replace(/^\uFEFF/, "").split(";").filter(value => value.trim())) await db.prepare(sql).run();
    assert.equal((await runtime.dispatchFetch("https://example.com/health")).status, 200);
    const call = () => runtime.dispatchFetch("https://example.com/telegram/webhook", { method: "POST", headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": SECRET }, body: JSON.stringify(update(500, "/help")) });
    assert.equal((await call()).status, 200);
    for (let i = 0; i < 100; i++) {
      if ((await db.prepare("SELECT status FROM jobs WHERE key='update:500'").first())?.status === "done") break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(sent.length, 1); assert.match(sent[0].text, /Commands/);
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

test("each scheduled trends job produces a separate update and replay is skipped", async () => {
  const sent = [], options = { store, telegram: async (method, payload) => sent.push(payload), providers: { fetchNews: async () => ({}) } };
  const job = { kind: "trends", at: Date.now(), chatId: 800 };
  await processJob(job, { BROADCASTS_ENABLED: "true" }, options);
  await processJob(job, { BROADCASTS_ENABLED: "true" }, options);
  await processJob({ ...job, at: job.at + 1 }, { BROADCASTS_ENABLED: "true" }, options);
  assert.equal(sent.length, 2); assert.match(sent[0].text, /NEWS TRENDS/);
});

test("old scheduled ticks are discarded instead of broadcasting an overdue backlog", async () => {
  const jobs = [];
  await processJob({ kind: "tick", at: Date.now() - 3600e3 }, { BROADCASTS_ENABLED: "true", TELEGRAM_CHAT_ID: "42", JOBS: { send: async job => jobs.push(job) } }, { store });
  assert.equal(jobs.length, 0);
});
