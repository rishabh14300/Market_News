import { TIMEZONE } from "./config.js";
import { FNO_STOCKS } from "./stocks.js";

// Explicit aliases avoid interpreting ordinary conversation as ticker requests.
// The hand-tuned core list comes first; the wider F&O list (src/stocks.js) is appended below.
const CORE_STOCKS = [
  { symbol: "HDFCBANK", name: "HDFC Bank", aliases: ["hdfc", "hdfc bank", "hdfcbank"], pattern: /\bhdfc\s*bank\b|\bhdfcbank\b/i },
  { symbol: "ICICIBANK", name: "ICICI Bank", aliases: ["icici", "icici bank", "icicibank"], pattern: /\bicici\s*bank\b/i },
  { symbol: "SBIN", name: "State Bank of India", aliases: ["sbi", "sbin", "state bank of india"], pattern: /\bsbi\b|\bsbin\b|\bstate bank of india\b/i },
  { symbol: "RELIANCE", name: "Reliance Industries", aliases: ["reliance", "ril", "reliance industries"], pattern: /\breliance industries\b|\bril\b|\breliance\b/i },
  { symbol: "TCS", name: "Tata Consultancy Services", aliases: ["tcs", "tata consultancy services"], pattern: /\btcs\b|\btata consultancy\b/i },
  { symbol: "INFY", name: "Infosys", aliases: ["infy", "infosys"], pattern: /\binfosys\b|\binfy\b/i },
  { symbol: "WIPRO", name: "Wipro", aliases: ["wipro"], pattern: /\bwipro\b/i },
  { symbol: "ITC", name: "ITC", aliases: ["itc"], pattern: /\bitc\b/i },
  { symbol: "BHARTIARTL", name: "Bharti Airtel", aliases: ["airtel", "bharti airtel", "bhartiartl"], pattern: /\bairtel\b/i },
  { symbol: "LT", name: "Larsen & Toubro", aliases: ["lt", "l&t", "larsen and toubro", "larsen & toubro"], pattern: /\blarsen\b|\bl&t\b/i },
  { symbol: "MARUTI", name: "Maruti Suzuki", aliases: ["maruti", "maruti suzuki"], pattern: /\bmaruti\b/i },
  { symbol: "BAJFINANCE", name: "Bajaj Finance", aliases: ["bajaj finance", "bajfinance"], pattern: /\bbajaj finance\b|\bbajfinance\b/i },
  { symbol: "SUNPHARMA", name: "Sun Pharma", aliases: ["sun pharma", "sunpharma"], pattern: /\bsun pharma\w*\b|\bsunpharma\b/i },
  { symbol: "TATASTEEL", name: "Tata Steel", aliases: ["tata steel", "tatasteel"], pattern: /\btata steel\b|\btatasteel\b/i },
];
export const STOCKS = [...CORE_STOCKS, ...FNO_STOCKS.filter(stock => !CORE_STOCKS.some(core => core.symbol === stock.symbol))];
// Only stocks currently in NSE F&O: used by the mover scan, pre-open list and evening movers.
export const FNO_ONLY = STOCKS.filter(stock => stock.fno !== false);
const INDICES = [
  { symbol: "^NSEI", providerSymbol: "^NSEI", name: "Nifty 50", kind: "index", aliases: ["nifty", "nifty 50", "nifty50"] },
  { symbol: "^NSEBANK", providerSymbol: "^NSEBANK", name: "Bank Nifty", kind: "index", aliases: ["bank nifty", "banknifty", "nifty bank"] },
  { symbol: "^BSESN", providerSymbol: "^BSESN", name: "Sensex", kind: "index", aliases: ["sensex", "bse sensex"] },
  { symbol: "NIFTY_FIN_SERVICE.NS", providerSymbol: "NIFTY_FIN_SERVICE.NS", name: "Fin Nifty", kind: "index", aliases: ["fin nifty", "finnifty", "nifty fin", "nifty financial services"] },
];
const SECTORS = [
  ["Banks & finance", /\bbank(?:s|ing)?\b|\bfinancial\b|\bnbfc\b|\bhdfcbank\b|\bicici\b|\bsbi\b/i],
  ["IT services", /\bit sector\b|\bit stocks?\b|\binformation technology\b|\bsoftware\b|\btcs\b|\binfosys\b|\bwipro\b/i],
  ["Auto", /\bauto(?:mobile|motive)?s?\b|\bmaruti\b|\bvehicle\b/i],
  ["Pharma & healthcare", /\bpharma\w*\b|\bhealthcare\b|\bdrug\b/i],
  ["Metals", /\bsteel\b|\bmetals?\b|\baluminium\b|\bcopper\b/i],
  ["Energy & oil", /\benergy\b|\boil\b|\bcrude\b|\bpetroleum\b/i],
  ["FMCG & consumer", /\bfmcg\b|\bconsumer\b|\bitc\b|\bhindustan unilever\b/i],
  ["Real estate", /\brealty\b|\breal estate\b|\bhousing\b/i],
  ["Telecom", /\btelecom\b|\bairtel\b|\bjio\b/i],
  ["Infrastructure & defence", /\binfrastructure\b|\bdefen[cs]e\b|\blarsen\b|\brailway\b/i],
];
const round = number => Number(number.toFixed(2));
const stamp = date => new Date(date).toLocaleString("en-IN", { timeZone: TIMEZONE, hour12: true });
const day = date => new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(date));
const minute = date => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TIMEZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(date)).map(p => [p.type, p.value]));
  return Number(parts.hour) * 60 + Number(parts.minute);
};

