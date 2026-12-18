import test from "node:test";
import assert from "node:assert/strict";
import { parseMarketRequest, resolveStock, rankTrends, formatTrends, parseStockChart, fetchStock, stockScenarios, formatStockReport, supportResistance, findKnownStock, computeIndicators, describeIndicators, STOCKS } from "../src/market.js";

const average = values => values.reduce((a, b) => a + b, 0) / values.length;
const round2 = n => Number(n.toFixed(2));
const pick = r => ({ type: r.type, symbol: r.stock?.symbol, direction: r.direction, target: r.target });
import { replyToUpdates } from "../src/automation.js";

const stock = { symbol: "HDFCBANK", name: "HDFC Bank" };
const now = new Date("2026-12-15T12:00:00+05:30");
function fixture() {
  return { chart: { result: [{ meta: { symbol: "HDFCBANK.NS", instrumentType: "EQUITY", exchangeName: "NSI", currency: "INR", regularMarketPrice: 103, regularMarketTime: now.getTime() / 1000 }, timestamp: [new Date("2026-12-14T09:15:00+05:30").getTime() / 1000, new Date("2026-12-15T09:15:00+05:30").getTime() / 1000], indicators: { quote: [{ high: [110, 120], low: [90, 95], close: [100, 103] }] } }] } };
}
const headline = (title, source = "A", time = now, link = "https://example.com/news") => ({ title, source, published: time, link });

test("known names, explicit arbitrary NSE tickers and malformed requests", () => {
  assert.equal(parseMarketRequest("HDFC").stock.symbol, "HDFCBANK");
  assert.equal(parseMarketRequest("tell me about Infosys").stock.symbol, "INFY");
  assert.equal(parseMarketRequest("/stock@my_bot HDFCBANK.NS").stock.symbol, "HDFCBANK");
  assert.equal(parseMarketRequest("/stock ASIANPAINT").stock.symbol, "ASIANPAINT");
  assert.equal(parseMarketRequest("/stock").type, "usage");
  assert.equal(parseMarketRequest("/stock https://example.com").type, "usage");
  assert.equal(parseMarketRequest("/trending").type, "trending");
  assert.equal(parseMarketRequest("hi"), null);
  assert.equal(parseMarketRequest("anything else"), null);
});

test("trends count distinct recent headlines and do not claim price momentum", () => {
  const news = { india: [headline("HDFC Bank earnings rise"), headline("HDFC Bank earnings rise", "B"), headline("HDFC Bank board meeting", "B"), headline("HDFC Bank old news", "C", new Date("2026-12-12")), headline("HDFC Bank future news", "D", new Date("2026-12-20")), headline("HDFC Bank undated", "D", undefined), headline("Infosys IT sector contract", "C")] };
  news.india[5].published = null;
  const trends = rankTrends(news, now);
  assert.equal(trends.stocks[0].name, "HDFC Bank");
  assert.equal(trends.stocks[0].count, 2);
  assert.equal(trends.stocks[0].sources, 2);
  assert.equal(trends.headlines, 3);
  assert.match(formatTrends(news, now), /not market-wide price or volume momentum/);
  assert.match(formatTrends({}, now), /No matches/);
});

test("intraday incomplete candle is excluded; after close the completed session is usable", () => {
  const json = fixture();
  const quote = parseStockChart(json, stock, now);
  assert.equal(quote.reference.high, 110);
  assert.equal(parseStockChart(json, stock, new Date("2026-12-15T19:30:00+05:30")).reference.high, 120);
  json.chart.result[0].meta.symbol = "OTHER.NS";
  assert.throws(() => parseStockChart(json, stock, now), /different symbol/);
});

test("invalid exchange, missing timestamps and invalid candles are rejected or suppress plan", () => {
  const json = fixture();
  json.chart.result[0].meta.exchangeName = "NYQ";
  assert.throws(() => parseStockChart(json, stock, now), /Indian/);
  json.chart.result[0].meta.exchangeName = "NSI";
  delete json.chart.result[0].meta.regularMarketTime;
  assert.throws(() => parseStockChart(json, stock, now), /timestamp/);
  const invalid = fixture(); invalid.chart.result[0].indicators.quote[0].high = [null, null];
  assert.equal(stockScenarios(parseStockChart(invalid, stock, now), now), null);
});

