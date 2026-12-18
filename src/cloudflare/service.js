import { Store } from "./store.js";
import { MENU, splitMessage, telegram } from "./telegram.js";
import { isGreeting, scheduleAt } from "../automation.js";
import { fetchStock, formatStockReport, formatTrends, parseMarketRequest, resolveStock, STOCKS, FNO_ONLY } from "../market.js";
import { fetchNews, isUrgentCandidate, searchNews, storyKey, urgencyScore } from "../news.js";
import { fetchMoves, formatDayMovers, formatMovers, formatPreOpenNews, isBigMove, isStockNews, matchStock, moveStep, stockNewsScore } from "../movers.js";
import { fetchPrices, formatSnapshot, pricesForPrompt } from "../prices.js";
import { aiEnabled, writeDigest, writeAlert, writeStockDebate } from "../ai.js";
import { MAX_ALERTS_PER_DAY, ALERT_LOOKBACK_MIN, TIMEZONE } from "../config.js";

const DISCLAIMER = "\n\nEducational market analysis from public data; verify before trading. Not investment advice.";
const label = now => now.toLocaleString("en-IN", { timeZone: TIMEZONE });
const HELP = "What I can do\n\n📊 Stock view: just type the name\n   reliance · when to buy tata motors · zomato support · nifty view\n   (any of ~200 F&O stocks, Nifty, Bank Nifty, Fin Nifty, Sensex; small spelling mistakes are fine)\n   Shows price, trend, RSI, 52-week range, support/resistance, buy/sell levels, news and a bull vs bear verdict.\n\n🔔 Price alerts: alert RELIANCE above 1300\n   /alerts to see yours · /delalert 3 to delete one\n\n🔥 /trending: stocks and sectors in the news\n🕒 /schedule: brief timings\n/stock INFY.NS or /stock RELIANCE.BO: exact NSE/BSE ticker\n/status · /privacy\n\nFor learning only, not investment advice.";
const SCHEDULE = "Morning brief: 8:45 AM IST. Evening brief: 7:30 PM IST. Breaking news: checked every 10 minutes, but sent only when something important could move the market. Big F&O stock moves (±5%) with the news behind them, and major stock news (USFDA, big orders, results, deals): checked every 10 minutes in market hours. All alerts together: max 8 a day. Stock and sector trends: only when you ask with /trending. Missed briefs for today are caught up on later runs. Say hi to get today's due briefs in your private chat. Schedules and market-data providers may be delayed.";
const WELCOME = `Hi! I'm your Market News Bot.\n\n${HELP}\n\n${SCHEDULE}`;
const hash = async value => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), b => b.toString(16).padStart(2, "0")).join("");

