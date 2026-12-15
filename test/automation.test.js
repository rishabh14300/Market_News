import test from "node:test";
import assert from "node:assert/strict";
import { scheduleAt, catchUpDigests, replyToUpdates, basicReply } from "../src/automation.js";

const at = time => new Date(`2026-12-15T${time}:00+05:30`);

test("IST schedule boundaries and day rollover", () => {
  for (const [time, due] of [["08:44", []], ["08:45", ["morning"]], ["19:29", ["morning"]], ["19:30", ["morning", "evening"]], ["21:05", ["morning", "evening"]]]) {
    assert.deepEqual(scheduleAt(at(time)), { date: "2026-12-15", due });
  }
  assert.deepEqual(scheduleAt(new Date("2026-12-15T18:30:00Z")), { date: "2026-12-16", due: [] });
});

test("late run catches up both editions once, independently for each chat", async () => {
  const delivered = {};
  const sent = [];
  async function run(chat) {
    await catchUpDigests({ now: at("21:05"), load: () => ({ digestsByDay: delivered[chat] }), send: async edition => {
      sent.push([chat, edition]);
      delivered[chat] ||= {};
      delivered[chat]["2026-12-15"] ||= {};
      delivered[chat]["2026-12-15"][edition] = true;
    } });
  }
  await run(1); await run(1); await run(2);
  assert.deepEqual(sent, [[1, "morning"], [1, "evening"], [2, "morning"], [2, "evening"]]);
});

test("already sent morning is skipped and failed evening can be retried", async () => {
  const state = { digestsByDay: { "2026-12-15": { morning: true } } };
  const sent = [];
  await assert.rejects(catchUpDigests({ now: at("21:05"), load: () => state, send: async () => { throw new Error("network"); } }));
  await catchUpDigests({ now: at("21:05"), load: () => state, send: async edition => sent.push(edition) });
  assert.deepEqual(sent, ["evening"]);
});

const update = (id, chat, text = "hi") => ({ update_id: id, message: { chat: { id: chat, type: "private" }, text } });
function memory() {
  let state = {};
  return { load: () => structuredClone(state), save: value => { state = structuredClone(value); } };
}

test("greetings reply to the sender and preserve catch-up state and update offset", async () => {
  const store = memory(), replies = [], chats = [];
  const options = { ...store, updates: [update(10, 42), update(11, 43, "/help")], send: async (text, chat) => replies.push(chat), catchUp: async chat => {
    chats.push(chat); store.save({ ...store.load(), delivered: true });
  } };
  await replyToUpdates(options); await replyToUpdates(options);
  assert.deepEqual(replies, [42, 43]); assert.deepEqual(chats, [42]);
  assert.equal(store.load().telegramOffset, 12); assert.equal(store.load().delivered, true);
});

test("transient send failure leaves the update retryable", async () => {
  const store = memory();
  await assert.rejects(replyToUpdates({ ...store, updates: [update(10, 42)], send: async () => { throw new Error("network"); } }));
  assert.equal(store.load().telegramOffset, undefined);
});

test("blocked user does not stop later replies, group messages are ignored", async () => {
  const store = memory(), sent = [];
  const group = update(12, 50); group.message.chat.type = "group";
  await replyToUpdates({ ...store, updates: [update(10, 42), update(11, 43), group], send: async (text, chat) => {
    if (chat === 42) throw Object.assign(new Error("blocked"), { permanent: true });
    sent.push(chat);
  } });
  assert.deepEqual(sent, [43]); assert.equal(store.load().telegramOffset, 13);
});

test("basic help, greetings, thanks and unsupported messages", () => {
  assert.match(basicReply("Hi!"), /Hi!/);
  assert.match(basicReply("/start@market_bot"), /Hi!/);
  assert.match(basicReply("/schedule"), /7:30 PM IST/);
  assert.match(basicReply("Thanks"), /welcome/);
  assert.match(basicReply("anything else"), /don't support general chat/);
});