// --- Natural-language stock detection ("when to buy reliance", "reliannce target?") ---
const ALL_KNOWN = () => [...STOCKS, ...INDICES];

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** Finds one known stock/index mentioned anywhere in a short message, allowing small typos in longer names. */
export function findKnownStock(text) {
  const clean = text.toLowerCase().replace(/[^a-z0-9& ]+/g, " ").replace(/\s+/g, " ").trim();
  const words = clean.split(" ").filter(Boolean);
  if (!words.length || words.length > 12) return null;
  const escape = value => value.replace(/[.*+?^${}()|[\]\\&]/g, "\\$&");
  // 1) Exact name anywhere in the sentence, longest alias first ("bank nifty" before "nifty").
  const aliases = ALL_KNOWN().flatMap(stock => stock.aliases.map(alias => ({ alias, stock }))).sort((a, b) => b.alias.length - a.alias.length);
  for (const { alias, stock } of aliases) {
    if (new RegExp(`(?:^| )${escape(alias)}(?: |$)`).test(clean)) return stock;
  }
  // 2) Small typos, only for names of 6+ letters so everyday words ("fifty", "lt") never match.
  const grams = [...words, ...words.slice(1).map((w, i) => `${words[i]} ${w}`)];
  let best = null;
  for (const { alias, stock } of aliases) {
    if (alias.length < 6) continue;
    const allowed = alias.length >= 8 ? 2 : 1;
    for (const gram of grams) {
      const distance = editDistance(gram, alias);
      if (distance <= allowed && (!best || distance < best.distance)) best = { stock, distance };
    }
  }
  return best?.stock || null;
}

/**
 * Price-alert commands:
 *   alert reliance above 1300 · /alert HDFC below 900 · alert me when tcs goes above ₹4,000
 *   /alerts (list) · /delalert 3 · /alert clear
 */
