# Cloudflare webhook deployment

This is a separate deployment for `D:\Projects\Market_News`. It replaces the GitHub polling/scheduling runtime after cutover. Pushing to GitHub alone does not deploy the Worker or register a Telegram webhook.

## What is included

- Authenticated HTTPS webhook, bounded input validation, private-chat filtering, and durable enqueue before HTTP 200.
- Cloudflare Queue with one concurrent consumer, retries, and a dead-letter queue. Slow market/AI calls are outside the webhook request. A greeting is sent before due briefs are queued.
- D1 job leases, update deduplication, per-part delivery progress, brief delivery records per person/day, provider caching, and six requests per person per minute.
- `/start`, `/help`, `/stock`, `/trending`, `/schedule`, `/status`, `/privacy`, command suggestions and a persistent welcome keyboard.
- Indian company-name lookup, explicit NSE `.NS` and BSE `.BO` tickers, Nifty, Bank Nifty and Sensex. Ambiguous matches require a ticker selection. Plain unknown company names should be prefixed with `/stock`.
- Cron checks every 10 minutes, plus an 8:45 AM IST trigger. The 7:30 PM IST evening brief coincides with a 10-minute check. Later checks catch up today's missing editions.
- Per-user price alerts (`alert RELIANCE above 1300`, `/alerts`, `/delalert N`): stored in D1, checked every 10 minutes on weekdays 9:15 AM–3:40 PM IST, fired once to the person who set them, only on quotes under 30 minutes old. Max 10 per person; unused alerts expire after 30 days. Each run checks at most 20 symbols to stay within free-plan subrequest limits.
- ~200 NSE F&O stocks (`src/stocks.js`) plus Nifty, Bank Nifty, Fin Nifty and Sensex are recognised by name, ticker, nickname or small typo. `/stock` shows trend (50/200-day average), RSI, 52-week range, volume, support/resistance and buy/sell levels.
- F&O movers (`src/movers.js`): every 10 minutes in market hours, a separate `movers` queue job checks today's % change for all ~200 F&O stocks (Yahoo spark, 20 symbols per request, so 10 requests). Up to 3 stocks moving ±5% are sent with matching headlines (our feeds first, then a Google News search for that stock) and their volume vs normal. It also sends stock-specific news (USFDA, big orders, results, deals, ±5% headlines) scored with `STOCK_EVENT_KEYWORDS` in `src/config.js`. Each stock goes out once a day, and again if its move reaches the next 5% step. Shares the daily cap with market alerts.
- Automatic pushes are limited to the two daily briefs and conditional breaking alerts (capped per day). News trends are sent only on `/trending`; `/stock` adds an hourly-cached AI bull vs bear debate when an AI key is configured.

## 1. Account and local dependencies

Create a Cloudflare account at https://dash.cloudflare.com/sign-up . Install Node.js 22 or later, then open PowerShell:

```powershell
cd "D:\Projects\Market_News"
npm ci
npx wrangler login
```

Login opens Cloudflare's browser authorization flow. Use the free plan initially; no paid services are enabled by this configuration.

## 2. Create resources

```powershell
npx wrangler d1 create market-news-bot
npx wrangler queues create market-news-jobs
npx wrangler queues create market-news-failed
```

Copy the returned D1 `database_id` UUID into `wrangler.jsonc`, replacing `00000000-0000-0000-0000-000000000000`. Leave `BROADCASTS_ENABLED` set to `"false"` during initial setup. Do not change queue consumer `max_concurrency: 1`; delivery serialization relies on this setting.

```powershell
npm run worker:migrate
npm test
npm run worker:deploy
```

The deploy command prints an HTTPS `workers.dev` URL. `/health` will return 503 until secrets have been uploaded. The public endpoint exposes no bot token, secret or message content.

## 3. Configure secrets

If `.env` does not already exist:

```powershell
Copy-Item .env.example .env
```

Edit `.env` locally:

```powershell
notepad .env
```

Set `TELEGRAM_BOT_TOKEN`, the broadcast destination `TELEGRAM_CHAT_ID`, and `WORKER_URL=https://market-news-bot.YOUR-SUBDOMAIN.workers.dev` (origin only). Optional AI keys/models continue to work. Do not send bot tokens in chat or commit `.env`.

```powershell
npm run webhook:secret
npm run worker:secrets
```

The first command generates a random secret in ignored `.env` without printing it. The second sends configured secrets to Cloudflare over Wrangler stdin, not command-line arguments. Keep the same webhook secret in local `.env` and Cloudflare. Do not rerun the secret generator to rotate accidentally; deliberate rotation requires updating Cloudflare and registering Telegram again.

## 4. Cut over from GitHub polling