export function createService(env, overrides = {}) {
  const store = overrides.store || new Store(env.DB);
  const api = overrides.telegram || ((method, payload) => telegram(env, method, payload));
  const now = overrides.now || (() => new Date());
  const providers = { fetchNews, fetchPrices, fetchStock, resolveStock, writeStockDebate, fetchMoves, searchNews, ...overrides.providers };
  const pending = new Map();
  // Public channel where the briefs and alerts are posted (optional var CHANNEL_LINK, e.g. https://t.me/yourchannel).
  const channelNote = /^https:\/\/t\.me\/[A-Za-z0-9_]{5,32}$/.test(env.CHANNEL_LINK || "") ? `\n\n📢 Get the daily briefs and alerts: join ${env.CHANNEL_LINK}` : "";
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
    return cached("news:v1", 180, () => providers.fetchNews({ since: new Date(now().getTime() - 24 * 3600e3), perCategory: 200 })); // enough to keep last evening's company news for the morning brief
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
      let dayMovers = "";
      if (edition === "morning") {
        // Company news since yesterday's close (~17 hours), mapped to F&O stocks.
        const headlines = Object.values(allNews).flat().filter(item => item.published && new Date(item.published).getTime() >= now().getTime() - 17 * 3600e3);
        dayMovers = formatPreOpenNews(headlines, FNO_ONLY);
      }
      if (edition === "evening") {
        const headlines = Object.values(allNews).flat().filter(item => item.published && new Date(item.published).getTime() >= now().getTime() - 18 * 3600e3);
        dayMovers = formatDayMovers(await store.get(`day-moves:${date}`), headlines, FNO_ONLY);
      }
      return `${edition === "morning" ? "🌅 MORNING" : "🌆 EVENING"} MARKET BRIEF\nGenerated ${label(now())} IST\nLate editions use data available at generation time.\n\n${formatSnapshot(snapshot)}\n\n${body}${dayMovers ? `\n\n${dayMovers}` : ""}${DISCLAIMER}`;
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
    let report;
    try {
      const quote = await cached(`quote:${stock.providerSymbol || stock.symbol}`, 30, () => providers.fetchStock(stock));
      report = formatStockReport(quote, await news(), now());
    } catch {
      return `Price data for ${stock.name || stock.symbol} is temporarily unavailable or could not be verified. Try the exact ticker again later. No trade plan is generated without verified data.`;
    }
    if (!aiEnabled(env)) return report;
    try {
      // One debate per stock per hour: repeat requests reuse it and save AI quota.
      const hour = Math.floor(now().getTime() / 3600e3);
      const debate = await cached(`debate:v1:${stock.providerSymbol || stock.symbol}:${hour}`, 3600, () => providers.writeStockDebate({ report }, env));
      return `${report}\n\n${debate}`;
    } catch {
      console.warn(JSON.stringify({ event: "debate_ai_fallback" }));
      return `${report}\n\n(Bull vs bear debate is unavailable right now. Try again in a few minutes.)`;
    }
  }
  const fmt = (value, kind) => `${kind === "index" ? "" : "₹"}${Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  const ALERT_HELP = "🔔 Price alerts\nSet: alert RELIANCE above 1300\nSet: alert HDFC below 900\nSee yours: /alerts\nDelete one: /delalert 3\nDelete all: /alert clear\n\nI check every 10 minutes during market hours (9:15 AM–3:30 PM IST, Mon–Fri) and message only you. Each alert works once, then switches off. Max 10 alerts; unused ones expire after 30 days.";

  async function alertReply(request, chatId) {
    if (request.type === "alerts-usage") return ALERT_HELP;
    if (request.type === "alerts-unknown-stock") return `I couldn't find "${request.query.slice(0, 40)}". Try the NSE name or ticker, e.g. alert RELIANCE above 1300.`;
    if (request.type === "alerts-list") {
      const alerts = await store.listAlerts(chatId);
      if (!alerts.length) return "You have no price alerts.\n\nSet one like this: alert RELIANCE above 1300";
      return `🔔 Your price alerts\n${alerts.map(a => `#${a.id} ${a.name} ${a.direction} ${fmt(a.target, a.kind)}`).join("\n")}\n\nDelete one: /delalert ${alerts[0].id} · Delete all: /alert clear`;
    }
    if (request.type === "alerts-delete") return (await store.deleteAlert(chatId, request.id)) ? `Deleted alert #${request.id}.` : `No active alert #${request.id}. See yours with /alerts.`;
    if (request.type === "alerts-clear") { const n = await store.clearAlerts(chatId); return n ? `Deleted ${n} alert(s).` : "You have no price alerts."; }

    // alert-set: check the current price first so the alert makes sense.
    const { stock, direction, target } = request;
    if ((await store.listAlerts(chatId)).length >= 10) return "You already have 10 alerts (the maximum). Delete one first: /alerts";
    let quote;
    try { quote = await cached(`quote:${stock.providerSymbol || stock.symbol}`, 30, () => providers.fetchStock(stock)); }
    catch { return `I couldn't check the price of ${stock.name} right now, so the alert was not set. Please try again in a few minutes.`; }
    const kind = quote.kind || stock.kind;
    if (direction === "above" ? quote.price >= target : quote.price <= target) {
      return `${quote.name} is already ${direction} ${fmt(target, kind)} (now ${fmt(quote.price, kind)}). Pick a level ${direction} the current price.`;
    }
    if (target > quote.price * 1.5 || target < quote.price * 0.5) {
      return `${fmt(target, kind)} is very far from the current price (${fmt(quote.price, kind)}). Please check the number.`;
    }
    const id = await store.addAlert({ chatId, symbol: quote.symbol, providerSymbol: quote.providerSymbol, name: quote.name, kind, direction, target, setPrice: quote.price });
    return `🔔 Alert #${id} set\nI'll message you when ${quote.name} goes ${direction} ${fmt(target, kind)}.\nNow: ${fmt(quote.price, kind)}\n\nSee all: /alerts · Delete: /delalert ${id}`;
  }

  /** Checks saved price alerts (market hours only) and messages each user whose level was crossed. */
  // NSE cash session (weekdays, IST). Exchange holidays are caught by the freshness checks on quotes.
  function marketOpen(from = 9 * 60 + 15, to = 15 * 60 + 40) {
    const ist = new Date(now().toLocaleString("en-US", { timeZone: TIMEZONE }));
    const minutes = ist.getHours() * 60 + ist.getMinutes();
    return ist.getDay() !== 0 && ist.getDay() !== 6 && minutes >= from && minutes <= to;
  }

  // "BSE Ltd" OR "BSE shares": news often uses the short name, not the full company name.
  const stockQuery = stock => `"${stock.name}" OR "${stock.symbol.replace(/-/g, " ")} shares"`;

  /** Big single-stock moves (±5%) across F&O stocks, with the news that explains them, plus important stock news. */
  async function movers(chatId) {
    if (!marketOpen(9 * 60 + 20)) return;
    const date = scheduleAt(now()).date;
    const state = await store.get(`alerts:${date}`) || { sentKeys: {}, moves: {}, count: 0 };
    state.stocks ||= {};
    state.unexplained ||= {};
    const [allNews, moves] = await Promise.all([news(), providers.fetchMoves(FNO_ONLY)]);
    const t = now().getTime();
    // Save today's closing-ish moves for the evening brief's "Today's F&O movers" (only fresh quotes count).
    const today = moves.filter(m => t - m.time < 30 * 60e3 && Number.isFinite(m.changePct));
    if (today.length >= 50) await store.put(`day-moves:${date}`, today.map(m => ({ symbol: m.stock.symbol, name: m.stock.name, price: m.price, changePct: m.changePct })), 2 * 24 * 3600);
    if (state.count >= MAX_ALERTS_PER_DAY) return;
    const big = moves.filter(m => t - m.time < 30 * 60e3 && isBigMove(m.changePct) && !state.moves[`stock:${m.stock.symbol}:${moveStep(m.changePct)}`])
      .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct)).slice(0, 3);
    const headlines = Object.values(allNews).flat().map(item => ({ ...item, published: item.published ? new Date(item.published) : null }));
    const since = new Date(t - 18 * 3600e3);
    const used = new Set(); // a headline explains only one stock per message
    for (const m of big) {
      const about = item => m.stock.pattern?.test(item.title) && item.published && item.published >= since && !used.has(storyKey(item.title));
      let hits = headlines.filter(about);
      if (!hits.length) {
        try { hits = (await providers.searchNews(stockQuery(m.stock), { since })).filter(about); } catch { hits = []; }
      }
      const seen = new Set();
      m.headlines = hits.sort((a, b) => stockNewsScore(b) - stockNewsScore(a) || b.published - a.published)
        .filter(item => !seen.has(storyKey(item.title)) && seen.add(storyKey(item.title))).slice(0, 2);
      for (const item of m.headlines) used.add(storyKey(item.title));
      try { m.volumeRatio = (await cached(`quote:${m.stock.providerSymbol || m.stock.symbol}`, 30, () => providers.fetchStock(m.stock))).indicators?.volumeRatio; } catch { /* volume is optional */ }
    }
    const moving = new Set(big.map(m => m.stock.symbol));
    const stockNews = [];
    for (const item of headlines.filter(item => item.published && t - item.published.getTime() >= 0 && t - item.published.getTime() < ALERT_LOOKBACK_MIN * 60e3 && isStockNews(item))
      .sort((a, b) => stockNewsScore(b) - stockNewsScore(a))) {
      const stock = matchStock(item, FNO_ONLY);
      if (!stock || moving.has(stock.symbol) || state.stocks[stock.symbol] || state.sentKeys[storyKey(item.title)] || stockNews.some(n => n.stock.symbol === stock.symbol)) continue;
      stockNews.push({ stock, item });
      if (stockNews.length === 3) break;
    }
    // Movers sent earlier with "No news found": send the reason once it is published (search at most 3 times each).
    const reasons = [];
    for (const [symbol, info] of Object.entries(state.unexplained)) {
      const stock = STOCKS.find(s => s.symbol === symbol);
      if (!stock || moving.has(symbol)) continue;
      const about = item => stock.pattern?.test(item.title) && item.published && item.published >= since;
      let hits = headlines.filter(about);
      if (!hits.length && (info.searches || 0) < 3) {
        info.searches = (info.searches || 0) + 1;
        try { hits = (await providers.searchNews(stockQuery(stock), { since })).filter(about); } catch { hits = []; }
      }
      if (!hits.length) continue;
      const best = hits.sort((a, b) => stockNewsScore(b) - stockNewsScore(a) || b.published - a.published)[0];
      reasons.push({ stock, changePct: info.changePct, item: best });
      delete state.unexplained[symbol];
      if (reasons.length === 2) break;
    }
    if (!big.length && !stockNews.length && !reasons.length) { await store.put(`alerts:${date}`, state, 2 * 24 * 3600); return; }
    const text = formatMovers({ movers: big, stockNews, reasons });
    const identity = [...big.map(m => `${m.stock.symbol}:${moveStep(m.changePct)}`), ...stockNews.map(n => storyKey(n.item.title)), ...reasons.map(r => `why:${r.stock.symbol}`)].sort().join("|");
    await send(`movers:${date}:${await hash(identity)}`, chatId, async () => `${text}\n\n🕒 ${label(now())} IST${DISCLAIMER}`);
    state.count++;
    for (const m of big) {
      state.moves[`stock:${m.stock.symbol}:${moveStep(m.changePct)}`] = true;
      for (const h of m.headlines) state.sentKeys[storyKey(h.title)] = true;
      if (!m.headlines.length) state.unexplained[m.stock.symbol] = { changePct: m.changePct };
    }
    for (const r of reasons) state.sentKeys[storyKey(r.item.title)] = true;
    for (const { stock, item } of stockNews) { state.stocks[stock.symbol] = true; state.sentKeys[storyKey(item.title)] = true; }
    await store.put(`alerts:${date}`, state, 2 * 24 * 3600);
  }

  async function priceAlerts() {
    if (!marketOpen()) return;
    const alerts = await store.activeAlerts(500);
    // Free-plan subrequest budget: at most 20 symbols and 20 messages per run; the rest wait for the next run.
    const symbols = [...new Set(alerts.map(a => a.provider_symbol))].slice(0, 20);
    let messages = 0;
    for (const providerSymbol of symbols) {
      const sample = alerts.find(a => a.provider_symbol === providerSymbol);
      let quote;
      try { quote = await cached(`quote:${providerSymbol}`, 30, () => providers.fetchStock({ symbol: sample.symbol, providerSymbol, name: sample.name, kind: sample.kind })); }
      catch { continue; }
      if (!Number.isFinite(quote.price) || now().getTime() - quote.marketTime > 30 * 60e3) continue; // never fire on stale prices
      for (const a of alerts.filter(item => item.provider_symbol === providerSymbol)) {
        if (!(a.direction === "above" ? quote.price >= a.target : quote.price <= a.target) || messages >= 20) continue;
        messages++;
        try {
          await send(`palert:${a.id}`, Number(a.chat_id), async () => `🔔 Price alert\n${a.name} is now ${fmt(quote.price, a.kind)}, ${a.direction} your level ${fmt(a.target, a.kind)}.\n🕒 ${label(now())} IST\n\nSend "${a.name}" for the full view. This alert is now off.`);
        } catch (error) {
          if (!error.permanent) throw error; // retry later; already-sent alerts are not repeated
        }
        await store.markAlertFired(a.id);
      }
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
      if (isGreeting(job.text)) return WELCOME + channelNote;
      if (value === "/help" || value === "help") return HELP + channelNote;
      if (value === "/schedule" || value === "schedule") return SCHEDULE + channelNote;
      if (value === "/status") return "Webhook mode: messages are queued immediately and processed in order. Market data can be delayed/unavailable. Stock levels are conditional reference scenarios, not live option-premium signals. Typing / shows the command menu. Large queues may delay a reply.";
      if (value === "/privacy") return "The bot stores Telegram chat IDs, update IDs, generated replies and delivery progress for up to seven days, with scheduled cleanup. Price alerts you set are kept until they trigger, you delete them, or 30 days pass. Telegram/Cloudflare have their own retention policies. Messages are not used to subscribe you to broadcasts. Avoid sending personal or account information.";
      if (/^(thanks|thank you)[!.\s]*$/i.test(value)) return "You're welcome!";
      if (request?.type === "trending") return formatTrends(await news(), now());
      if (request?.type?.startsWith("alert")) return alertReply(request, job.chatId);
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
    // Price alerts are requested by users themselves, so they run even when broadcasts are off.
    await env.JOBS.send({ kind: "price-alerts", at: job.at });
    if (env.BROADCASTS_ENABLED !== "true" || !env.TELEGRAM_CHAT_ID) return;
    await catchUp(env.TELEGRAM_CHAT_ID);
    // Only briefs (2x/day) and important breaking alerts are pushed automatically.
    // Trends are sent only when someone asks with /trending, to avoid flooding users.
    await env.JOBS.send({ kind: "alert", at: job.at, chatId: Number(env.TELEGRAM_CHAT_ID) });
    // Separate job: scanning ~200 stocks needs its own request budget.
    await env.JOBS.send({ kind: "movers", at: job.at, chatId: Number(env.TELEGRAM_CHAT_ID) });
  }
  return { store, reply, tick, send, catchUp, digest, alerts, movers, priceAlerts };
}

