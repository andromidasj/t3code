import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { askSending, holdAsks } from "./askSend";
import { createThreadAskCache } from "./threadAskCache";
import { useSendingAsksStore } from "./threadAskStore";
import { askAnswerMessage, askLogEntry, askVersion, type AskLogEntry } from "./threadAsks.logic";

const REF = { environmentId: EnvironmentId.make("mac"), threadId: ThreadId.make("t1") };

function thread() {
  const messages: AskLogEntry[] = [];
  let failing = false;
  const cache = createThreadAskCache({
    read: async () => {
      if (failing) throw new Error("offline");
      return [...messages];
    },
    concurrency: 1,
    retryAfterMs: 1_000,
  });
  const say = (messageId: string, role: "user" | "assistant", text: string) =>
    messages.push(askLogEntry({ messageId, role, text, at: messages.length, fromUser: true }));
  return { cache, say, fail: (value: boolean) => (failing = value) };
}

const ask = (id: string, question: string) =>
  `<!-- ask:${id} -->\n**${question}**\n1. Yes\n2. No\n<!-- /ask -->`;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  useSendingAsksStore.setState({}, true);
});

it("takes an ask for one answer at a time, and gives it back when that didn't go out", async () => {
  const { cache, say } = thread();
  say("m1", "assistant", ask("ship", "Ship it?"));
  const [ship] = await cache.readNow(REF);
  const hold = holdAsks(REF, [ship!], cache);
  expect(hold).not.toBeNull();
  expect(holdAsks(REF, [ship!], cache)).toBeNull();
  expect(await hold!.check()).toBeNull();
  hold!.release();
  expect(holdAsks(REF, [ship!], cache)).not.toBeNull();
});

it("stops an answer whose ask was answered elsewhere, asked anew or can't be checked", async () => {
  const { cache, say, fail } = thread();
  say("m1", "assistant", `${ask("ship", "Ship it?")}\n${ask("name", "Rename it?")}`);
  const [ship, name] = await cache.readNow(REF);
  const both = holdAsks(REF, [ship!, name!], cache)!;
  fail(true);
  expect(await both.check()).toBe("unread");
  fail(false);
  say("m2", "assistant", ask("ship", "Ship it tomorrow?"));
  expect(await both.check()).toBe("changed");
  both.release();
  const slow = { ...cache, readNow: () => new Promise<never>(() => {}) };
  const unread = holdAsks(REF, [name!], slow)!;
  const checked = unread.check();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await checked).toBe("unread");
  unread.release();
  say("m3", "user", askAnswerMessage([{ ask: name!, answer: "No" }]));
  expect(await holdAsks(REF, [name!], cache)!.check()).toBe("changed");
});

it("looks for an answer whose send failed, and holds its ask until it knows", async () => {
  const { cache, say, fail } = thread();
  say("m1", "assistant", ask("ship", "Ship it?"));
  const [ship] = await cache.readNow(REF);
  const hold = holdAsks(REF, [ship!], cache)!;
  fail(true);
  const landed = hold.landed("m2");
  await vi.advanceTimersByTimeAsync(5_000);
  expect(askSending(REF, askVersion(ship!))).toBe(true);
  say("m2", "user", askAnswerMessage([{ ask: ship!, answer: "Yes" }]));
  fail(false);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(await landed).toBe(true);
  const lost = hold.landed("m3");
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await lost).toBe(false);
  const hung = { ...cache, readNow: () => new Promise<never>(() => {}) };
  hold.release();
  const unread = holdAsks(REF, [ship!], hung)!.landed("m4");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await unread).toBeNull();
  // Reads that each fail a while after they start leave no time for the last delay in full.
  const failing: (() => void)[] = [];
  const failsLate = () =>
    new Promise<never>((_, reject) => failing.push(() => reject(new Error("offline"))));
  const other = { ...ship!, messageId: "m9" };
  let known: boolean | null | undefined;
  void holdAsks(REF, [other], { ...cache, readNow: failsLate })!
    .landed("m5")
    .then((found) => (known = found));
  for (let read = 1; read <= 5; read += 1) {
    await vi.advanceTimersByTimeAsync(3_500);
    for (const fail of failing.splice(0)) fail();
  }
  await vi.advanceTimersByTimeAsync(2_500);
  expect(known).toBeNull();
});

it("keeps a sent answer's asks aside until the conversation shows it, or is read twice without it", async () => {
  const { cache, say, fail } = thread();
  say("m1", "assistant", ask("ship", "Ship it?"));
  cache.request([], new Set(["mac:t1"]));
  const [ship] = await cache.readNow(REF);
  const sending = () => askSending(REF, askVersion(ship!));
  const lost = holdAsks(REF, [ship!], cache)!.sent("m2");
  await vi.advanceTimersByTimeAsync(4_000);
  expect(sending()).toBe(true);
  await vi.advanceTimersByTimeAsync(1_000);
  await lost;
  expect(sending()).toBe(false);
  expect(cache.snapshot().size).toBe(1);

  // Reads that fail say nothing, and leave its ask to be answered again soon after they don't.
  fail(true);
  const dropped = holdAsks(REF, [ship!], cache)!.sent("m2");
  await vi.advanceTimersByTimeAsync(9_000);
  fail(false);
  expect(sending()).toBe(true);
  await vi.advanceTimersByTimeAsync(6_000);
  await dropped;
  expect(sending()).toBe(false);
  void holdAsks(REF, [ship!], { ...cache, readNow: () => new Promise(() => {}) })!.sent("m2");
  await vi.advanceTimersByTimeAsync(61_000);
  expect(sending()).toBe(false);

  const landed = holdAsks(REF, [ship!], cache)!.sent("m3");
  say("m3", "user", askAnswerMessage([{ ask: ship!, answer: "Yes" }]));
  await vi.advanceTimersByTimeAsync(3_000);
  await landed;
  expect(sending()).toBe(false);
  expect(cache.snapshot().size).toBe(0);
});
