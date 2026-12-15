import { Store } from "./store.js";
import { MENU, splitMessage, telegram } from "./telegram.js";
import { isGreeting, scheduleAt } from "../automation.js";
import { fetchStock, formatStockReport, formatTrends, parseMarketRequest, resolveStock } from "../market.js";
import { fetchNews, isUrgentCandidate, storyKey, urgencyScore } from "../news.js";
import { fetchPrices, formatSnapshot, pricesForPrompt } from "../prices.js";
import { aiEnabled, writeDigest, writeAlert } from "../ai.js";
import { MAX_ALERTS_PER_DAY, ALERT_LOOKBACK_MIN, TIMEZONE } from "../config.js";

const DISCLAIMER = "\n\nEducational market analysis from public data; verify before trading. Not investment advice.";
const label = now => now.toLocaleString("en-IN", { timeZone: TIMEZONE });
const HELP = "Commands\n/start — welcome and today's due briefs\n/stock HDFC Bank — stock overview and conditional scenarios\n/stock INFY.NS — exact NSE stock\n/stock RELIANCE.BO — exact BSE stock\n/stock NIFTY or SENSEX — index overview\n/trending — stock and sector news attention\n/schedule — timings in IST\n/status — bot and data information\n/privacy — data retention\n\nYou can also say hi, HDFC, Infosys, Nifty or Sensex. If a company name is ambiguous, choose an exact ticker. No automatic subscription is created by messaging this bot.";
const SCHEDULE = "Morning brief: 8:45 AM IST. Evening brief: 7:30 PM IST. Breaking-news checks and separate news-trends broadcasts: every 10 minutes to the configured chat. Missed briefs for today are caught up on later runs. Say hi to get today's due briefs in your private chat. Schedules and market-data providers may be delayed.";
const WELCOME = `Hi! I'm your Market News Bot.\n\n${HELP}\n\n${SCHEDULE}`;
const hash = async value => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), b => b.toString(16).padStart(2, "0")).join("");

