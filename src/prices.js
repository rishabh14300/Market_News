import { SYMBOLS } from "./config.js";

const round = (n, d = 2) => (n == null || Number.isNaN(n) ? null : Number(n.toFixed(d)));

async function fetchSymbol(s) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s.sym)}?range=10d&interval=1d`;
  try {
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const r = json.chart?.result?.[0];
    if (!r) throw new Error("no data");
    const q = r.indicators.quote[0];
    const candles = r.timestamp
      .map((t, i) => ({ t: t * 1000, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i] }))
      .filter((c) => c.c != null);
    if (candles.length < 2) throw new Error("not enough candles");

    const last = candles.at(-1);
    const prev = candles.at(-2);
    const price = r.meta.regularMarketPrice ?? last.c;
    const changePct = ((price - prev.c) / prev.c) * 100;

    // Classic floor pivots from the last session (used as F&O reference levels).
    let pivots = null;
    if (s.pivots) {
      const H = last.h, L = last.l, C = price;
      const P = (H + L + C) / 3;
      pivots = {
        P: round(P, 0),
        R1: round(2 * P - L, 0),
        R2: round(P + (H - L), 0),
        S1: round(2 * P - H, 0),
        S2: round(P - (H - L), 0),
      };
    }

    return {
      ...s,
      price: round(price),
      prevClose: round(prev.c),
      changePct: round(changePct),
      dayHigh: round(last.h),
      dayLow: round(last.l),
      high10d: round(Math.max(...candles.map((c) => c.h))),
      low10d: round(Math.min(...candles.map((c) => c.l))),
      marketTime: new Date((r.meta.regularMarketTime || last.t / 1000) * 1000),
      pivots,
    };
  } catch (err) {
    console.warn(`  ! price failed (${s.name}): ${err.message}`);
    return { ...s, error: err.message };
  }
}

export async function fetchPrices() {
  return Promise.all(SYMBOLS.map(fetchSymbol));
}

const fmt = (n) => (n == null ? "-" : n.toLocaleString("en-IN", { maximumFractionDigits: 2 }));
const arrow = (p) => (p > 0 ? "🟢▲" : p < 0 ? "🔴▼" : "⚪");

/** Plain-text price table for the Telegram message (numbers are exact, not AI-written). */
export function formatSnapshot(prices) {
  const groups = { india: "🇮🇳 India", us: "🇺🇸 USA", crypto: "₿ Crypto", commodities: "🥇 Commodities" };
  const lines = ["📊 MARKET SNAPSHOT"];
  for (const [g, label] of Object.entries(groups)) {
    const rows = prices.filter((p) => p.group === g && !p.error);
    if (!rows.length) continue;
    lines.push(`\n${label}`);
    for (const p of rows) {
      lines.push(`${arrow(p.changePct)} ${p.name}: ${fmt(p.price)} (${p.changePct > 0 ? "+" : ""}${p.changePct}%)`);
    }
  }
  const piv = prices.filter((p) => p.pivots);
  if (piv.length) {
    lines.push("\n🎯 F&O PIVOT LEVELS (from last session)");
    for (const p of piv) {
      const v = p.pivots;
      lines.push(`${p.name}: S2 ${fmt(v.S2)} | S1 ${fmt(v.S1)} | P ${fmt(v.P)} | R1 ${fmt(v.R1)} | R2 ${fmt(v.R2)}`);
    }
  }
  return lines.join("\n");
}

/** Compact data for the AI prompt. */
export function pricesForPrompt(prices) {
  return prices
    .filter((p) => !p.error)
    .map((p) => {
      let line = `${p.name}: ${p.price} (${p.changePct}% vs prev close ${p.prevClose}); day H/L ${p.dayHigh}/${p.dayLow}; 10-day H/L ${p.high10d}/${p.low10d}`;
      if (p.pivots) line += `; pivots S2 ${p.pivots.S2}, S1 ${p.pivots.S1}, P ${p.pivots.P}, R1 ${p.pivots.R1}, R2 ${p.pivots.R2}`;
      return line;
    })
    .join("\n");
}
