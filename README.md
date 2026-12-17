# 📈 Market News Bot (Telegram)

## Cloudflare webhook mode

For responsive private-chat replies and Cloudflare-managed schedules, follow [the Cloudflare deployment guide](docs/CLOUDFLARE.md). It includes account setup, persistent D1 storage, a durable queue, webhook verification, command menus, and safe cutover from GitHub polling. Pushing this repository alone does not deploy the Worker. The GitHub setup below is the legacy polling runtime.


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

## Telegram replies and missed briefs

Every 10-minute run reads private Telegram messages, retries today's missed briefs for the configured chat, and checks breaking news. GitHub scheduling delays also affect replies.

- Say `hi`, `hello`, `hey`, or `/start` to receive a greeting and today's due briefs in your own chat.
- Before 8:45 AM IST: greeting only. From 8:45 AM: morning brief. From 7:30 PM: both morning and evening briefs, unless already delivered to that person today.
- `/help` and `/schedule` explain the schedule; `thanks` gets a basic reply.
- Messaging the bot does not subscribe that person to future automatic broadcasts. Those still go to `TELEGRAM_CHAT_ID`.
- A late run sends any missing editions for the current IST date. A newly generated late brief uses data available at generation time; it does not reconstruct historical prices. Once generated, today's edition is reused for other people.
- Delivery records and incoming-message offsets are saved in the Actions cache. Cache loss or interruption after Telegram accepts a message can cause duplicates. On first deployment, old deliveries have no per-edition record and may be sent again.
- Replies use Telegram polling (`getUpdates`); the bot must not have an active webhook or another polling process.

Local combined check: `npm run tick`. Offline behavior tests: `npm test`.

## Trending stocks, sectors and stock requests

To avoid flooding users, the bot pushes only the two daily briefs and important breaking-news alerts (max 8 a day). Stock/sector trends are **not** broadcast automatically; they are sent only when someone asks with `/trending`.

Users can ask about any of ~200 F&O stocks by name or nickname, even with small typos ("when to buy tata motors", "zomato support", "reliannce"). The reply shows price, trend (50/200-day average), RSI, 52-week range, volume, support/resistance, buy/sell levels and news.

**F&O mover alerts** (Cloudflare mode only): when any F&O stock moves 5% or more during market hours, the bot sends the move, the volume vs normal, and the headlines behind it (or says no news was found). Important stock news such as USFDA actions, big orders, results and deals is sent even before the price moves. These share the daily limit of 8 alerts.

**Price alerts** (Cloudflare mode only): `alert RELIANCE above 1300` messages only that user when the price crosses the level. `/alerts` lists them and `/delalert 3` deletes one. They're checked every 10 minutes in market hours, fire once, and are limited to 10 per user.

`/stock` replies also include a **bull vs bear debate** when an AI key is set: one AI analyst argues why the stock could go up, another why it could go down, both using only the report's price, levels and news, and a third call gives a verdict (Bullish / Bearish / Neutral, with confidence and the level to watch). The debate is cached for an hour per stock, so repeat requests don't use extra AI quota. If the AI is unavailable, the plain report is sent.

- `/trending` or `trending`: get a trends update in your private chat.
- `HDFC`, `Infosys`, `/stock HDFCBANK`, `/stock RELIANCE`, `/stock INFY`: get an NSE stock report. For other equities, use `/stock NSE_SYMBOL`. HDFC is explicitly interpreted as HDFC Bank.
- Reports include Yahoo Finance's last reported INR quote, its timestamp and source link, matching news, and conditional bullish/call-watch and bearish/put-watch stock-price scenarios.
- Scenarios use completed-session high/low with a 0.1% breakout buffer, pivot invalidation and illustrative 1R/2R targets. These rules are not backtested. An incomplete intraday daily candle is excluded. Data older than seven days, invalid ranges or large reference-price inconsistencies suppress the plan.
- Quotes older than 15 minutes are labelled as reference data, never a live signal. No options-chain data is available: the bot does not verify F&O eligibility or recommend a strike, premium or expiry. All numerical levels refer to the underlying stock. Option premiums can be lost entirely.
- Trends count distinct India headlines from the previous 24 hours. Stocks use a curated watchlist in `src/market.js`; sectors use keyword matches. This is news attention, not a comprehensive price/volume screener. Multiple articles can cover the same event; counts are not independent confirmations.
- Everyone, including the configured chat, receives trend and stock reports only when they request them.

All replies are processed on the next scheduled check. No additional API key is needed for these rule-based reports; Yahoo Finance and individual feeds can be unavailable or delayed.