test("scenario levels use reference range with correctly ordered stops and targets", () => {
  const quote = parseStockChart(fixture(), stock, now);
  const plan = stockScenarios(quote, now);
  assert.equal(plan.referenceDate, "2026-12-14");
  assert.equal(plan.call.entry, 110.11); assert.equal(plan.put.entry, 89.91);
  assert.ok(plan.call.stop < plan.call.entry && plan.call.entry < plan.call.t1 && plan.call.t1 < plan.call.t2);
  assert.ok(plan.put.stop > plan.put.entry && plan.put.entry > plan.put.t1 && plan.put.t1 > plan.put.t2);
  const text = formatStockReport(quote, {}, now);
  assert.match(text, /not option premiums/);
  assert.match(text, /not investment advice/);
  assert.match(text, /No fresh news found/);
});

test("simple stock reply shows price, support/resistance, buy/sell levels and news", () => {
  const quote = parseStockChart(fixture(), stock, now);
  // Reference 14 Dec: high 110, low 90, close 100 -> pivot 100, S1 90, S2 80, R1 110, R2 120
  assert.deepEqual(supportResistance(quote, now), { s1: 90, s2: 80, r1: 110, r2: 120, pivot: 100, referenceDate: "2026-12-14" });
  const text = formatStockReport(quote, { india: [headline("HDFC Bank wins big order", "LiveMint")] }, now);
  assert.match(text, /💰 Price: ₹103/);
  assert.match(text, /🟢 Support: ₹90 \/ ₹80/);
  assert.match(text, /🔴 Resistance: ₹110 \/ ₹120/);
  assert.match(text, /📈 Buy idea: only if price goes above ₹110\.11/);
  assert.match(text, /📉 Sell idea: only if price falls below ₹89\.91/);
  assert.match(text, /• HDFC Bank wins big order \(LiveMint\)/);
  assert.ok(text.length < 1200, "reply stays short");
  // Indices show points, not rupees.
  assert.doesNotMatch(formatStockReport({ ...quote, symbol: "^NSEI", kind: "index", name: "Nifty 50" }, {}, now), /₹/);
  // Bad data: no levels instead of made-up ones.
  assert.equal(supportResistance({ ...quote, price: 20 }, now), null);
});

test("indicators: trend, RSI, 52-week range and volume in plain words", () => {
  const day = 24 * 3600e3, start = now.getTime() - 260 * day;
  // Steady uptrend from 100 to ~229 with rising closes; last session volume is 3x normal.
  const candles = Array.from({ length: 260 }, (_, i) => ({ time: start + i * day, high: 101 + i * 0.5, low: 99 + i * 0.5, close: 100 + i * 0.5, volume: i === 259 ? 3000 : 1000 }));
  const ind = computeIndicators(candles, 230, now);
  assert.equal(ind.sma50, round2(average(candles.slice(-49).map(c => c.close).concat(230))));
  assert.ok(ind.sma50 > ind.sma200);
  assert.equal(ind.rsi, 100); // only up-days
  assert.equal(ind.volumeRatio, 3);
  const text = describeIndicators(ind, 230).join("\n");
  assert.match(text, /📈 Trend: Uptrend/);
  assert.match(text, /RSI 100: overbought/);
  assert.match(text, /52-week: .* \(near the high\)/);
  assert.match(text, /Volume: 3× normal \(high\)/);
  // Too little history: nothing is shown rather than a made-up value.
  assert.deepEqual(computeIndicators(candles.slice(-5), 230, now), { sma50: null, sma200: null, rsi: null, high52: null, low52: null, volumeRatio: null });
  assert.deepEqual(describeIndicators(null, 230), []);
  // A downtrend reads as a downtrend, and oversold RSI says so.
  const down = candles.map((c, i) => ({ ...c, close: 300 - i * 0.5, high: 301 - i * 0.5, low: 299 - i * 0.5 }));
  assert.match(describeIndicators(computeIndicators(down, 170, now), 170).join("\n"), /📉 Trend: Downtrend[\s\S]*oversold, may bounce[\s\S]*near the low/);
});

