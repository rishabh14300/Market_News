import { parseMarketRequest } from "./market.js";
import { TIMEZONE } from "./config.js";

export function scheduleAt(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now).map(({ type, value }) => [type, value]));
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    due: [minutes >= 525 && "morning", minutes >= 1170 && "evening"].filter(Boolean),
  };
}

export async function catchUpDigests({ now = new Date(), load, send }) {
  const { date, due } = scheduleAt(now);
  for (const edition of due) {
    if (!load().digestsByDay?.[date]?.[edition]) await send(edition);
  }
}

export function isGreeting(text) {
  return /^(hi|hello|hey)[!.\s]*$/i.test(text.trim()) || /^\/start(?:@\w+)?$/i.test(text.trim());
}

export function basicReply(text) {
  const value = text.trim().toLowerCase().replace(/@\w+(?=\s|$)/g, "");
  if (/^(hi|hello|hey)[!.\s]*$/.test(value) || value === "/start") {
    return "Hi! I'm your Market News Bot. Briefs are scheduled at 8:45 AM and 7:30 PM IST, with breaking-news checks every 10 minutes. Send /trending for news trends or /stock HDFCBANK for a stock overview and conditional scenarios. Send /help or /schedule for details. Replies arrive on the next scheduled check.";
  }
  if (["/help", "help", "/schedule", "schedule"].includes(value)) {
    return "Morning brief: 8:45 AM IST. Evening brief: 7:30 PM IST. Breaking news: checked every 10 minutes, sent only when important. Missed briefs for today are retried on the next run. Say hi to receive today's due briefs in this chat. Use /trending or /stock HDFCBANK (also try HDFC or Infosys). Stock scenarios use stock-price levels, not option premiums. GitHub may delay runs.";
  }
  if (/^(thanks|thank you)[!.\s]*$/.test(value)) return "You're welcome!";
  return "I can help with hi, /help, /schedule, /trending and /stock NSE_SYMBOL. I don't support general chat yet.";
}

export async function replyToUpdates({ updates, load, save, send, catchUp = async () => {}, marketReply }) {
  for (const update of updates) {
    const state = load();
    if (update.update_id < (state.telegramOffset || 0)) continue;
    const message = update.message;
    if (message?.chat?.type === "private" && typeof message.text === "string" && !message.from?.is_bot) {
      try {
        const request = parseMarketRequest(message.text);
        const response = request && marketReply ? await marketReply(request) : basicReply(message.text);
        await send(response, message.chat.id);
        if (isGreeting(message.text)) await catchUp(message.chat.id);
      } catch (error) {
        // A blocked/deleted chat must not prevent all later users from getting replies.
        if (!error.permanent) throw error;
        console.warn("Skipping unavailable Telegram chat.");
      }
    }
    const latest = load();
    latest.telegramOffset = update.update_id + 1;
    save(latest);
  }
}