export function createService(env, overrides = {}) {
  const store = overrides.store || new Store(env.DB);
  const api = overrides.telegram || ((method, payload) => telegram(env, method, payload));
  const now = overrides.now || (() => new Date());
  const providers = { fetchNews, fetchPrices, fetchStock, resolveStock, ...overrides.providers };
  const pending = new Map();
  async function cached(key, ttl, build) {
    if (!pending.has(key)) pending.set(key, (async () => {
      const previous = await store.get(key);
      if (previous !== null) return previous;
      const value = await build();
      await store.put(key, value, ttl);
      return value;
    })());
    return pending.get(key);
  }
  async function news() {
    return cached("news:v1", 180, () => providers.fetchNews({ since: new Date(now().getTime() - 24 * 3600e3), perCategory: 80 }));
  }
  async function prices() {
    const values = await cached("prices:v1", 60, providers.fetchPrices);
    return values.map(value => ({ ...value, marketTime: value.marketTime ? new Date(value.marketTime) : null }));
  }
  async function send(key, chatId, build, menu = false) {
    let delivery = await store.delivery(key);
    if (delivery?.sent_at) return;
    if (!delivery) {
      const text = await build();
      delivery = await store.createDelivery(key, chatId, splitMessage(text));
    }
    const parts = JSON.parse(delivery.parts);
    for (let index = delivery.cursor; index < parts.length; index++) {
      await api("sendMessage", { chat_id: chatId, text: parts[index], link_preview_options: { is_disabled: true }, ...(menu && index === 0 ? { reply_markup: MENU } : {}) });
      // Track each part; retry resumes at the first unrecorded part.
      await store.advance(key, index + 1, index === parts.length - 1);
    }
  }
  async function digest(edition, chatId) {
    const date = scheduleAt(now()).date;
    await send(`digest:${date}:${chatId}:${edition}`, chatId, () => cached(`digest-text:${date}:${edition}`, 36 * 3600, async () => {
      const [allNews, snapshot] = await Promise.all([news(), prices()]);
      const since = now().getTime() - (edition === "morning" ? 14 : 12) * 3600e3;
      const recent = Object.fromEntries(Object.entries(allNews).map(([category, items]) => [category, items.filter(item => new Date(item.published).getTime() >= since)]));
      let body;
      if (aiEnabled(env)) {
        try { body = await writeDigest({ edition, news: recent, pricesText: pricesForPrompt(snapshot), dateLabel: label(now()) }, env); }
        catch { console.warn(JSON.stringify({ event: "digest_ai_fallback", edition })); }
      }
      body ||= Object.entries(recent).map(([category, items]) => `${category.toUpperCase()}\n${items.slice(0, 5).map(item => `• ${item.title}`).join("\n") || "No fresh headlines available."}`).join("\n\n");
      return `${edition === "morning" ? "🌅 MORNING" : "🌆 EVENING"} MARKET BRIEF\nGenerated ${label(now())} IST\nLate editions use data available at generation time.\n\n${formatSnapshot(snapshot)}\n\n${body}${DISCLAIMER}`;
    }));
  }
  async function catchUp(chatId) {
    const { date, due } = scheduleAt(now());
    for (const edition of due) {
      if (!(await store.delivery(`digest:${date}:${chatId}:${edition}`))?.sent_at) {
        await env.JOBS.send({ kind: "digest", date, edition, chatId: Number(chatId) });
      }
    }
  }
  async function stockReply(request) {
    if (request.type === "usage") return "Use /stock followed by an Indian company name, NSE/BSE ticker, Nifty or Sensex. Examples: /stock HDFC Bank, /stock INFY.NS, /stock RELIANCE.BO.";
    let resolution;
    try { resolution = request.type === "lookup" ? await providers.resolveStock(request.query) : { stock: request.stock }; }
    catch { return "Company lookup is temporarily unavailable. Try an exact ticker such as /stock INFY.NS."; }
    if (!resolution.stock) return resolution.message;
    const stock = resolution.stock;
    try {
      const quote = await cached(`quote:${stock.providerSymbol || stock.symbol}`, 30, () => providers.fetchStock(stock));
      return formatStockReport(quote, await news(), now());
    } catch {
      return `Price data for ${stock.name || stock.symbol} is temporarily unavailable or could not be verified. Try the exact ticker again later. No trade plan is generated without verified data.`;
    }
  }
  async function reply(job) {
    const count = await cached(`rate-job:${job.id}`, 24 * 3600, () => store.allow(job.chatId));
    if (count > 6) {
      if (count === 7) await send(`reply:${job.id}`, job.chatId, async () => "Please wait a minute before sending more requests (six requests per minute).");
      return;
    }
    const value = job.text.trim().replace(/^\/(\w+)@\w+/, "/$1").toLowerCase();
    const request = parseMarketRequest(job.text);
    await send(`reply:${job.id}`, job.chatId, async () => {
      if (isGreeting(job.text)) return WELCOME;
      if (value === "/help" || value === "help") return HELP;
      if (value === "/schedule" || value === "schedule") return SCHEDULE;
      if (value === "/status") return "Webhook mode: messages are queued immediately and processed in order. Market data can be delayed/unavailable. Stock levels are conditional reference scenarios, not live option-premium signals. Typing / shows the command menu. Large queues may delay a reply.";
      if (value === "/privacy") return "The bot stores Telegram chat IDs, update IDs, generated replies and delivery progress for up to seven days, with scheduled cleanup. Telegram/Cloudflare have their own retention policies. Messages are not used to subscribe you to broadcasts. Avoid sending personal or account information.";
      if (/^(thanks|thank you)[!.\s]*$/i.test(value)) return "You're welcome!";
      if (request?.type === "trending") return formatTrends(await news(), now());
      if (request) return stockReply(request);
      return `I can help with Indian stocks, indices and market news. Try /stock followed by a company name, /trending, or /help. I don't support general conversation or execute trades.`;
    }, isGreeting(job.text));
    if (isGreeting(job.text)) await catchUp(job.chatId);
  }
  async function alerts(chatId) {
    const date = scheduleAt(now()).date;
    const state = await store.get(`alerts:${date}`) || { sentKeys: {}, moves: {}, count: 0 };
    if (state.count >= MAX_ALERTS_PER_DAY) return;
    const [allNews, snapshot] = await Promise.all([news(), prices()]);
    const moves = snapshot.filter(p => !p.error && p.alert && Number.isFinite(p.changePct) && Math.abs(p.changePct) >= p.alert && p.marketTime && Math.abs(now().getTime() - p.marketTime.getTime()) < 90 * 60e3)
      .map(p => ({ ...p, key: `${p.sym}:${Math.sign(p.changePct) * Math.floor(Math.abs(p.changePct) / p.alert)}` })).filter(p => !state.moves[p.key]);
    const candidates = Object.values(allNews).flat().filter(item => {
      const age = now().getTime() - new Date(item.published).getTime();
      return age >= 0 && age < ALERT_LOOKBACK_MIN * 60e3 && isUrgentCandidate(item) && !state.sentKeys[storyKey(item.title)];
    }).sort((a, b) => urgencyScore(b) - urgencyScore(a)).slice(0, 15);
    if (!moves.length && !candidates.length) return;
    let text;
    if (aiEnabled(env)) {
      try { text = await writeAlert({ candidates, moves, pricesText: pricesForPrompt(snapshot) }, env); }
      catch { console.warn(JSON.stringify({ event: "alert_ai_fallback" })); }
    }
    if (text === undefined) text = ["🚨 MARKET ALERT", ...moves.map(p => `${p.name}: ${p.changePct}% (last reported ${p.price})`), ...candidates.slice(0, 5).map(item => `• ${item.title} (${item.source})`)].join("\n");
    if (text) {
      const identity = [...moves.map(p => p.key), ...candidates.map(item => storyKey(item.title))].sort().join("|");
      await send(`alert:${date}:${await hash(identity)}`, chatId, async () => `${text}\n${label(now())} IST${DISCLAIMER}`);
      state.count++;
    }
    for (const item of candidates) state.sentKeys[storyKey(item.title)] = true;
    for (const move of moves) state.moves[move.key] = true;
    await store.put(`alerts:${date}`, state, 2 * 24 * 3600);
  }
  async function tick(job) {
    await store.prune();
    if (env.BROADCASTS_ENABLED !== "true" || !env.TELEGRAM_CHAT_ID) return;
    await catchUp(env.TELEGRAM_CHAT_ID);
    await env.JOBS.send({ kind: "trends", at: job.at, chatId: Number(env.TELEGRAM_CHAT_ID) });
    await env.JOBS.send({ kind: "alert", at: job.at, chatId: Number(env.TELEGRAM_CHAT_ID) });
  }
  return { store, reply, tick, send, catchUp, digest, alerts, trends: job => send(`trends:${job.at}`, job.chatId, async () => formatTrends(await news(), now())) };
}

