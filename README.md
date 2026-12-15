# 📈 Market News Bot (Telegram)

Sends you on Telegram:

| When (IST) | What |
|---|---|
| **08:45 AM** daily | 🌅 Morning brief: overnight US/global cues, crypto, gold/silver, **Nifty / Bank Nifty F&O outlook**, stocks that may go up / down, key pivot levels |
| **07:30 PM** daily | 🌆 Evening brief: how India closed and why, F&O setup for tomorrow, US session preview |
| **Every 10 min** | 🚨 Instant alert **only** if something big happens (RBI/Fed, SEBI F&O rules, war/geopolitical shock, crash, big crypto hack, or a big price move such as Nifty ±1.2%, Bitcoin ±4%, Silver ±2.5%) |

Covers: 🇮🇳 Nifty, Bank Nifty, Fin Nifty, Sensex, India VIX, USD/INR · 🇺🇸 S&P 500, Nasdaq, Dow, VIX · ₿ Bitcoin, Ethereum · 🥇 Gold, Silver, Brent crude.

Prices and pivot levels are calculated by code (exact numbers). The news summary, F&O bias and "may go up / may go down" stock lists are written by AI (Groq for free, or Claude) from that day's headlines.

---

## Setup (about 10 minutes)

### 1. Create your Telegram bot
1. In Telegram, open **@BotFather** → send `/newbot` → choose a name → copy the **bot token**.
2. Open your new bot and send it any message (e.g. `hi`).

### 2. Get your chat id
```powershell
cd D:\React\market-news-bot
copy .env.example .env
```
Put the bot token in `.env` as `TELEGRAM_BOT_TOKEN=...`, then:
```powershell
npm run chat-id
```
Copy the printed `TELEGRAM_CHAT_ID=...` line into `.env`.

### 3. AI key for summaries + F&O analysis (pick one)
- **Groq (free):** sign up at https://console.groq.com/keys, create a key, and put it in `.env` as `GROQ_API_KEY=...`.
- **Claude (paid, more detailed):** create a key at https://platform.claude.com and put it in `.env` as `ANTHROPIC_API_KEY=...`.

With no key the bot still works, but it sends plain headlines and prices with no F&O analysis. If both keys are set, Groq is used.

### 4. Try it locally
```powershell
npm run test-sources                          # checks feeds + prices, sends nothing
node src/index.js digest morning --dry-run    # prints the brief instead of sending
npm run morning                               # sends a real brief to Telegram
```

### 5. Run it automatically for free (GitHub Actions)
1. Create a **private** repo on GitHub and push this folder:
   ```powershell
   git init; git add .; git commit -m "Market news bot"
   git branch -M main
   git remote add origin https://github.com/<you>/market-news-bot.git
   git push -u origin main
   ```
2. On GitHub: **Settings → Secrets and variables → Actions → New repository secret**, add:
   - `TELEGRAM_BOT_TOKEN`
   - `TELEGRAM_CHAT_ID`
   - `GROQ_API_KEY` (free AI) **or** `ANTHROPIC_API_KEY` (Claude)
3. **Actions** tab → *Market News Bot* → **Run workflow** → pick `morning` to test.

After that it runs on its own; your PC doesn't need to be on.

---

## Cost
- **Telegram + GitHub Actions:** free. A private repo uses about 1,500 of the 2,000 free minutes a month.
- **Groq:** free. The bot makes roughly 5–20 AI calls a day, well within the free daily limits. If Groq returns a rate-limit error, the bot waits and retries, and if it still fails it sends the plain headline version instead.
- **Claude API (optional, instead of Groq):** with the default model `claude-opus-5-5`, roughly **$8–12 / month**. Each brief costs about $0.10, and Claude is only asked about an alert when a keyword or big price move fires.
  To make it much cheaper (under $1 / month), add a GitHub **variable** (not a secret) `CLAUDE_MODEL` = `claude-haiku-5-5`. The analysis will be a bit less detailed.

## Customise (`src/config.js`)
- `FEEDS`: news sources
- `SYMBOLS`: tracked indices and assets, plus the % move that triggers an instant alert (`alert`)
- `URGENT_KEYWORDS`: what counts as possibly urgent news
- `MAX_ALERTS_PER_DAY`: caps alert spam (default 8)
- Times: the `cron` lines in `.github/workflows/market-bot.yml` (IST, using timezone: Asia/Kolkata)

## Notes
- GitHub's scheduler can start runs 5–15 minutes late, so alerts arrive within roughly 10–25 minutes of the news.
- Some news sites block automated requests now and then; the bot skips any feed that fails and uses the rest.
- ⚠️ This is an automated news summary, **not investment advice**. F&O is high risk; always verify before trading.