test("~200 F&O stocks are recognised by ticker, name and nickname", async () => {
  assert.ok(STOCKS.length >= 180);
  for (const [text, symbol] of [["zomato target", "ETERNAL"], ["when to buy tata motors", "TMPV"], ["adani", "ADANIENT"], ["vodafone idea support", "IDEA"],
    ["hdfc life", "HDFCLIFE"], ["sbi card", "SBICARD"], ["bajaj auto", "BAJAJ-AUTO"], ["muthot finance", "MUTHOOTFIN"], ["fin nifty view", "NIFTY_FIN_SERVICE.NS"], ["bank of india", "BANKINDIA"], ["union bank of india", "UNIONBANK"],
    ["swiggy", "SWIGGY"], ["ltimindtree", "LTM"], ["bank of maharashtra", "MAHABANK"], ["icici pru life", "ICICILIFE"], ["max life", "MFSL"], ["irctc", "IRCTC"], ["M&M", "M&M"]]) {
    assert.equal(parseMarketRequest(text)?.stock?.symbol, symbol, text);
  }
  // Tickers that are everyday words are not matched on their own.
  for (const text of ["i have an idea", "oil prices today", "persistent selling by fii", "set sail", "what to buy today"]) assert.equal(parseMarketRequest(text), null, text);
  // F&O-only list (from NSE's Dec 2026 fo_mktlots.csv) excludes stocks that left F&O but keeps them askable.
  const { FNO_ONLY } = await import("../src/market.js");
  assert.ok(FNO_ONLY.length >= 217);
  assert.equal(FNO_ONLY.some(s => s.symbol === "IRCTC"), false);
  for (const text of ["I have amber alert today", "LTM revenue grew 10%", "the cub reporter"]) assert.equal(parseMarketRequest(text), null, text);
  // Every entry is usable for headline matching.
  assert.ok(STOCKS.every(stock => stock.pattern instanceof RegExp && stock.aliases.length));
  assert.ok(STOCKS.find(s => s.symbol === "ETERNAL").pattern.test("Zomato shares jump 5%"));
});

test("price alert commands are understood", () => {
  assert.deepEqual(pick(parseMarketRequest("alert reliance above 1300")), { type: "alert-set", symbol: "RELIANCE", direction: "above", target: 1300 });
  assert.deepEqual(pick(parseMarketRequest("alert me when tcs goes above ₹4,000")), { type: "alert-set", symbol: "TCS", direction: "above", target: 4000 });
  assert.deepEqual(pick(parseMarketRequest("notify zomato < 250")), { type: "alert-set", symbol: "ETERNAL", direction: "below", target: 250 });
  assert.deepEqual(pick(parseMarketRequest("/alert@my_bot HDFC below 900.5")), { type: "alert-set", symbol: "HDFCBANK", direction: "below", target: 900.5 });
  assert.equal(parseMarketRequest("/alerts").type, "alerts-list");
  assert.equal(parseMarketRequest("my alerts").type, "alerts-list");
  assert.deepEqual(parseMarketRequest("/delalert 3"), { type: "alerts-delete", id: 3 });
  assert.equal(parseMarketRequest("/alert clear").type, "alerts-clear");
  assert.equal(parseMarketRequest("/alert").type, "alerts-usage");
  assert.equal(parseMarketRequest("alert reliance").type, "alerts-usage");
  assert.equal(parseMarketRequest("alert blahblah above 10").type, "alerts-unknown-stock");
});

test("stock questions in normal sentences and with typos are understood", () => {
  for (const [text, symbol] of [
    ["reliance when to buy", "RELIANCE"], ["Should I buy Reliance?", "RELIANCE"], ["reliannce", "RELIANCE"],
    ["infosis target", "INFY"], ["bank nifty support", "^NSEBANK"], ["nifty view today", "^NSEI"],
    ["what is support of hdfc bank", "HDFCBANK"], ["sell tata steel?", "TATASTEEL"], ["/stock reliance target", "RELIANCE"],
  ]) assert.equal(parseMarketRequest(text)?.stock?.symbol, symbol, text);
  // Everyday chat must not be mistaken for a stock.
  for (const text of ["fifty people", "it is a good day", "I want to learn trading", "hi", "anything else"]) assert.equal(parseMarketRequest(text), null, text);
  assert.equal(findKnownStock("a very long message ".repeat(5) + "reliance"), null, "long messages are ignored");
});

