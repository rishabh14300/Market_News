export class TelegramError extends Error {
  constructor(code, retryAfter = 30) {
    super(`Telegram request failed (${code})`);
    this.code = code;
    this.permanent = [400, 403].includes(code);
    this.retryAfter = retryAfter;
  }
}

// Preserve every character, including lines longer than Telegram's message limit.
export function splitMessage(text, max = 3800) {
  const parts = [];
  let current = "";
  for (const character of text) {
    if (current.length + character.length > max) { parts.push(current); current = ""; }
    current += character;
  }
  if (current) parts.push(current);
  return parts;
}

export async function telegram(env, method, payload, fetcher = fetch) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error("Telegram token is not configured");
  let response;
  try {
    response = await fetcher(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(15000),
    });
  } catch { throw new TelegramError("network"); }
  let body;
  try { body = await response.json(); } catch { throw new TelegramError("invalid-response"); }
  if (!response.ok || !body.ok) throw new TelegramError(body.error_code || response.status, Number(body.parameters?.retry_after) || 30);
  return body.result;
}

export const COMMANDS = [
  { command: "start", description: "Welcome and today's due briefs" },
  { command: "help", description: "Commands and examples" },
  { command: "stock", description: "Indian stock or index: /stock HDFC Bank" },
  { command: "alert", description: "Price alert: /alert RELIANCE above 1300" },
  { command: "alerts", description: "See and delete your price alerts" },
  { command: "trending", description: "Stock and sector news attention" },
  { command: "schedule", description: "Daily briefs and alert timings in IST" },
  { command: "status", description: "Bot operation and data limitations" },
  { command: "privacy", description: "What bot data is retained" },
];
export const MENU = { keyboard: [[{ text: "/trending" }, { text: "/stock NIFTY" }], [{ text: "/stock SENSEX" }, { text: "/help" }]], resize_keyboard: true, is_persistent: true };
