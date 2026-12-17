import test from "node:test";
import assert from "node:assert/strict";
import { writeStockDebate } from "../src/ai.js";

test("bull vs bear debate makes bull + bear calls, then a judge call that sees both sides", async () => {
  const prompts = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /api\.groq\.com/);
    const prompt = JSON.parse(init.body).messages[1].content;
    prompts.push(prompt);
    const content = /You are the BULL/.test(prompt) ? "• **Strong** results" : /You are the BEAR/.test(prompt) ? "• Weak volumes" : "Verdict: Neutral (Low confidence)\nBoth sides are balanced.";
    return Response.json({ choices: [{ message: { content } }] });
  };
  try {
    const report = "📊 HDFC Bank (HDFCBANK)\n💰 Price: ₹1,000";
    const text = await writeStockDebate({ report }, { GROQ_API_KEY: "test" });
    assert.equal(prompts.length, 3);
    assert.match(prompts[2], /Strong\*\* results|Strong results/); // judge sees the bull case
    assert.match(prompts[2], /Weak volumes/); // and the bear case
    assert.ok(prompts.every(p => p.includes("💰 Price: ₹1,000")), "every side is grounded in the report");
    assert.ok(prompts.every(p => /simple English/.test(p)), "every side is asked for simple English");
    assert.match(text, /🐂 Why it may go up\n• Strong results/); // markdown stripped
    assert.match(text, /🐻 Why it may go down\n• Weak volumes/);
    assert.match(text, /⚖️ Verdict: Neutral \(Low confidence\)/);
  } finally {
    globalThis.fetch = realFetch;
  }
});
