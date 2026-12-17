import { fetchStock, formatStockReport, formatTrends, resolveStock } from "./market.js";
import { fetchNews, isUrgentCandidate, storyKey, urgencyScore } from "./news.js";
import { fetchPrices, formatSnapshot, pricesForPrompt } from "./prices.js";
import { aiEnabled, provider, writeAlert, writeDigest, writeStockDebate } from "./ai.js";
import { printChatIds, sendTelegram, getUpdates } from "./telegram.js";
import { catchUpDigests, replyToUpdates, scheduleAt } from "./automation.js";
import { loadState, saveState } from "./state.js";
import { ALERT_LOOKBACK_MIN, MAX_ALERTS_PER_DAY, TIMEZONE } from "./config.js";

// Load .env for local runs (GitHub Actions passes secrets as env vars instead).
try {
  process.loadEnvFile();
} catch {}

const args = process.argv.slice(2);
const mode = args[0];
const DRY = args.includes("--dry-run");

const DISCLAIMER = "\n\n⚠️ Auto-generated from news headlines & public price data. Not investment advice — do your own research before trading.";

const istDate = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: TIMEZONE }); // YYYY-MM-DD
const istLabel = (d = new Date()) =>
  d.toLocaleString("en-IN", { timeZone: TIMEZONE, weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

async function deliver(text, chatId) {
  if (DRY) {
    console.log("\n================ MESSAGE (dry run, not sent) ================\n");
    console.log(text);
    console.log("\n=============================================================\n");
  } else {
    await sendTelegram(text, chatId);
    console.log("✔ Sent to Telegram");
  }
}

function headlinesOnly(news) {
  const labels = { india: "🇮🇳 INDIA", us: "🇺🇸 USA", crypto: "₿ CRYPTO", commodities: "🥇 GOLD / SILVER / CRUDE" };
  return Object.entries(labels)
    .filter(([k]) => news[k]?.length)
    .map(([k, label]) => `${label}\n` + news[k].slice(0, 6).map((n) => `• ${n.title}`).join("\n"))
    .join("\n\n");
}

async function runDigest(edition, chatId = process.env.TELEGRAM_CHAT_ID) {
  const date = scheduleAt().date;
  const initial = loadState();
  if (initial.deliveriesByDay?.[date]?.[chatId]?.[edition] && !DRY) {
    console.log(`${edition} already delivered today; skipping.`);
    return;
  }
  let msg = initial.digestMessages?.[date]?.[edition];
  if (!msg) {
    const hoursBack = edition === "morning" ? 14 : 12;
    console.log(`Building ${edition} digest (news from last ${hoursBack}h)...`);
    const [news, prices] = await Promise.all([
      fetchNews({ since: new Date(Date.now() - hoursBack * 3600e3) }),
      fetchPrices(),
    ]);

    const title = edition === "morning" ? "🌅 MORNING MARKET BRIEF" : "🌆 EVENING MARKET BRIEF";
    let body;
    if (aiEnabled()) {
      try {
        body = await writeDigest({ edition, news, pricesText: pricesForPrompt(prices), dateLabel: istLabel() });
      } catch (err) {
        console.warn(`AI summary failed (${err.message}); sending headlines instead.`);
      }
    }
    body ||= `📰 TOP HEADLINES\n\n${headlinesOnly(news)}`;

    msg = `${title}\n${istLabel()} IST\n\n${formatSnapshot(prices)}\n\n${body}${DISCLAIMER}`;
  }
  await deliver(msg, chatId);

  const state = loadState();
  state.lastDigestAt = Date.now();
  state.deliveriesByDay ||= {};
  state.deliveriesByDay[date] ||= {};
  state.deliveriesByDay[date][chatId] ||= {};
  state.deliveriesByDay[date][chatId][edition] = Date.now();
  state.digestMessages ||= {};
  state.digestMessages[date] ||= {};
  state.digestMessages[date][edition] = msg;
  if (!DRY) saveState(state);
}

async function runAlert() {
  const state = loadState();
  const today = istDate();
  state.alertsByDay ||= {};
  if ((state.alertsByDay[today] || 0) >= MAX_ALERTS_PER_DAY) {
    console.log("Daily alert limit reached; skipping.");
    return;
  }

  const [news, prices] = await Promise.all([
    fetchNews({ since: new Date(Date.now() - ALERT_LOOKBACK_MIN * 60e3), perCategory: 50 }),
    fetchPrices(),
  ]);

  // 1) Big price moves while the market is live (price updated in the last 90 min).
  const moves = [];
  for (const p of prices) {
    if (p.error || !p.alert || Math.abs(p.changePct) < p.alert) continue;
    if (Date.now() - p.marketTime.getTime() > 90 * 60e3) continue;
    const bucket = Math.sign(p.changePct) * Math.floor(Math.abs(p.changePct) / p.alert); // re-alert only if the move doubles
    const key = `${p.sym}:${today}:${bucket}`;
    if (state.moveAlerts[key]) continue;
    moves.push({ ...p, key });
  }

  // 2) Fresh headlines that match urgent keywords and were not handled before.
  const candidates = Object.values(news)
    .flat()
    .filter((n) => isUrgentCandidate(n) && !state.sentKeys[storyKey(n.title)])
    .sort((a, b) => urgencyScore(b) - urgencyScore(a))
    .slice(0, 15);

  console.log(`Found ${moves.length} big move(s), ${candidates.length} urgent-looking headline(s).`);
  if (!moves.length && !candidates.length) return;

  let text = null;
  if (aiEnabled()) {
    try {
      text = await writeAlert({ candidates, moves, pricesText: pricesForPrompt(prices) });
      if (!text) console.log("AI judged nothing important enough to alert.");
    } catch (err) {
      console.warn(`AI alert failed (${err.message}); falling back to rule-based alert.`);
      text = undefined;
    }
  }
  if (text === undefined || (!aiEnabled() && (moves.length || candidates.length))) {
    const lines = ["🚨 MARKET ALERT"];
    for (const m of moves) lines.push(`${m.changePct > 0 ? "🟢▲" : "🔴▼"} ${m.name} ${m.changePct > 0 ? "+" : ""}${m.changePct}% (now ${m.price})`);
    for (const n of candidates.slice(0, 5)) lines.push(`• ${n.title} (${n.source})`);
    text = lines.join("\n");
  }

  if (text) {
    await deliver(`${text}\n\n🕒 ${istLabel()} IST${DISCLAIMER}`);
    state.alertsByDay[today] = (state.alertsByDay[today] || 0) + 1;
  }

  // Remember everything we looked at so the same news is not re-evaluated every 10 min.
  const now = Date.now();
  for (const m of moves) state.moveAlerts[m.key] = now;
  for (const n of candidates) state.sentKeys[storyKey(n.title)] = now;
  if (!DRY) saveState(state);
}

async function runTest() {
  console.log("Checking news feeds...");
  const news = await fetchNews({ since: new Date(Date.now() - 24 * 3600e3) });
  for (const [cat, items] of Object.entries(news)) console.log(`  ${cat}: ${items.length} headlines (last 24h)`);
  console.log("\nChecking prices...");
  const prices = await fetchPrices();
  console.log(formatSnapshot(prices));
  const urgent = Object.values(news).flat().filter(isUrgentCandidate);
  console.log(`\nUrgent-looking headlines right now: ${urgent.length}`);
  urgent.slice(0, 10).forEach((n) => console.log(`  [${urgencyScore(n)}] ${n.title}`));
  console.log(`\nAI summaries: ${aiEnabled() ? `ON (${provider()})` : "OFF (set GROQ_API_KEY or ANTHROPIC_API_KEY)"}`);
}

async function catchUp(chatId = process.env.TELEGRAM_CHAT_ID) {
  await catchUpDigests({
    load: () => {
      const state = loadState();
      return { digestsByDay: Object.fromEntries(Object.entries(state.deliveriesByDay || {})
        .map(([date, chats]) => [date, chats[chatId] || {}])) };
    },
    send: (edition) => runDigest(edition, chatId),
  });
}

// Shared within one process so multiple requests reuse feed/quote fetches.
let recentNews;
const stockQuotes = new Map();
function requestNews() {
  return recentNews ||= fetchNews({ since: new Date(Date.now() - 24 * 3600e3), perCategory: 80 });
}

async function marketReply(request) {
  if (request.type === "usage") return "Use /stock followed by an NSE ticker, e.g. /stock HDFCBANK, /stock INFY or /stock RELIANCE. Common names such as HDFC and Infosys also work.";
  if (request.type === "trending") return formatTrends(await requestNews());
  if (request.type.startsWith("alert")) return "Price alerts work only in the live (Cloudflare) version of this bot.";
  if (request.type === "lookup") {
    const resolution = await resolveStock(request.query);
    if (!resolution.stock) return resolution.message;
    request = { type: "stock", stock: resolution.stock };
  }
  let quote;
  try {
    if (!stockQuotes.has(request.stock.symbol)) stockQuotes.set(request.stock.symbol, fetchStock(request.stock));
    quote = await stockQuotes.get(request.stock.symbol);
  } catch (error) {
    console.warn(`Stock lookup failed (${request.stock.symbol}): ${error.message}`);
    return `Could not verify current NSE equity data for ${request.stock.symbol}. Check the NSE ticker and try /stock SYMBOL again. No entry or options plan is available without verified data.`;
  }
  const report = formatStockReport(quote, await requestNews());
  if (!aiEnabled()) return report;
  try {
    return `${report}\n\n${await writeStockDebate({ report })}`;
  } catch (error) {
    console.warn(`Bull vs bear debate failed: ${error.message}`);
    return report;
  }
}

async function runTick() {
  // Preview must never consume incoming updates or send replies.
  const failures = [];
  if (!DRY && process.env.BOT_RUNTIME !== "cloudflare") {
    try {
      await replyToUpdates({
        updates: await getUpdates(loadState().telegramOffset || 0),
        load: loadState, save: saveState, send: sendTelegram, catchUp, marketReply,
      });
    } catch (error) {
      console.error(`Replies failed: ${error.message}`);
      failures.push(error);
    }
  }
  try { await catchUp(); } catch (error) { failures.push(error); }
  try { await runAlert(); } catch (error) { failures.push(error); }
  if (failures.length) throw new Error(failures.map(error => error.message).join("; "));
}

const jobs = {
  digest: () => runDigest(args[1] === "evening" ? "evening" : "morning"),
  alert: runAlert,
  tick: runTick,
  test: runTest,
  "chat-id": printChatIds,
};

if (!jobs[mode]) {
  console.log("Usage: node src/index.js <digest morning|digest evening|alert|tick|test|chat-id> [--dry-run]");
  process.exit(1);
}

// Exit explicitly: open network sockets from the feed fetcher can otherwise keep Node running.
jobs[mode]()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("✖", err.message);
    process.exit(1);
  });
