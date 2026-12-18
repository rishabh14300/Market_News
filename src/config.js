// All tunable settings live here.

const gnews = (q) =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-IN&gl=IN&ceid=IN:en`;

// News sources (RSS). Any feed that fails is skipped; the rest still work.
export const FEEDS = {
  india: [
    { name: "Economic Times", url: "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms" },
    { name: "Economic Times", url: "https://economictimes.indiatimes.com/markets/stocks/news/rssfeeds/2146842.cms" },
    { name: "LiveMint", url: "https://www.livemint.com/rss/markets" },
    { name: "Google News", url: gnews("Moneycontrol OR \"Business Standard\" stocks to watch when:1d") },
    { name: "Google News", url: gnews("Nifty OR Sensex OR \"Bank Nifty\" when:1d") },
    { name: "Google News", url: gnews("RBI OR SEBI OR FII OR \"F&O\" stock market when:1d") },
    // Single-stock events (FDA, orders, results, deals) for F&O stock alerts.
    { name: "Google News", url: gnews("shares USFDA OR \"order worth\" OR \"block deal\" OR \"bags order\" OR \"Q3 results\" OR surges OR plunges NSE when:1d") },
  ],
  us: [
    { name: "CNBC", url: "https://www.cnbc.com/id/100003114/device/rss/rss.html" },
    { name: "CNBC Markets", url: "https://www.cnbc.com/id/20910258/device/rss/rss.html" },
    { name: "MarketWatch", url: "https://feeds.content.dowjones.io/public/rss/mw_topstories" },
    { name: "Google News", url: gnews("Wall Street OR \"S&P 500\" OR Nasdaq OR \"Federal Reserve\" when:1d") },
  ],
  crypto: [
    { name: "CoinDesk", url: "https://www.coindesk.com/arc/outboundfeeds/rss/" },
    { name: "Cointelegraph", url: "https://cointelegraph.com/rss" },
  ],
  commodities: [
    { name: "Google News", url: gnews("gold price OR silver price OR MCX gold when:1d") },
    { name: "Google News", url: gnews("crude oil price OR OPEC when:1d") },
  ],
};

// Price symbols (Yahoo Finance). `alert` = % move from previous close that triggers an instant alert.
export const SYMBOLS = [
  // India / F&O
  { sym: "^NSEI", name: "Nifty 50", group: "india", alert: 1.2, pivots: true },
  { sym: "^NSEBANK", name: "Bank Nifty", group: "india", alert: 1.5, pivots: true },
  { sym: "NIFTY_FIN_SERVICE.NS", name: "Fin Nifty", group: "india", alert: 1.5, pivots: true },
  { sym: "^BSESN", name: "Sensex", group: "india", alert: 1.2 },
  { sym: "^INDIAVIX", name: "India VIX", group: "india", alert: 10 },
  { sym: "USDINR=X", name: "USD/INR", group: "india", alert: 0.6 },
  // USA
  { sym: "^GSPC", name: "S&P 500", group: "us", alert: 1.5 },
  { sym: "^IXIC", name: "Nasdaq", group: "us", alert: 2 },
  { sym: "^DJI", name: "Dow Jones", group: "us", alert: 1.5 },
  { sym: "^VIX", name: "US VIX", group: "us", alert: 15 },
  // Crypto
  { sym: "BTC-USD", name: "Bitcoin", group: "crypto", alert: 4 },
  { sym: "ETH-USD", name: "Ethereum", group: "crypto", alert: 5 },
  // Commodities
  { sym: "GC=F", name: "Gold ($/oz)", group: "commodities", alert: 1.5 },
  { sym: "SI=F", name: "Silver ($/oz)", group: "commodities", alert: 2.5 },
  { sym: "BZ=F", name: "Brent Crude", group: "commodities", alert: 3 },
];

// Headlines matching these get flagged as possibly urgent (then AI double-checks).
// Each pattern adds its weight; a headline scoring >= URGENT_SCORE is a candidate.
export const URGENT_SCORE = 3;
// ---- Single-stock (F&O) alerts ----
// A stock moving this much today (either way) is flagged, with matching headlines.
export const MOVER_PCT = 5;
// Headlines about one F&O stock scoring at least this are sent even before the price moves.
export const STOCK_NEWS_SCORE = 3;
// Lower bar for the morning brief's once-a-day "F&O stocks in the news before open" list.
export const PREOPEN_NEWS_SCORE = 2;
export const STOCK_EVENT_KEYWORDS = [
  [/\b(us ?fda|usfda)\b/i, 2],
  [/\b(approv(al|es|ed)|warning letter|import alert|form 483|eir|observations?)\b/i, 1],
  [/\b(bags?|wins?|won|secures?|bagged|receives?|gets?)\b.{0,40}\b(orders?|contracts?)\b/i, 2],
  [/\b(orders?|contracts?) (worth|valued)\b/i, 1],
  [/\b(net )?(profit|revenue|pat|ebitda|earnings)\b.{0,30}\b(jumps?|surges?|soars?|rises?|falls?|drops?|slumps?|plunges?|declines?|beats?|miss(es)?)\b/i, 2],
  [/\b(q[1-4]|results?)\b/i, 1],
  [/\b(upgrades?|downgrades?)\b/i, 1],
  [/\b(target price|price target)\b/i, 1],
  [/\b(block deal|bulk deal|stake sale|sells? stake|offloads?|pledge)\b/i, 2],
  [/\b(acquisition|acquires?|merger|demerger|buyback|open offer|delist)/i, 2],
  [/\b(raid|fraud|probe|searches|show[- ]cause|resigns?|resignation)\b/i, 2],
  [/\b(surges?|surging|jumps?|jumping|soars?|soaring|rall(y|ies|ying)|zooms?|skyrockets?|slumps?|plunges?|tanks?|crash(es)?|tumbles?|sinks?)\b[^.]{0,30}?\b([5-9]|[1-9]\d)(\.\d+)?\s?(%|per ?cent)/i, 3],
  [/\b(upper|lower) circuit\b/i, 3],
  [/\b(huge|heavy|massive) volumes?\b/i, 1],
  // Pricing power: a company changing its own fees, charges or prices (e.g. BSE raising options fees).
  [/\b(raises?|hikes?|cuts?|revises?|increases?|slashes?)\b.{0,40}\b(fees?|charges|(?<!target )prices?|tariffs?|rates)\b/i, 2],
  [/\b(transaction (charges|fees)|trading (charges|fees)|price hike|tariff hike|fee hike)\b/i, 1],
];

export const URGENT_KEYWORDS = [
  [/\b(rbi|reserve bank)\b.*\b(repo|rate|policy|mpc)\b/i, 3],
  [/\b(fed|fomc|powell)\b.*\b(rate|cut|hike|decision)\b/i, 3],
  [/\brate (cut|hike)\b/i, 2],
  [/\bsebi\b.*\b(ban|order|f&o|derivative|expiry|lot size|crackdown)\b/i, 3],
  [/\b(crash|plunge|plummet|tank|bloodbath|meltdown|freefall)/i, 3],
  [/\b(surge|soar|skyrocket|rally)\b.*\b(record|biggest|best)\b/i, 2],
  [/\b(all[- ]time high|record high|record low)\b/i, 2],
  [/\b(lower|upper) circuit\b|\btrading halt|\bcircuit breaker/i, 3],
  [/\btariffs?\b/i, 1],
  [/\b(war|missile|airstrike|invasion|attack)\b/i, 2],
  [/\bsanction/i, 1],
  [/\b(cpi|inflation|gdp|jobs report|nonfarm|payrolls)\b/i, 1],
  [/\b(budget|fiscal deficit)\b/i, 1],
  [/\b(recession|default|bankrupt|insolven)/i, 2],
  [/\b(hack|exploit|stolen)\b.*\b(crypto|exchange|bitcoin|defi)\b/i, 3],
  [/\b(etf)\b.*\b(approv|reject)/i, 2],
  [/\b(fii|fpi)\b.*\b(sell|outflow|dump)/i, 1],
  [/\b(emergency|unexpected|surprise|shock)\b/i, 1],
];

// How far back the alert job looks for fresh headlines (minutes).
export const ALERT_LOOKBACK_MIN = 75;
// Max AI alert messages per day (cost + noise guard).
export const MAX_ALERTS_PER_DAY = 8;

export const TIMEZONE = "Asia/Kolkata";
export const DEFAULT_MODEL = "claude-opus-5-5";
