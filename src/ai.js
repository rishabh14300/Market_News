import Anthropic from "@anthropic-ai/sdk";
import { DEFAULT_MODEL } from "./config.js";

// Which AI to use: AI_PROVIDER=groq|claude, or auto-pick from whichever key is set (Groq first, it's free).
export function provider(env = process.env) {
  const p = (env.AI_PROVIDER || "").toLowerCase();
  if (p === "groq" || p === "claude") return p;
  if (env.GROQ_API_KEY) return "groq";
  if (env.ANTHROPIC_API_KEY) return "claude";
  return null;
}

export const aiEnabled = (env = process.env) => provider(env) !== null;

const MODEL = env => env.CLAUDE_MODEL || DEFAULT_MODEL;
const GROQ_MODEL = env => env.GROQ_MODEL || "openai/gpt-oss-120b";

const SYSTEM = `You are a sharp market analyst writing short Telegram briefings for an Indian retail trader who trades Nifty / Bank Nifty / Fin Nifty and stock F&O, and also follows US markets, crypto, gold and silver.

Rules:
- Plain text only (no markdown, no **, no #, no HTML). Use emojis and short lines so it reads well on a phone.
- Base every claim ONLY on the headlines and price data you are given. Never invent numbers, levels, events or stock names. If data is thin, say so briefly.
- For key levels use only the pivot / high / low numbers provided.
- When you say a stock or index may go up or down, give the news-based reason in a few words and label it as a bias, not a certainty.
- Be concise: whole message under 3000 characters.
- Do not add a disclaimer; one is appended automatically.`;

function headlinesBlock(news) {
  const labels = { india: "INDIA", us: "USA", crypto: "CRYPTO", commodities: "GOLD / SILVER / CRUDE" };
  return Object.entries(labels)
    .map(([k, label]) => {
      const items = news[k] || [];
      if (!items.length) return `${label}: (no fresh headlines)`;
      // Kept short so the prompt fits Groq's free-tier tokens-per-minute limit.
      return `${label}:\n` + items.slice(0, 15).map((n) => `- [${n.source}] ${n.title}${n.summary ? ` — ${n.summary.slice(0, 120)}` : ""}`).join("\n");
    })
    .join("\n\n");
}

async function askGroq(userPrompt, effort, env) {
  const body = {
    model: GROQ_MODEL(env),
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: userPrompt },
    ],
    max_completion_tokens: 4000,
  };
  if (GROQ_MODEL(env).startsWith("openai/gpt-oss")) body.reasoning_effort = effort; // low | medium | high

  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 429 && attempt < 3) {
      // Free-tier rate limit: wait as told (max 60s) and retry.
      const wait = Math.min(Number(res.headers.get("retry-after")) || 20, 60);
      console.warn(`  Groq rate limit, retrying in ${wait}s...`);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    const json = await res.json();
    if (!res.ok) throw new Error(`Groq error ${res.status}: ${json.error?.message || res.statusText}`);
    return (json.choices?.[0]?.message?.content || "").trim();
  }
}

// Telegram is sent as plain text, so strip any markdown the model adds anyway.
const plain = (t) => t.replace(/\*\*|__/g, "").replace(/^#{1,6}\s*/gm, "").replace(/`/g, "");

async function ask(userPrompt, effort = "medium", env = process.env) {
  if (provider(env) === "groq") return plain(await askGroq(userPrompt, effort, env));
  return plain(await askClaude(userPrompt, effort, env));
}

async function askClaude(userPrompt, effort, env) {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 20000, maxRetries: 0 });
  const response = await client.beta.messages.create({
    model: MODEL(env),
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort },
    system: SYSTEM,
    messages: [{ role: "user", content: userPrompt }],
  });
  if (response.stop_reason === "refusal") throw new Error("model declined the request");
  return response.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
}

