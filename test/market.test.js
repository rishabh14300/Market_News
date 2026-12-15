import test from "node:test";
import assert from "node:assert/strict";
import { parseMarketRequest, resolveStock, rankTrends, formatTrends, parseStockChart, fetchStock, stockScenarios, formatStockReport } from "../src/market.js";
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
  assert.match(text, /STOCK, not option premiums/);
  assert.match(text, /No live options chain/);
  assert.match(text, /No matching news/);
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
  assert.equal(parseMarketRequest("/stock Tata Motors").type, "lookup");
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