1. Push the committed code, including the workflow guard, to GitHub.
2. In the GitHub repository, open **Settings → Secrets and variables → Actions → Variables**. The updated workflow skips by default unless repository variable `BOT_RUNTIME` is explicitly `github`. Leave it unset or set it to `cloudflare`; remove an existing `github` value before cutover.
3. Wait for any already-running GitHub job to finish. Do not run `npm run tick`, `npm run chat-id`, or a second Telegram polling process after webhook registration.
4. Register the webhook and Telegram command menu:

```powershell
npm run webhook:register
npm run webhook:status
```

Registration first checks Worker/D1 readiness, sets the slash-command menu and bot description, then calls Telegram `setWebhook` with a secret header. Pending Telegram updates are preserved.

5. Send `/start` in your bot's private chat, then `/help`, `/stock NIFTY`, `/stock SENSEX`, `/stock HDFC Bank`, and `/trending`. On first deployment, old GitHub delivery records are not migrated, so a due brief may be sent once again.
6. After the private-chat test succeeds, change `BROADCASTS_ENABLED` to `"true"` in `wrangler.jsonc` and deploy:

```powershell
npm run worker:deploy
```

Cloudflare cron changes can take time to propagate. Verify the first cron event and queued deliveries in Cloudflare; scheduling is not a hard real-time guarantee.

## Updating an existing deployment

When `migrations/` has a new file (e.g. `0002_price_alerts.sql` for price alerts), apply it **before** deploying the new code:

```powershell
npm run worker:migrate
npm test
npm run worker:deploy
npm run webhook:register   # refreshes the Telegram command menu (/alert, /alerts)
```

## Operations and recovery

```powershell
npm run webhook:status
npx wrangler tail
```

- Telegram `pendingUpdates` growing or `lastError` indicates ingress trouble. Check the deployed URL, matching webhook secret, queue binding, Worker logs and `/health`.
- HTTP 200 from the webhook means the job was durably queued, not that Telegram has already received a reply. Check Queue backlog and the dead-letter queue in Cloudflare when ingress is healthy but replies are missing.
- Normal logs record event names/error codes, not bot tokens, user text or AI responses. Avoid enabling verbose HTTP tracing or pasting raw environment dumps.
- Telegram 429 and transient network/server errors retry. Blocked/deleted or invalid destination chats are terminal for that job. Jobs that exhaust 20 retries go to `market-news-failed`; inspect and replay only after fixing the cause. Never blindly replay an entire backlog.
- A queue-consumer crash can leave a lease for up to 15 minutes; retries wait for expiration. The free Queue retains messages for 24 hours. Monitor backlog/DLQ before retention expiry.
- Queue concurrency is intentionally one for serialized delivery and quota control. This is suitable for a small bot. A high-traffic bot needs partitioned per-chat ordering and independent delivery leases before increasing concurrency.
- Delivery is at least once: a crash after Telegram accepts a part but before D1 records success can duplicate that part. The Telegram send API has no idempotency key, so exactly-once delivery cannot be guaranteed.
- Replies, IDs and delivery progress expire through scheduled cleanup after seven days. Provider cache entries have shorter TTLs. Cleanup still runs when broadcasts are disabled. Cloudflare/Telegram retain their own operational data separately.
- This migration keeps historical GitHub caches separate from D1. Do not run both broadcast runtimes, or duplicate briefs/trends can occur.
- To roll back, first unregister the webhook using Telegram `deleteWebhook` without dropping pending updates, set `BROADCASTS_ENABLED` false and redeploy, then explicitly set GitHub's `BOT_RUNTIME` variable to `github`. Fresh local/GitHub state may produce duplicate catch-up briefs.

## Cost and market-data limits

Cloudflare's free tiers include Workers, D1 and Queue allowances; they are quotas, not unlimited hosting. Check account limits and CPU/subrequest usage under your actual feed volume. Queue retries consume additional operations. Larger traffic or expensive feed parsing may require a paid tier or narrower data coverage. Optional AI providers have separate limits/costs. Do not enable paid plans automatically.

Sources: https://developers.cloudflare.com/queues/platform/pricing/ , https://developers.cloudflare.com/workers/platform/limits/ , https://developers.cloudflare.com/d1/platform/pricing/ .

Yahoo Finance and RSS feeds are public sources without an uptime or real-time guarantee. Company search can fail independently of exact-ticker lookup. Missing/stale/invalid quotes suppress or qualify scenarios. There is no verified live options chain, so the bot does not select option contracts or premiums. News trends measure mentions in available feeds and a curated stock watchlist, not every listed Indian stock's price/volume momentum.

## Local development and verification

```powershell
npm run worker:migrate:local
npm test
npm run worker:dev
```

Use an ignored `.dev.vars` file for local-only fake credentials. Tests bundle the Worker and run a real local workerd/D1/Queue integration with mocked Telegram HTTP calls; they send no real Telegram messages. Production registration/account/cron timing and third-party data still need the post-deploy smoke checks above.