export async function writeDigest({ edition, news, pricesText, dateLabel }, env = process.env) {
  const focus =
    edition === "morning"
      ? "This is the MORNING edition. Generation may be late: use the timestamp below and never imply pre-open data if generated after 9:15 AM IST. Focus on available overnight/global cues and distinguish reference scenarios from current-session results."
      : "This is the EVENING brief, sent after the Indian market closed (3:30 PM IST). Recap how India closed and why, then set up the US session tonight and tomorrow's Indian session.";

  const prompt = `${focus}
Date: ${dateLabel}

PRICE DATA (exact, from Yahoo Finance):
${pricesText}

HEADLINES:
${headlinesBlock(news)}

Write the brief with exactly these sections:

📰 TOP STORIES
4-6 most market-moving stories across all markets, one line each.

🇮🇳 INDIA F&O OUTLOOK
- Nifty bias (Bullish / Bearish / Sideways) + one-line reason, with support/resistance from the pivots given.
- Bank Nifty bias + reason + levels.
- India VIX read (what it means for option premiums: buyers vs sellers).

📈 STOCKS THAT MAY GO UP
Up to 5 Indian stocks (prefer F&O stocks) named in the headlines with positive triggers, format: NAME — reason.

📉 STOCKS THAT MAY GO DOWN
Up to 5 Indian stocks named in the headlines with negative triggers, same format.

🌎 GLOBAL / CRYPTO / METALS
2-4 lines: US market, Bitcoin, gold & silver and how they could affect India.

⏰ WATCH TODAY
Only upcoming events or data releases that are actually mentioned in the headlines above. Do not add generic items (like "watch for RBI commentary") or expiry days unless a headline mentions them.

If there are no stock-specific headlines for a section, write "No clear stock triggers in today's news."`;

  return ask(prompt, "medium", env);
}

/**
 * Bull vs bear debate for one stock/index: two AI analysts argue opposite sides
 * from the same verified report, then a third call judges the debate.
 * `report` is the plain-text stock report (price, quote time, matching news, levels).
 */
export async function writeStockDebate({ report }, env = process.env) {
  const rules = `Use ONLY the facts in the report below (price, support/resistance, buy/sell levels, news). Never invent news, numbers, results, targets or ratings. If there is no news, base it on the price levels.
Write in very simple English a beginner understands. No jargon. Exactly 2 bullet lines starting with "•", each under 90 characters.

REPORT:
${report}`;

  const [bull, bear] = await Promise.all([
    ask(`You are the BULL in a debate. Give the 2 best honest reasons this stock/index could go UP soon.\n\n${rules}`, "low", env),
    ask(`You are the BEAR in a debate. Give the 2 best honest reasons this stock/index could go DOWN soon.\n\n${rules}`, "low", env),
  ]);
  if (!bull || !bear) throw new Error("empty debate side");

  const verdict = await ask(`You are the neutral judge of this bull vs bear debate. Decide which side the report's facts support more.
Reply in very simple English, exactly 2 lines, no bullets:
Line 1: "Verdict: Bullish", "Verdict: Bearish" or "Verdict: Neutral", then " (Low/Medium/High confidence)".
Line 2: One short sentence why (under 110 characters).

BULL:
${bull}

BEAR:
${bear}

REPORT:
${report}`, "medium", env);

  return `⚔️ Bull vs Bear\n🐂 Why it may go up\n${bull}\n🐻 Why it may go down\n${bear}\n⚖️ ${verdict}`;
}

/** Returns alert text, or null if the AI judges nothing is truly market-moving. */
export async function writeAlert({ candidates, moves, pricesText }, env = process.env) {
  const prompt = `You are deciding whether to send an INSTANT alert to a trader's phone. Only alert for news that is likely to move Indian indices / F&O, US indices, crypto, gold or silver meaningfully TODAY (e.g. RBI/Fed decisions, SEBI F&O rule changes, war/geopolitical shocks, crashes, big policy or tariff moves, major stock-specific events in large F&O stocks, big crypto hacks/ETF decisions). Routine news, opinion pieces, previews and small moves are NOT alerts.

BIG PRICE MOVES DETECTED (already verified, past alert thresholds):
${moves.length ? moves.map((m) => `- ${m.name}: ${m.changePct}% (now ${m.price})`).join("\n") : "(none)"}

FRESH HEADLINES FLAGGED BY KEYWORDS:
${candidates.length ? candidates.map((n) => `- [${n.category}/${n.source}] ${n.title}${n.summary ? ` — ${n.summary.slice(0, 200)}` : ""}`).join("\n") : "(none)"}

CURRENT PRICES:
${pricesText}

If NOTHING deserves an instant alert, reply with exactly: NONE
Otherwise write the alert:
🚨 BREAKING: <one-line headline>
What happened: 1-2 lines
Likely impact: which index/stock/asset may go up or down and why (1-3 lines, label as bias)
F&O angle: what it may mean for Nifty/Bank Nifty or the stock's options (1-2 lines)
Include price moves above only if relevant. Max 900 characters.`;

  const text = await ask(prompt, "low", env);
  if (!text || /^NONE\b/i.test(text)) return null;
  return text;
}
