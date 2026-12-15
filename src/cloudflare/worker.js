import { timingSafeEqual } from "node:crypto";
import { processJob } from "./service.js";

const LIMIT = 16 * 1024;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
export function authorized(request, secret) {
  const value = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(secret || "") || !/^[A-Za-z0-9_-]{32,256}$/.test(value) || value.length !== secret.length) return false;
  return timingSafeEqual(new TextEncoder().encode(value), new TextEncoder().encode(secret));
}
export async function readUpdate(request) {
  if (Number(request.headers.get("Content-Length")) > LIMIT) throw Object.assign(new Error("body too large"), { status: 413 });
  const reader = request.body?.getReader();
  if (!reader) throw Object.assign(new Error("missing body"), { status: 400 });
  const chunks = []; let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > LIMIT) { await reader.cancel(); throw Object.assign(new Error("body too large"), { status: 413 }); }
    chunks.push(value);
  }
  const buffer = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(buffer));
}
export function normalizeUpdate(update) {
  if (!Number.isSafeInteger(update?.update_id) || update.update_id < 0) throw new Error("invalid update id");
  const message = update.message;
  if (!message || message.chat?.type !== "private" || message.from?.is_bot || typeof message.text !== "string") return null;
  if (!Number.isSafeInteger(message.chat.id) || message.chat.id <= 0 || message.text.length > 4096) throw new Error("invalid message");
  return { kind: "update", id: update.update_id, chatId: message.chat.id, text: message.text };
}
export function createWorker(run = processJob) {
  return {
    async fetch(request, env) {
      const path = new URL(request.url).pathname;
      if (path === "/health" && request.method === "GET") {
        if (!env.DB || !env.JOBS || !env.TELEGRAM_BOT_TOKEN || !/^[A-Za-z0-9_-]{32,256}$/.test(env.TELEGRAM_WEBHOOK_SECRET || "")) return json({ status: "unavailable" }, 503);
        try { await env.DB.prepare("SELECT 1 FROM jobs LIMIT 1").first(); return json({ status: "ok" }); }
        catch { return json({ status: "unavailable" }, 503); }
      }
      if (path !== "/telegram/webhook") return json({ error: "not_found" }, 404);
      if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
      if (!authorized(request, env.TELEGRAM_WEBHOOK_SECRET)) return json({ error: "unauthorized" }, 401);
      if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) return json({ error: "unsupported_media_type" }, 415);
      let job;
      try { job = normalizeUpdate(await readUpdate(request)); }
      catch (error) { return json({ error: "invalid_update" }, error.status || 400); }
      if (!job) return json({ ok: true });
      try {
        // Return 200 only after durable enqueue; Telegram retries a failed enqueue.
        await env.JOBS.send(job);
        return json({ ok: true });
      } catch {
        console.error(JSON.stringify({ event: "webhook_enqueue_failed", updateId: job.id }));
        return json({ error: "temporarily_unavailable" }, 503);
      }
    },
    async scheduled(controller, env) {
      await env.JOBS.send({ kind: "tick", at: controller.scheduledTime });
    },
    async queue(batch, env) {
      for (const message of batch.messages) {
        try {
          await run(message.body, env);
          message.ack();
        } catch (error) {
          // Never log Telegram tokens, user messages, provider responses or URLs.
          console.error(JSON.stringify({ event: "job_failed", kind: message.body?.kind, code: error.code || "internal", attempt: message.attempts }));
          message.retry({ delaySeconds: Math.max(1, Math.min(Number(error.retryAfter) || 30, 3600)) });
        }
      }
    },
  };
}
export default createWorker();
