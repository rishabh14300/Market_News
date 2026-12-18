// Big single-stock moves in F&O names, explained with matching headlines.
import { STOCK_EVENT_KEYWORDS, STOCK_NEWS_SCORE, MOVER_PCT, PREOPEN_NEWS_SCORE } from "./config.js";

const SPARK = "https://query1.finance.yahoo.com/v8/finance/spark";
const yahooSymbol = stock => stock.providerSymbol || `${stock.symbol}.NS`;

/** Today's % change for many NSE stocks, 20 per request (Yahoo's limit). */
export async function fetchMoves(stocks, { fetchImpl = fetch, batch = 20 } = {}) {
  const out = [];
  for (let i = 0; i < stocks.length; i += batch) {
    const group = stocks.slice(i, i + batch);
    try {
      const url = `${SPARK}?symbols=${group.map(s => encodeURIComponent(yahooSymbol(s))).join(",")}&range=1d&interval=1d`;
      const response = await fetchImpl(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10000) });
      if (!response.ok) continue;
      const data = await response.json();
      for (const stock of group) {
        const row = data?.[yahooSymbol(stock)];
        const price = row?.close?.at(-1) ?? row?.fulldayPrice;
        const prev = row?.chartPreviousClose;
        const time = (row?.timestamp?.at(-1) || 0) * 1000;
        if (!Number.isFinite(price) || !Number.isFinite(prev) || prev <= 0 || !time) continue;
        out.push({ stock, price, changePct: Number(((price / prev - 1) * 100).toFixed(2)), time });
      }
    } catch { /* one failed batch must not stop the others */ }
  }
  return out;
}

// Roundups mention several companies; the first name in them is often not the story.
const ROUNDUP = /\b(stocks? to (watch|buy|sell)|buzzing stocks|stocks in (focus|news)|top (gainers|losers)|market wrap|hot stocks|trade setup)\b/i;

/** How strongly a headline signals a stock-specific, price-moving event. */
export function stockNewsScore(item) {
  if (ROUNDUP.test(item.title)) return 0;
  const text = `${item.title} ${item.summary || ""}`;
  return STOCK_EVENT_KEYWORDS.reduce((score, [re, weight]) => (re.test(text) ? score + weight : score), 0);
}

/** First F&O stock named in the headline title, or null. */
export function matchStock(item, stocks) {
  return stocks.find(stock => stock.pattern?.test(item.title)) || null;
}

const inr = n => `₹${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const pct = n => `${n > 0 ? "+" : "−"}${Math.abs(n).toFixed(1)}%`;

/**
 * movers: [{ stock, price, changePct, volumeRatio?, headlines: [{title, source}] }]
 * stockNews: [{ stock, item }] — important stock news without a big move (yet).
 */
export function formatMovers({ movers = [], stockNews = [], reasons = [] }) {
  const lines = [];
  if (reasons.length) {
    lines.push("🔎 Reason found for earlier move");
    for (const r of reasons) lines.push(`• ${r.stock.name} (${pct(r.changePct)} earlier): ${r.item.title} (${r.item.source})`);
  }
  if (lines.length && (movers.length || stockNews.length)) lines.push("");
  if (movers.length) {
    lines.push(movers.length === 1 ? "🚀 Big F&O mover" : "🚀 Big F&O movers");
    for (const m of movers) {
      const volume = Number.isFinite(m.volumeRatio) ? ` · volume ${m.volumeRatio}× normal` : "";
      lines.push("", `${m.changePct > 0 ? "📈" : "📉"} ${m.stock.name} ${pct(m.changePct)} (${inr(m.price)})${volume}`);
      if (m.headlines?.length) lines.push(...m.headlines.slice(0, 2).map(h => `📰 ${h.title} (${h.source})`));
      else lines.push("No news found yet. Could be sector-wide buying/selling, a block deal, or news not out yet.");
    }
  }
  if (stockNews.length) {
    if (lines.length) lines.push("");
    lines.push("📰 Stock news that can move prices");
    lines.push(...stockNews.slice(0, 3).map(({ stock, item }) => `• ${stock.name}: ${item.title} (${item.source})`));
  }
  return lines.join("\n");
}

/**
 * Evening-brief section: top gainers and losers among F&O stocks today, each with its best matching headline.
 * moves: [{ symbol, name, price, changePct }]; headlines: news items from the last day.
 */
export function formatDayMovers(moves, headlines, stocks, count = 5) {
  if (!moves?.length) return "";
  const bySymbol = new Map(stocks.map(s => [s.symbol, s]));
  const used = new Set();
  const why = m => {
    const pattern = bySymbol.get(m.symbol)?.pattern;
    const best = pattern && headlines.filter(h => pattern.test(h.title) && !used.has(h.title))
      .sort((a, b) => stockNewsScore(b) - stockNewsScore(a))[0];
    if (!best) return "";
    used.add(best.title);
    return `\n   ${best.title.length > 95 ? `${best.title.slice(0, 92).trimEnd()}…` : best.title}`;
  };
  const line = m => `• ${m.name} ${pct(m.changePct)} (${inr(m.price)})${why(m)}`;
  const sorted = [...moves].sort((a, b) => b.changePct - a.changePct);
  const up = sorted.filter(m => m.changePct > 0).slice(0, count);
  const down = sorted.filter(m => m.changePct < 0).reverse().slice(0, count);
  const lines = ["🏆 TODAY'S F&O MOVERS"];
  if (up.length) lines.push("📈 Top gainers", ...up.map(line));
  if (down.length) lines.push("📉 Top losers", ...down.map(line));
  return lines.length > 1 ? lines.join("\n") : "";
}

/**
 * Morning-brief section: F&O stocks with company-specific news since yesterday's close,
 * so a gap at 9:15 (like BSE after its evening fee announcement) is flagged before it happens.
 */
export function formatPreOpenNews(headlines, stocks, count = 6) {
  const picks = [];
  const scored = headlines.map(item => ({ item, score: stockNewsScore(item) })).filter(x => x.score >= PREOPEN_NEWS_SCORE)
    .sort((a, b) => b.score - a.score || new Date(b.item.published) - new Date(a.item.published));
  for (const { item } of scored) {
    const stock = matchStock(item, stocks);
    if (!stock || picks.some(p => p.stock.symbol === stock.symbol)) continue;
    picks.push({ stock, item });
    if (picks.length === count) break;
  }
  if (!picks.length) return "";
  const short = t => (t.length > 110 ? `${t.slice(0, 107).trimEnd()}…` : t);
  return ["📌 F&O STOCKS IN THE NEWS BEFORE OPEN", ...picks.map(({ stock, item }) => `• ${stock.name}: ${short(item.title)} (${item.source})`),
    "These can open with a gap. News is often priced in at 9:15, so wait for the first 15 minutes before acting."].join("\n");
}

export const isBigMove = changePct => Math.abs(changePct) >= MOVER_PCT;
// Alert again only if the move grows to the next step (5% → 10% → 15%).
export const moveStep = changePct => `${Math.sign(changePct)}:${Math.floor(Math.abs(changePct) / MOVER_PCT)}`;
export const isStockNews = item => stockNewsScore(item) >= STOCK_NEWS_SCORE;
