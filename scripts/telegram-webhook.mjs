import fs from "node:fs";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { telegram, COMMANDS } from "../src/cloudflare/telegram.js";
try { process.loadEnvFile(); } catch {}
const action = process.argv[2];
async function main() {
  if (action === "secret") {
    if (process.env.TELEGRAM_WEBHOOK_SECRET) throw new Error("A webhook secret already exists; keep it for retries, or rotate it deliberately.");
    fs.appendFileSync(".env", `\nTELEGRAM_WEBHOOK_SECRET=${randomBytes(32).toString("hex")}\n`, { mode: 0o600 });
    console.log("Created TELEGRAM_WEBHOOK_SECRET in ignored .env; its value is not printed.");
    return;
  }
  if (action === "secrets") {
    for (const key of ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "TELEGRAM_WEBHOOK_SECRET"]) if (!process.env[key]) throw new Error(`Set ${key} in .env first.`);
    if (!/^[A-Za-z0-9_-]{32,256}$/.test(process.env.TELEGRAM_WEBHOOK_SECRET)) throw new Error("Invalid webhook secret format");
    const keys = ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "TELEGRAM_WEBHOOK_SECRET", "GROQ_API_KEY", "ANTHROPIC_API_KEY", "AI_PROVIDER", "GROQ_MODEL", "CLAUDE_MODEL"];
    const secrets = Object.fromEntries(keys.filter(key => process.env[key]).map(key => [key, process.env[key]]));
    const child = spawnSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "secret", "bulk"], {
      input: JSON.stringify(secrets), stdio: ["pipe", "inherit", "inherit"], cwd: process.cwd(),
    });
    if (child.status !== 0) throw new Error("Cloudflare secret upload failed; check Wrangler login.");
    return;
  }
  if (action === "status") {
    const info = await telegram(process.env, "getWebhookInfo", {});
    console.log(JSON.stringify({ url: info.url, pendingUpdates: info.pending_update_count, lastErrorAt: info.last_error_date || null, lastError: info.last_error_message || null }, null, 2));
    return;
  }
  if (action !== "register") throw new Error("Usage: node scripts/telegram-webhook.mjs secret|secrets|register|status");
  const url = new URL(process.env.WORKER_URL || "");
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error("WORKER_URL must be an HTTPS origin without a path, query or credentials.");
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(process.env.TELEGRAM_WEBHOOK_SECRET || "")) throw new Error("Set the generated TELEGRAM_WEBHOOK_SECRET in .env and upload it to Cloudflare.");
  const health = await fetch(`${url.origin}/health`, { signal: AbortSignal.timeout(15000), redirect: "error" });
  if (!health.ok || (await health.json()).status !== "ok") throw new Error("Worker health check failed. Deploy and apply remote D1 migrations first.");
  // All changes are explicit setup actions; no bot token is included in console output.
  await telegram(process.env, "setMyCommands", { commands: COMMANDS });
  await telegram(process.env, "setChatMenuButton", { menu_button: { type: "commands" } });
  await telegram(process.env, "setMyDescription", { description: "Indian stocks, Nifty/Sensex, market briefs and news trends. Press Start, try /stock HDFC Bank or /trending. Educational reference scenarios; market data may be delayed." });
  await telegram(process.env, "setWebhook", { url: `${url.origin}/telegram/webhook`, secret_token: process.env.TELEGRAM_WEBHOOK_SECRET, allowed_updates: ["message"], max_connections: 10, drop_pending_updates: false });
  console.log("Webhook registered; pending updates preserved. Commands and welcome description configured. Check npm run webhook:status, then send /start.");
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
