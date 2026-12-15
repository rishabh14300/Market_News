import { TIMEZONE } from "./config.js";

// Explicit aliases avoid interpreting ordinary conversation as ticker requests.
export const STOCKS = [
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
const INDICES = [
  { symbol: "^NSEI", providerSymbol: "^NSEI", name: "Nifty 50", kind: "index", aliases: ["nifty", "nifty 50", "nifty50"] },
  { symbol: "^NSEBANK", providerSymbol: "^NSEBANK", name: "Bank Nifty", kind: "index", aliases: ["bank nifty", "banknifty", "nifty bank"] },
  { symbol: "^BSESN", providerSymbol: "^BSESN", name: "Sensex", kind: "index", aliases: ["sensex", "bse sensex"] },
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

export function parseMarketRequest(text) {
  const value = text.trim().replace(/^\/(stock|trending|trends)@\w+/i, "/$1");
  if (/^\/?(?:trending|trends)$/i.test(value)) return { type: "trending" };
  const command = value.match(/^\/stock(?:\s+(.+))?$/i);
  let query = (command ? command[1] || "" : value).trim().toLowerCase();
  query = query.replace(/^(?:tell me about|analyse|analyze|analysis of|stock)\s+/i, "").replace(/\s+(?:stock|analysis|plan|call put plan)[?!.]*$/i, "").replace(/[?!]+$/, "").trim();
  const known = [...STOCKS, ...INDICES].find(stock => stock.aliases.includes(query) || `${stock.symbol.toLowerCase()}.ns` === query);
  if (known) return { type: "stock", stock: known };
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
  const candles = (result.timestamp || []).map((time, i) => ({ time: time * 1000, high: q?.high?.[i], low: q?.low?.[i], close: q?.close?.[i] }))
    .filter(c => [c.high, c.low, c.close].every(n => Number.isFinite(n) && n > 0) && c.high >= c.close && c.close >= c.low)
    .sort((a, b) => a.time - b.time);
  // Today's daily candle is incomplete before 15:30 IST. Never use it as yesterday's range.
  const complete = candles.filter(c => day(c.time) < day(now) || (day(c.time) === day(now) && minute(now) >= 930));
  const reference = complete.at(-1);
  const price = result.meta.regularMarketPrice;
  const marketTime = result.meta.regularMarketTime * 1000;
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(marketTime) || marketTime > now.getTime() + 60000) throw new Error("Quote or timestamp unavailable");
  return { ...stock, providerSymbol: stock.providerSymbol || `${stock.symbol}.NS`, kind: result.meta.instrumentType === "INDEX" ? "index" : "stock", name: result.meta.longName || result.meta.shortName || stock.name, price, marketTime, reference };
}

export async function fetchStock(stock, fetcher = fetch, now = new Date()) {
  const response = await fetcher(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(stock.providerSymbol || stock.symbol + ".NS")}?range=1mo&interval=1d`, {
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

export function formatStockReport(quote, news, now = new Date()) {
  const scenarios = stockScenarios(quote, now);
  const known = STOCKS.find(stock => stock.symbol === quote.symbol);
  const matches = (news.india || []).filter(item => {
    const published = new Date(item.published).getTime();
    return Number.isFinite(published) && published <= now.getTime() && published >= now.getTime() - 24 * 3600e3 && (known ? known.pattern.test(item.title) : item.title.toUpperCase().split(/[^A-Z0-9&-]+/).includes(quote.symbol));
  }).slice(0, 3);
  const quoteLink = `https://finance.yahoo.com/quote/${encodeURIComponent(quote.providerSymbol || quote.symbol + ".NS")}/`;
  const lines = [`📊 ${quote.name} (${quote.providerSymbol || quote.symbol + ".NS"})`, `Last reported stock price: INR ${round(quote.price)}`, `Quote time: ${stamp(quote.marketTime)} IST`, `Source: Yahoo Finance (may be delayed)`, quoteLink];
  if (quote.symbol === "HDFCBANK") lines.push('"HDFC" is treated as HDFC Bank (HDFCBANK).');
  lines.push("\nRecent matching news (last 24h)", matches.length ? matches.map(item => `• ${item.title.slice(0, 200)} (${item.source})${/^https?:\/\//i.test(item.link || "") ? `\n${item.link}` : ""}`).join("\n") : "No matching news found in available feeds.");
  if (!scenarios) {
    lines.push("\nNo entry/stop/target plan: insufficient, stale, flat-range or inconsistent price data.");
  } else {
    const { call, put } = scenarios;
    lines.push(`\nCONDITIONAL STOCK-PRICE SCENARIOS`, `Reference completed session: ${scenarios.referenceDate}.`, scenarios.delayed ? "Quote is older than 15 minutes. Reference levels only; refresh in your broker before the next session/trade." : "These are reference levels, not a live entry signal.",
      `Bullish / call-watch: only after price breaks and holds above ${call.entry}; stock-price invalidation ${call.stop}; hypothetical targets ${call.t1} / ${call.t2}.`,
      `Bearish / put-watch: only after price breaks and holds below ${put.entry}; stock-price invalidation ${put.stop}; hypothetical targets ${put.t1} / ${put.t2}.`,
      "Inside those entry levels: wait; no directional setup. If price has already passed an entry, do not treat it as a fresh trigger.",
      "Method: completed-session high/low ±0.1% entry buffer; (high + low + close)/3 invalidation; targets 1x / 2x entry-to-invalidation distance. Illustrative rules, not a validated strategy.");
  }
  lines.push("\nNo live options chain: F&O eligibility, strike, expiry, premium, liquidity and IV are unverified. All levels above refer to the STOCK, not option premiums (or the underlying INDEX for index requests). Call/put watches are conditional scenarios, not contract recommendations. Options can lose the full premium. Educational analysis; verify before trading.");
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