export function parseAlertCommand(text) {
  const value = text.trim().replace(/^\/(alerts?|delalert)@\w+/i, "/$1").replace(/\s+/g, " ");
  if (/^\/?(?:my )?alerts$/i.test(value)) return { type: "alerts-list" };
  if (/^\/?(?:alerts? clear|clear (?:all )?alerts)$/i.test(value)) return { type: "alerts-clear" };
  const del = value.match(/^\/?(?:delalert|(?:alert )?delete(?: alert)?|remove alert) #?(\d{1,9})$/i);
  if (del) return { type: "alerts-delete", id: Number(del[1]) };
  if (!/^\/?(?:alert|notify|remind)\b/i.test(value)) return null;
  const set = value.match(/^\/?(?:alert|notify|remind)(?: me)?(?: (?:when|if))? (.+?) (?:(?:goes|crosses|is|comes|falls|drops|rises|moves|trades) )?(above|below|over|under|>|<) ?(?:rs\.? ?|₹|inr ?)?([\d,]+(?:\.\d+)?)$/i);
  if (!set) return { type: "alerts-usage" };
  const target = Number(set[3].replace(/,/g, ""));
  const stockRequest = parseMarketRequest(set[1]);
  if (!Number.isFinite(target) || target <= 0) return { type: "alerts-usage" };
  if (stockRequest?.type !== "stock") return { type: "alerts-unknown-stock", query: set[1] };
  return { type: "alert-set", stock: stockRequest.stock, direction: /above|over|>/i.test(set[2]) ? "above" : "below", target };
}

export function parseMarketRequest(text) {
  const alert = parseAlertCommand(text);
  if (alert) return alert;
  const value = text.trim().replace(/^\/(stock|trending|trends)@\w+/i, "/$1");
  if (/^\/?(?:trending|trends)$/i.test(value)) return { type: "trending" };
  const command = value.match(/^\/stock(?:\s+(.+))?$/i);
  let query = (command ? command[1] || "" : value).trim().toLowerCase();
  query = query.replace(/^(?:tell me about|analyse|analyze|analysis of|stock)\s+/i, "").replace(/\s+(?:stock|analysis|plan|call put plan)[?!.]*$/i, "").replace(/[?!]+$/, "").trim();
  const known = [...STOCKS, ...INDICES].find(stock => stock.aliases.includes(query) || `${stock.symbol.toLowerCase()}.ns` === query);
  if (known) return { type: "stock", stock: known };
  // Sentences and typos: "should I buy reliance", "reliannce support level", "/stock hdfc target"
  // An explicit exchange ticker (RELIANCE.BO, INFY.NS) always wins over name matching.
  const mentioned = /\.(?:ns|bo)$/i.test(query) ? null : findKnownStock(query);
  if (mentioned) return { type: "stock", stock: mentioned };
  if (!command && query === value.toLowerCase()) return null;
  if (!query || query.length > 80 || !/^[a-z0-9 &.\-]+$/i.test(query)) return command ? { type: "usage" } : null;
  const exact = query.toUpperCase().match(/^([A-Z0-9][A-Z0-9&-]{0,24})\.(NS|BO)$/);
  if (exact) return { type: "stock", stock: { symbol: exact[1], providerSymbol: `${exact[1]}.${exact[2]}`, name: exact[1] } };
  if (/^[A-Z0-9][A-Z0-9&-]{0,24}$/.test(query.toUpperCase()) && (value.match(/\s([^ ]+)$/)?.[1] || "") === query.toUpperCase()) {
    return { type: "stock", stock: { symbol: query.toUpperCase(), name: query.toUpperCase() } };
  }
  return { type: "lookup", query };

}

export function rankTrends(news, now = new Date()) {
  const seen = new Set();
  const items = (news.india || []).filter(item => {
    const published = new Date(item.published).getTime();
    if (!item.title || !Number.isFinite(published) || published > now.getTime() || published < now.getTime() - 24 * 3600e3) return false;
    const key = item.title.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
  const rank = definitions => definitions.map(({ name, pattern }) => {
    const matches = items.filter(item => pattern.test(item.title));
    return { name, count: matches.length, sources: new Set(matches.map(item => item.source)).size, headline: matches[0]?.title, link: matches[0]?.link };
  }).filter(item => item.count > 0).sort((a, b) => b.count - a.count || b.sources - a.sources || a.name.localeCompare(b.name)).slice(0, 5);
  return { stocks: rank(STOCKS), sectors: rank(SECTORS.map(([name, pattern]) => ({ name, pattern }))), headlines: items.length };
}

export function formatTrends(news, now = new Date()) {
  const trends = rankTrends(news, now);
  const rows = list => list.length ? list.map(item => `• ${item.name}: ${item.count} headline(s), ${item.sources} source(s)`).join("\n") : "No matches in available headlines.";
  const examples = trends.stocks.filter(item => /^https?:\/\//i.test(item.link || "")).slice(0, 2).map(item => `${item.name}: ${item.headline.slice(0, 180)}\n${item.link}`).join("\n");
  return `🔥 STOCK & SECTOR NEWS TRENDS\n${stamp(now)} IST\n\nStocks\n${rows(trends.stocks)}\n\nSectors\n${rows(trends.sectors)}\n\n${trends.headlines} unique India headlines in the last 24h. Stocks use a curated watchlist; sectors use keyword matches. This measures news attention, not market-wide price or volume momentum, and is not a buy/sell signal.${examples ? `\n\nExamples\n${examples}` : ""}`;
}

export function parseStockChart(json, stock, now = new Date()) {
  const result = json.chart?.result?.[0];
  if (!result || !["EQUITY", "INDEX"].includes(result.meta?.instrumentType) || !["NSI", "NSE", "BSE", "BOM"].includes(result.meta.exchangeName) || result.meta.currency !== "INR") throw new Error("No verified Indian stock/index data for this symbol");
  if (result.meta.symbol?.toUpperCase() !== (stock.providerSymbol || `${stock.symbol}.NS`).toUpperCase()) throw new Error("Price source returned a different symbol");
  const q = result.indicators?.quote?.[0];
  const candles = (result.timestamp || []).map((time, i) => ({ time: time * 1000, high: q?.high?.[i], low: q?.low?.[i], close: q?.close?.[i], volume: q?.volume?.[i] }))
    .filter(c => [c.high, c.low, c.close].every(n => Number.isFinite(n) && n > 0) && c.high >= c.close && c.close >= c.low)
    .sort((a, b) => a.time - b.time);
  // Today's daily candle is incomplete before 15:30 IST. Never use it as yesterday's range.
  const complete = candles.filter(c => day(c.time) < day(now) || (day(c.time) === day(now) && minute(now) >= 930));
  const reference = complete.at(-1);
  const price = result.meta.regularMarketPrice;
  const marketTime = result.meta.regularMarketTime * 1000;
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(marketTime) || marketTime > now.getTime() + 60000) throw new Error("Quote or timestamp unavailable");
  // Only small, computed indicator values are kept (the quote is cached), not the raw year of candles.
  const { pattern, aliases, ...plain } = stock;
  return { ...plain, providerSymbol: stock.providerSymbol || `${stock.symbol}.NS`, kind: result.meta.instrumentType === "INDEX" ? "index" : "stock", name: result.meta.longName || result.meta.shortName || stock.name, price, marketTime, reference, indicators: computeIndicators(complete, price, now) };
}

const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * Plain technical read from completed daily candles (+ the latest price):
 * 50/200-day moving averages, 14-day RSI, 52-week range and last-session volume vs its 20-day average.
 * Any value without enough data is null and simply not shown.
 */
export function computeIndicators(candles, price, now = new Date()) {
  const closes = [...candles.map(c => c.close), price];
  const sma = n => closes.length >= n ? round(average(closes.slice(-n))) : null;
  let rsi = null;
  if (closes.length >= 15) {
    // Wilder's RSI over 14 periods.
    let gain = 0, loss = 0;
    for (let i = 1; i <= 14; i++) { const d = closes[i] - closes[i - 1]; gain += Math.max(d, 0); loss += Math.max(-d, 0); }
    gain /= 14; loss /= 14;
    for (let i = 15; i < closes.length; i++) { const d = closes[i] - closes[i - 1]; gain = (gain * 13 + Math.max(d, 0)) / 14; loss = (loss * 13 + Math.max(-d, 0)) / 14; }
    rsi = loss === 0 ? 100 : Math.round(100 - 100 / (1 + gain / loss));
  }
  const year = candles.filter(c => c.time >= now.getTime() - 365 * 24 * 3600e3);
  const high52 = year.length >= 20 ? round(Math.max(...year.map(c => c.high), price)) : null;
  const low52 = year.length >= 20 ? round(Math.min(...year.map(c => c.low), price)) : null;
  const volumes = candles.map(c => c.volume).filter(v => Number.isFinite(v) && v > 0);
  const volumeRatio = volumes.length >= 21 ? round(volumes.at(-1) / average(volumes.slice(-21, -1))) : null;
  return { sma50: sma(50), sma200: sma(200), rsi, high52, low52, volumeRatio };
}

export async function fetchStock(stock, fetcher = fetch, now = new Date()) {
  const response = await fetcher(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(stock.providerSymbol || stock.symbol + ".NS")}?range=1y&interval=1d`, {
    headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`Price source returned HTTP ${response.status}`);
  return parseStockChart(await response.json(), stock, now);
}

export function stockScenarios(quote, now = new Date()) {
  const ref = quote.reference;
  const age = now.getTime() - quote.marketTime;
  if (!ref || now.getTime() - ref.time > 7 * 24 * 3600e3 || age > 7 * 24 * 3600e3 || ref.high <= ref.low) return null;
  const pivot = (ref.high + ref.low + ref.close) / 3;
  const up = ref.high * 1.001, down = ref.low * 0.999;
  const upRisk = up - pivot, downRisk = pivot - down;
  // Avoid nonsensical levels when a split/corporate action makes reference data incomparable.
  if (Math.abs(quote.price / ref.close - 1) > 0.4 || down - 2 * downRisk <= 0) return null;
  return {
    referenceDate: day(ref.time),
    delayed: age > 15 * 60e3,
    call: { entry: round(up), stop: round(pivot), t1: round(up + upRisk), t2: round(up + 2 * upRisk) },
    put: { entry: round(down), stop: round(pivot), t1: round(down - downRisk), t2: round(down - 2 * downRisk) },
  };
}

/** Classic floor pivots from the last completed session: support S1/S2, resistance R1/R2. */
export function supportResistance(quote, now = new Date()) {
  const ref = quote.reference;
  if (!ref || ref.high <= ref.low || now.getTime() - ref.time > 7 * 24 * 3600e3) return null;
  if (Math.abs(quote.price / ref.close - 1) > 0.4) return null; // split / bad data: levels would be meaningless
  const p = (ref.high + ref.low + ref.close) / 3, range = ref.high - ref.low;
  return { s1: round(2 * p - ref.high), s2: round(p - range), r1: round(2 * p - ref.low), r2: round(p + range), pivot: round(p), referenceDate: day(ref.time) };
}

const money = (value, isIndex) => `${isIndex ? "" : "₹"}${Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const shortDate = isoDay => new Date(`${isoDay}T12:00:00+05:30`).toLocaleDateString("en-IN", { timeZone: TIMEZONE, day: "numeric", month: "short" });

/** Turns indicator numbers into short plain-English lines. Missing values are skipped. */
export function describeIndicators(ind, price, m = value => `₹${value}`) {
  if (!ind) return [];
  const lines = [];
  if (ind.sma50) {
    const above50 = price > ind.sma50;
    const longTerm = ind.sma200 ? ` and 200-day avg ${m(ind.sma200)}` : "";
    const up = above50 && (!ind.sma200 || ind.sma50 > ind.sma200);
    const down = !above50 && (!ind.sma200 || ind.sma50 < ind.sma200);
    lines.push(up ? `📈 Trend: Uptrend (above 50-day avg ${m(ind.sma50)}${longTerm})`
      : down ? `📉 Trend: Downtrend (below 50-day avg ${m(ind.sma50)}${longTerm})`
      : `↔️ Trend: Mixed (50-day avg ${m(ind.sma50)}${longTerm})`);
  }
  if (Number.isFinite(ind.rsi)) {
    lines.push(`💪 RSI ${ind.rsi}: ${ind.rsi >= 70 ? "overbought, may cool off" : ind.rsi <= 30 ? "oversold, may bounce" : "normal"}`);
  }
  if (ind.high52 && ind.low52 && ind.high52 > ind.low52) {
    const position = (price - ind.low52) / (ind.high52 - ind.low52);
    lines.push(`📍 52-week: ${m(ind.low52)} – ${m(ind.high52)} (${position >= 0.85 ? "near the high" : position <= 0.15 ? "near the low" : "in the middle"})`);
  }
  if (Number.isFinite(ind.volumeRatio)) {
    lines.push(`📊 Volume: ${ind.volumeRatio}× normal (${ind.volumeRatio >= 1.5 ? "high" : ind.volumeRatio <= 0.6 ? "low" : "normal"}) last session`);
  }
  return lines;
}

/** Simple, phone-friendly stock reply: price, trend, support/resistance, buy/sell levels, news. */
export function formatStockReport(quote, news, now = new Date()) {
  const isIndex = quote.kind === "index" || String(quote.symbol).startsWith("^");
  const m = value => money(value, isIndex);
  const scenarios = stockScenarios(quote, now);
  const levels = supportResistance(quote, now);
  const known = STOCKS.find(stock => stock.symbol === quote.symbol);
  const matches = (news.india || []).filter(item => {
    const published = new Date(item.published).getTime();
    return Number.isFinite(published) && published <= now.getTime() && published >= now.getTime() - 24 * 3600e3 && (known ? known.pattern.test(item.title) : item.title.toUpperCase().split(/[^A-Z0-9&-]+/).includes(quote.symbol));
  }).slice(0, 3);

  const ticker = isIndex ? quote.name : (quote.providerSymbol || `${quote.symbol}.NS`).replace(/\.NS$/, "");
  const when = new Date(quote.marketTime).toLocaleString("en-IN", { timeZone: TIMEZONE, day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
  // A quote stamped after 3:30 PM IST is the day's closing price, not a stale one.
  const closing = minute(quote.marketTime) >= 930 || day(quote.marketTime) < day(now);
  const lines = [
    `📊 ${quote.name}${isIndex ? "" : ` (${ticker})`}`,
    `💰 Price: ${m(round(quote.price))}${closing && scenarios?.delayed ? " (last close)" : ""}`,
    `🕒 ${when} IST · Yahoo Finance`,
  ];
  if (quote.symbol === "HDFCBANK") lines.push(`ℹ️ "HDFC" means HDFC Bank here.`);
  if (scenarios?.delayed && !closing) lines.push("⚠️ Price may be delayed. Check the live price before you trade.");

  const technicals = describeIndicators(quote.indicators, quote.price, m);
  if (technicals.length) lines.push("", ...technicals);

  if (levels) {
    lines.push("", `🟢 Support: ${m(levels.s1)} / ${m(levels.s2)}`, `🔴 Resistance: ${m(levels.r1)} / ${m(levels.r2)}`, `(from ${shortDate(levels.referenceDate)} high, low and close)`);
  }
  if (scenarios) {
    const { call, put } = scenarios;
    lines.push("",
      `📈 Buy idea: only if price goes above ${m(call.entry)} and stays there`,
      `   Stop-loss ${m(call.stop)} · Targets ${m(call.t1)} / ${m(call.t2)}`,
      `📉 Sell idea: only if price falls below ${m(put.entry)} and stays there`,
      `   Stop-loss ${m(put.stop)} · Targets ${m(put.t1)} / ${m(put.t2)}`,
      `⏸️ Between ${m(put.entry)} and ${m(call.entry)}: wait, no clear trade.`);
  } else {
    lines.push("", "Not enough recent price data to give levels right now.");
  }

  lines.push("", "📰 News (last 24h)", matches.length ? matches.map(item => `• ${item.title.slice(0, 160)} (${item.source})`).join("\n") : "No fresh news found.");
  lines.push("", `⚠️ For learning only, not investment advice. Levels are for the ${isIndex ? "index" : "stock"} price, not option premiums.`);
  return lines.join("\n");
}

// Resolve company names only against Indian exchanges; never silently choose an ambiguous match.
export async function resolveStock(query, fetcher = fetch) {
  const response = await fetcher(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=12&newsCount=0`, {
    headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) return { message: "Company search is temporarily unavailable. Use an exact NSE ticker with .NS or BSE code with .BO, e.g. /stock INFY.NS." };
  const payload = await response.json();
  const matches = (payload.quotes || []).filter(item => ["EQUITY", "INDEX"].includes(item.quoteType) && ["NSI", "NSE", "BSE", "BOM"].includes(item.exchange) && (/[.]NS$|[.]BO$/.test(item.symbol || "") || INDICES.some(index => index.providerSymbol === item.symbol)));
  const unique = [...new Map(matches.map(item => [item.symbol, item])).values()];
  if (unique.length === 1) {
    const match = unique[0];
    return { stock: { symbol: match.symbol.replace(/\.(NS|BO)$/, ""), providerSymbol: match.symbol, name: match.longname || match.shortname || match.symbol } };
  }
  return { message: unique.length ? `Several Indian listings match. Choose an exact ticker:\n${unique.slice(0, 6).map(item => `${item.longname || item.shortname || item.symbol} — /stock ${item.symbol}`).join("\n")}` : "No Indian stock/index match found. Try /stock followed by the exact NSE ticker (.NS) or BSE code (.BO)." };
}