test("stale prices are labelled and unusable ranges suppress numerical plans", () => {
  const quote = parseStockChart(fixture(), stock, now);
  assert.equal(stockScenarios({ ...quote, marketTime: now.getTime() - 16 * 60e3 }, now).delayed, true);
  assert.equal(stockScenarios(quote, new Date("2026-12-30")), null);
  assert.equal(stockScenarios({ ...quote, price: 20 }, now), null);
  assert.equal(stockScenarios({ ...quote, reference: { ...quote.reference, high: 100, low: 100 } }, now), null);
});

test("price-source failures and mismatched payloads do not produce a fabricated plan", async () => {
  await assert.rejects(fetchStock(stock, async () => ({ ok: false, status: 429 }), now), /HTTP 429/);
  const quote = await fetchStock(stock, async () => ({ ok: true, json: async () => fixture() }), now);
  assert.equal(quote.price, 103);
});

test("stock and trending requests reply to the correct person without triggering catch-up", async () => {
  let state = {}, sent = [], requested = [];
  await replyToUpdates({
    updates: ["HDFC", "/trending", "/stock"].map((text, i) => ({ update_id: i + 1, message: { text, chat: { id: 42 + i, type: "private" } } })),
    load: () => structuredClone(state), save: value => { state = value; },
    send: async (text, chat) => sent.push([text, chat]),
    catchUp: async () => assert.fail("Stock requests must not send unrelated briefs"),
    marketReply: async request => { requested.push(request.type); return request.type; },
  });
  assert.deepEqual(requested, ["stock", "trending", "usage"]);
  assert.deepEqual(sent, [["stock", 42], ["trending", 43], ["usage", 44]]);
  assert.equal(state.telegramOffset, 4);
});


test("indices and BSE tickers route explicitly; company-name lookup requires disambiguation", async () => {
  assert.equal(parseMarketRequest("Nifty").stock.providerSymbol, "^NSEI");
  assert.equal(parseMarketRequest("Bank Nifty").stock.providerSymbol, "^NSEBANK");
  assert.equal(parseMarketRequest("Sensex").stock.providerSymbol, "^BSESN");
  assert.equal(parseMarketRequest("/stock RELIANCE.BO").stock.providerSymbol, "RELIANCE.BO");
  assert.equal(parseMarketRequest("/stock Example Company").type, "lookup");
  const fetcher = async () => Response.json({ quotes: [
    { symbol: "EXAMPLE.NS", shortname: "Example", quoteType: "EQUITY", exchange: "NSI" },
    { symbol: "EXAMPLE.BO", shortname: "Example", quoteType: "EQUITY", exchange: "BSE" },
    { symbol: "FOREIGN", quoteType: "EQUITY", exchange: "NYQ" },
  ] });
  const result = await resolveStock("Example", fetcher);
  assert.equal(result.stock, undefined); assert.match(result.message, /Choose an exact ticker/); assert.doesNotMatch(result.message, /FOREIGN/);
  const json = fixture(); Object.assign(json.chart.result[0].meta, { symbol: "RELIANCE.BO", exchangeName: "BSE" });
  assert.equal(parseStockChart(json, { symbol: "RELIANCE", providerSymbol: "RELIANCE.BO" }, now).providerSymbol, "RELIANCE.BO");
});

