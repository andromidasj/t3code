import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createThreadAskCache, type AskReadRequest, type SavedAskLog } from "./threadAskCache";
import { askLogEntry, joinAskLog, type AskLogEntry } from "./threadAsks.logic";

const THREAD = { environmentId: EnvironmentId.make("mac"), threadId: ThreadId.make("t1") };
const KEY = "mac:t1";
const LISTED = new Set([KEY]);
const ASK = "<!-- ask:mergeUndo -->\n**Merge the undo fix?**\n1. Merge it\n2. Hold\n<!-- /ask -->";

const request = (state: string, progress = 0): AskReadRequest => ({
  ...THREAD,
  state,
  progress,
  progressEveryMs: 1_000,
});

/** A server's conversation, and the reader that pages it from the newest message. */
function conversation() {
  const messages: AskLogEntry[] = [];
  let failing = false;
  let reads = 0;
  return {
    say: (role: "user" | "assistant", text: string) =>
      messages.push(
        askLogEntry({
          messageId: `m${messages.length}`,
          role,
          text,
          at: messages.length,
          fromUser: true,
        }),
      ),
    fail: (value: boolean) => (failing = value),
    reads: () => reads,
    read: async (_ref: unknown, known: readonly AskLogEntry[] | null) => {
      reads += 1;
      if (failing) throw new Error("offline");
      return (known && joinAskLog(known, messages.slice(-1))) ?? [...messages];
    },
  };
}

function savedLogs() {
  const saved = new Map<string, SavedAskLog>();
  return {
    load: () => saved,
    save: (key: string, log: SavedAskLog) => void saved.set(key, log),
    removeEnvironment: () => saved.clear(),
  };
}

const ids = (cache: ReturnType<typeof createThreadAskCache>) =>
  (cache.snapshot().get(KEY) ?? []).map((ask) => ask.id);

describe("thread ask cache", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const settle = () => vi.advanceTimersByTimeAsync(0);
  const open = (chat: ReturnType<typeof conversation>, storage = savedLogs()) =>
    createThreadAskCache({ read: chat.read, concurrency: 2, retryAfterMs: 5_000, storage });

  it("keeps an ask open through an unrelated reply and a reload, with or without saved logs", async () => {
    const chat = conversation();
    const storage = savedLogs();
    const cache = open(chat, storage);
    chat.say("assistant", ASK);
    cache.request([request("run-1")], LISTED);
    await settle();
    expect(ids(cache)).toEqual(["mergeUndo"]);
    chat.say("user", "What changed?");
    chat.say("assistant", "Only the copy.");
    cache.request([request("run-2")], LISTED);
    await settle();
    expect(ids(cache)).toEqual(["mergeUndo"]);

    for (const stored of [storage, savedLogs()]) {
      const reloaded = open(chat, stored);
      expect(reloaded.knows(KEY)).toBe(false);
      reloaded.request([request("run-2")], LISTED);
      expect(reloaded.knows(KEY)).toBe(stored === storage);
      await settle();
      expect(reloaded.knows(KEY)).toBe(true);
      expect(ids(reloaded)).toEqual(["mergeUndo"]);
    }
    // One whose run went on since the save isn't known until it is read.
    const midRun = open(chat, storage);
    midRun.request([request("run-2", 1)], LISTED);
    expect(midRun.knows(KEY)).toBe(false);
    // One that moved while the app was closed is read again.
    chat.say("assistant", "<!-- ask:mergeUndo closed -->");
    const later = open(chat, storage);
    // Nothing shows until a Space whose threads are its inbox lists the thread.
    expect(ids(later)).toEqual([]);
    chat.fail(true);
    later.request([request("run-3")], LISTED);
    await settle();
    expect(ids(later)).toEqual(["mergeUndo"]);
    expect(later.knows(KEY)).toBe(false);
    later.request([], new Set());
    expect(ids(later)).toEqual([]);
    chat.fail(false);
    later.retryEnvironment(THREAD.environmentId);
    later.request([request("run-3")], LISTED);
    await settle();
    expect(ids(later)).toEqual([]);
    expect(later.knows(KEY)).toBe(true);
  });

  it("reads a thread again only once it moves, and mid-run messages at their own pace", async () => {
    const chat = conversation();
    const cache = open(chat);
    cache.request([request("run-1", 1)], LISTED);
    await settle();
    cache.request([request("run-1", 1)], LISTED);
    await settle();
    expect(chat.reads()).toBe(1);
    chat.say("assistant", ASK);
    cache.request([request("run-1", 2)], LISTED);
    await settle();
    expect(chat.reads()).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ids(cache)).toEqual(["mergeUndo"]);
  });

  it("keeps the last known asks while reads fail, then catches up", async () => {
    const chat = conversation();
    const cache = open(chat);
    chat.say("assistant", ASK);
    cache.request([request("run-1")], LISTED);
    await settle();
    chat.say("user", "Merge it (ask:mergeUndo)");
    chat.fail(true);
    cache.request([request("run-2")], LISTED);
    await settle();
    expect(ids(cache)).toEqual(["mergeUndo"]);
    await expect(cache.readNow(THREAD)).rejects.toThrow("offline");
    chat.fail(false);
    cache.retryEnvironment(THREAD.environmentId);
    await settle();
    expect(ids(cache)).toEqual([]);
  });

  it("reads again as soon as a thread whose read failed moves", async () => {
    const chat = conversation();
    const cache = open(chat);
    chat.fail(true);
    cache.request([request("running")], LISTED);
    await settle();
    chat.fail(false);
    chat.say("assistant", ASK);
    cache.request([request("running", 1)], LISTED);
    await settle();
    expect(ids(cache)).toEqual([]);
    cache.request([request("completed", 1)], LISTED);
    await settle();
    expect(ids(cache)).toEqual(["mergeUndo"]);
  });

  it("asks again once an answer still in the queue is taken back", async () => {
    let queue: readonly AskLogEntry[] = [];
    const say = (messageId: string, role: "user" | "assistant", text: string) =>
      askLogEntry({ messageId, role, text, at: 1, fromUser: true });
    const read = async () => [say("a", "assistant", ASK), ...queue];
    const cache = createThreadAskCache({ read, concurrency: 1, retryAfterMs: 5_000 });
    queue = [{ ...say("b", "user", "Merge it (ask:mergeUndo)"), queued: true }];
    cache.request([request("run-1")], LISTED);
    await settle();
    expect(ids(cache)).toEqual([]);
    queue = [{ ...say("c", "user", "Run the tests"), queued: true }];
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ids(cache)).toEqual(["mergeUndo"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps an answer its check has seen through a reload that can't read anything", async () => {
    const chat = conversation();
    const storage = savedLogs();
    chat.say("assistant", ASK);
    const cache = open(chat, storage);
    cache.request([request("run-1")], LISTED);
    await settle();
    chat.say("user", "Merge it (ask:mergeUndo)");
    expect(await cache.readNow(THREAD)).toEqual([]);
    chat.fail(true);
    const reloaded = open(chat, storage);
    reloaded.request([request("run-2")], LISTED);
    await settle();
    expect(ids(reloaded)).toEqual([]);
  });

  it("forgets a removed environment, a read still on its way included", async () => {
    const chat = conversation();
    const storage = savedLogs();
    chat.say("assistant", ASK);
    const cache = open(chat, storage);
    cache.request([request("a")], LISTED);
    cache.clearEnvironment(THREAD.environmentId);
    await settle();
    expect(ids(cache)).toEqual([]);
    expect(storage.load().size).toBe(0);
  });
});