export async function processJob(job, env, overrides = {}) {
  const validUpdate = job?.kind === "update" && Number.isSafeInteger(job.id) && job.id >= 0 && Number.isSafeInteger(job.chatId) && job.chatId > 0 && typeof job.text === "string" && job.text.length <= 4096;
  const validTick = ["tick", "trends", "alert"].includes(job?.kind) && Number.isFinite(job.at) && job.at > 0;
  const validDigest = job?.kind === "digest" && ["morning", "evening"].includes(job.edition) && /^\d{4}-\d{2}-\d{2}$/.test(job.date);
  if ((!validUpdate && !validTick && !validDigest) || (job.kind !== "tick" && !Number.isSafeInteger(job.chatId))) {
    console.warn(JSON.stringify({ event: "invalid_queue_job" })); return;
  }
  const service = createService(env, overrides);
  const key = validUpdate ? `update:${job.id}` : validDigest ? `digest-job:${job.date}:${job.chatId}:${job.edition}` : `${job.kind}:${job.at}`;
  const claim = await service.store.claim(key, validUpdate ? job.chatId : null);
  if (claim.done) return;
  if (!claim.token) throw Object.assign(new Error("Job is already processing"), { code: "busy", retryAfter: 60 });
  try {
    // Discard stale ticks instead of flooding users with backlogged broadcasts.
    if (validUpdate) await service.reply(job);
    else if (validDigest && job.date === scheduleAt(overrides.now?.() || new Date()).date) await service.digest(job.edition, job.chatId);
    else if (validTick && Math.abs(Date.now() - job.at) < 30 * 60e3) {
      if (job.kind === "tick") await service.tick(job);
      if (job.kind === "trends" && env.BROADCASTS_ENABLED === "true") await service.trends(job);
      if (job.kind === "alert" && env.BROADCASTS_ENABLED === "true") await service.alerts(job.chatId);
    }
    await service.store.finish(key, claim.token, true);
  } catch (error) {
    await service.store.finish(key, claim.token, Boolean(error.permanent));
    if (!error.permanent) throw error;
    console.warn(JSON.stringify({ event: "telegram_delivery_rejected", code: error.code }));
  }
}