test("stock-news scoring flags real events, not lists or routine moves", async () => {
  const { stockNewsScore, isStockNews, matchStock, moveStep, fetchMoves } = await import("../src/movers.js");
  for (const title of ["Zydus Lifesciences receives USFDA EIR for Ahmedabad plant", "BEL bags orders worth Rs 572 crore", "Tata Steel Q3 results: net profit jumps 40%", "Zydus Lifesciences surges 8% on huge volumes"]) assert.ok(isStockNews({ title }), title);
  for (const title of ["Pharma stocks in focus: Zydus Life, Unichem and Glenmark", "Stocks to watch today: Zydus, Infosys", "Reliance shares rise 1.2% in early trade", "Jefferies upgrades Infosys, raises target price"]) assert.ok(!isStockNews({ title }), title);
  assert.equal(stockNewsScore({ title: "Nifty ends flat" }), 0);
  assert.equal(matchStock({ title: "Zydus gets USFDA nod" }, STOCKS).symbol, "ZYDUSLIFE");
  assert.equal(moveStep(6.4), moveStep(9.9)); assert.notEqual(moveStep(6.4), moveStep(10.1)); assert.notEqual(moveStep(6), moveStep(-6));
  // Batches of 20; bad rows and failed batches are skipped.
  const urls = [];
  const fake = async url => { urls.push(url); if (urls.length === 2) throw new Error("down");
    const syms = decodeURIComponent(url.split("symbols=")[1].split("&")[0]).split(",");
    return { ok: true, json: async () => Object.fromEntries(syms.map((s, i) => [s, i === 0 ? { close: [null] } : { close: [110], chartPreviousClose: 100, timestamp: [1797502174] }])) }; };
  const out = await fetchMoves(STOCKS.slice(0, 45), { fetchImpl: fake });
  assert.equal(urls.length, 3);
  assert.equal(out.length, 19 + 4);
  assert.equal(out[0].changePct, 10);
});

test("evening brief section lists top F&O gainers and losers with a reason line", async () => {
  const { formatDayMovers } = await import("../src/movers.js");
  const moves = [
    { symbol: "ZYDUSLIFE", name: "Zydus Lifesciences", price: 1333.5, changePct: 6.41 },
    { symbol: "GLENMARK", name: "Glenmark", price: 3291, changePct: 5.31 },
    { symbol: "TCS", name: "TCS", price: 4000, changePct: 0.2 },
    { symbol: "PATANJALI", name: "Patanjali Foods", price: 313, changePct: -5.15 },
    { symbol: "INFY", name: "Infosys", price: 1500, changePct: -1.1 },
  ];
  const headlines = [{ title: "Zydus Lifesciences surges 8% on huge volumes; here's why", source: "BS" }, { title: "Pharma stocks in focus: Zydus Life, Glenmark", source: "CNBC" }];
  const text = formatDayMovers(moves, headlines, STOCKS, 2);
  assert.match(text, /^🏆 TODAY'S F&O MOVERS\n📈 Top gainers\n• Zydus Lifesciences \+6\.4% \(₹1,333\.5\)\n   Zydus Lifesciences surges 8%/);
  assert.match(text, /• Glenmark \+5\.3% \(₹3,291\)\n   Pharma stocks in focus/, "a headline already used is not repeated");
  assert.match(text, /📉 Top losers\n• Patanjali Foods −5\.2% \(₹313\)\n• Infosys −1\.1%/);
  assert.doesNotMatch(text, /TCS/, "only the top 2 each side");
  assert.equal(formatDayMovers([], headlines, STOCKS), "");
  assert.equal(formatDayMovers(null, headlines, STOCKS), "");
});

test("pre-open list catches company news from the evening before (the BSE fee case), not exchange mentions", async () => {
  const { formatPreOpenNews } = await import("../src/movers.js");
  const h = (title, source = "BS") => ({ title, source, published: "2026-12-17T14:00:00Z" });
  const text = formatPreOpenNews([
    h("BSE raises options transaction fees to match NSE, cuts cash segment charges"),
    h("BSE Revises Trading Fees From January 1: Will investors have to pay more?"),
    h("BSE Sensex ends 300 points higher"), h("Stocks listed on BSE and NSE fell today"),
    h("Airtel hikes mobile tariffs by 15%", "ET"), h("Sensex, Nifty close flat"),
  ], STOCKS);
  assert.match(text, /^📌 F&O STOCKS IN THE NEWS BEFORE OPEN\n/);
  assert.match(text, /• BSE Ltd: BSE raises options transaction fees/);
  assert.equal((text.match(/BSE Ltd/g) || []).length, 1, "one line per stock");
  assert.match(text, /• Bharti Airtel: Airtel hikes mobile tariffs/);
  assert.doesNotMatch(text, /Sensex ends|listed on BSE/);
  assert.match(text, /wait for the first 15 minutes/);
  assert.equal(formatPreOpenNews([h("Sensex, Nifty close flat")], STOCKS), "");
  // "BSE shares" headlines map to BSE Ltd; plural aliases work.
  assert.equal(STOCKS.find(s => s.symbol === "BSE").pattern.test("Why are BSE shares rallying over 5% today?"), true);
});
