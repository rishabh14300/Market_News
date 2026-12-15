const MAX = 4000; // Telegram limit is 4096 characters per message

function split(text) {
  const parts = [];
  let cur = "";
  for (const line of text.split("\n")) {
    if ((cur + "\n" + line).length > MAX) {
      if (cur) parts.push(cur);
      cur = line.slice(0, MAX);
    } else {
      cur = cur ? `${cur}\n${line}` : line;
    }
  }
  if (cur) parts.push(cur);
  return parts;
}

export async function sendTelegram(text, chatId = process.env.TELEGRAM_CHAT_ID) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !chatId) throw new Error("TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must be set");

  for (const part of split(text)) {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: part, disable_web_page_preview: true }),
    });
    const json = await res.json();
    if (!json.ok) {
      const error = new Error(`Telegram error: ${json.description}`);
      error.permanent = [400, 403].includes(json.error_code);
      throw error;
    }
  }
}

/** Prints chat ids of anyone who messaged the bot recently (setup helper). */
export async function printChatIds() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("Set TELEGRAM_BOT_TOKEN first");
  const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates`);
  const json = await res.json();
  if (!json.ok) throw new Error(json.description);
  const chats = new Map();
  for (const u of json.result) {
    const chat = (u.message || u.channel_post || u.my_chat_member)?.chat;
    if (chat) chats.set(chat.id, chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(" ") || chat.username);
  }
  if (!chats.size) console.log("No messages found. Send any message (e.g. 'hi') to your bot in Telegram, then run again.");
  for (const [id, name] of chats) console.log(`TELEGRAM_CHAT_ID=${id}   (${name})`);
}

export async function getUpdates(offset = 0) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("Set TELEGRAM_BOT_TOKEN first");
  const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ offset, limit: 100, timeout: 0, allowed_updates: ["message"] }),
    signal: AbortSignal.timeout(30000),
  });
  const json = await res.json();
  if (!json.ok) throw new Error(`Telegram polling failed: ${json.description}`);
  return json.result;
}