export async function processJob(job, env, overrides = {}) {
  const validUpdate = job?.kind === "update" && Number.isSafeInteger(job.id) && job.id >= 0 && Number.isSafeInteger(job.chatId) && job.chatId > 0 && typeof job.text === "string" && job.text.length <= 4096;
  const validTick = ["tick", "trends", "alert", "movers", "price-alerts"].includes(job?.kind) && Number.isFinite(job.at) && job.at > 0;
  const validDigest = job?.kind === "digest" && ["morning", "evening"].includes(job.edition) && /^\d{4}-\d{2}-\d{2}$/.test(job.date);
  if ((!validUpdate && !validTick && !validDigest) || (!["tick", "price-alerts"].includes(job.kind) && !Number.isSafeInteger(job.chatId))) {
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
      // "trends" jobs already queued before automatic trend broadcasts were removed are dropped.
      if (job.kind === "alert" && env.BROADCASTS_ENABLED === "true") await service.alerts(job.chatId);
      if (job.kind === "movers" && env.BROADCASTS_ENABLED === "true") await service.movers(job.chatId);
      if (job.kind === "price-alerts") await service.priceAlerts();
    }
    await service.store.finish(key, claim.token, true);
  } catch (error) {
    await service.store.finish(key, claim.token, Boolean(error.permanent));
    if (!error.permanent) throw error;
    console.warn(JSON.stringify({ event: "telegram_delivery_rejected", code: error.code }));
  }
}
