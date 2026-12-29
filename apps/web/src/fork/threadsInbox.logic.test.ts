import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";

import type { ThreadAsk } from "./threadAsks.logic";
import {
  heldRow,
  nextNeedingKey,
  threadNeed,
  threadsInboxLists,
  type ThreadNeed,
  type ThreadNeedKind,
} from "./threadsInbox.logic";

const env = EnvironmentId.make("env");
const NOW = "2026-11-28T12:00:00.000Z";
const ENDED = "2026-11-28T11:00:00.000Z";
const BEFORE = "2026-11-28T10:00:00.000Z";
const at = (time: string) => Date.parse(time);

const ask: ThreadAsk = {
  id: "mergeUndo",
  question: "Merge?",
  reason: null,
  choices: [],
  messageId: "m1",
  since: at(BEFORE),
};

function shell(status: "completed" | "failed" | "running" = "completed") {
  const base = makeThreadFixture({ environmentId: env, id: ThreadId.make("t"), title: "t" });
  return {
    ...base,
    source: { ...base.source, createdBy: "user" as "user" | "agent" },
    latestRun: {
      runId: RunId.make("r"),
      status,
      requestedAt: null,
      startedAt: BEFORE,
      completedAt: status === "running" ? null : ENDED,
      assistantMessageId: null,
    },
  };
}

const need = (
  thread: ReturnType<typeof shell>,
  options: { asks?: readonly ThreadAsk[]; read?: boolean; lane?: boolean } = {},
) =>
  threadNeed({
    thread,
    asks: options.asks ?? [],
    lastVisitedAt: options.read === true ? NOW : BEFORE,
    lane: options.lane ?? false,
    now: NOW,
  });

describe("what needs the user", () => {
  it("reading clears a finished reply only", () => {
    const failed = shell("failed");
    const approval = { ...shell(), hasPendingApprovals: true };
    expect(need(shell())).toEqual({
      kind: "reply",
      since: at(ENDED),
      asks: 0,
      onlyAsks: false,
    });
    expect(need(shell(), { read: true })).toBeNull();
    expect(need(failed, { read: true })?.kind).toBe("failed");
    expect(need(approval, { read: true })?.kind).toBe("approval");
    expect(need(shell(), { read: true, asks: [ask] })).toEqual({
      kind: "ask",
      since: ask.since,
      onlyAsks: true,
      asks: 1,
    });
  });

  it("keeps an ask while its thread works, and a failure until the user writes after it", () => {
    expect(need(shell("running"), { asks: [ask], read: true })?.kind).toBe("ask");
    expect(need({ ...shell("failed"), latestUserMessageAt: NOW }, { read: true })).toBeNull();
  });

  it("snoozing or settling takes the thread out, whatever waits in it", () => {
    const asks = [ask];
    const waiting = { ...shell(), hasPendingApprovals: true };
    expect(need({ ...waiting, settledOverride: "settled" }, { asks })).toBeNull();
    expect(
      need({ ...shell(), snoozedAt: BEFORE, snoozedUntil: "2026-11-29T00:00:00.000Z" }, { asks }),
    ).toBeNull();
  });

  it("a bot's own thread needs the user only for what it asks them, until they write in it", () => {
    const base = shell();
    const bots = { ...base, source: { ...base.source, createdBy: "agent" as const } };
    expect(need({ ...bots, latestUserMessageAt: BEFORE })).toBeNull();
    expect(need({ ...bots, latestUserAuthoredMessageAt: BEFORE })?.kind).toBe("reply");
    expect(need(shell("failed"), { lane: true })).toBeNull();
    expect(need(bots, { lane: true, asks: [ask] })?.kind).toBe("ask");
  });
});

describe("the one list", () => {
  const waits = (entries: Record<string, number>, kind: ThreadNeedKind = "ask") =>
    new Map<string, ThreadNeed>(
      Object.entries(entries).map(([key, since]) => [
        key,
        { kind, since, asks: 1, onlyAsks: true },
      ]),
    );
  const base = { listed: ["a", "b", "c", "d"], working: ["w"], hidden: ["lane"], held: null };
  const keyOf = (key: string) => key;

  it("leads with the oldest wait, a working thread or hidden lane included", () => {
    const needs = waits({ c: 3, w: 1, lane: 2 });
    expect(threadsInboxLists({ ...base, needs, keyOf })).toEqual({
      needs: ["w", "lane", "c"],
      rest: ["a", "b", "d"],
      working: [],
    });
  });

  it("holds the open row while its thread is read, asks or starts working", () => {
    const before = waits({ c: 3, b: 1 }, "reply");
    const lists = threadsInboxLists({ ...base, needs: before, keyOf });
    const held = heldRow(lists, before, "b", keyOf);
    expect(threadsInboxLists({ ...base, needs: waits({ c: 3 }), held, keyOf }).needs).toEqual([
      "b",
      "c",
    ]);
    const quiet = heldRow(lists, before, "d", keyOf);
    const busy = { ...base, listed: ["a", "b", "c"], working: ["w", "d"] };
    expect(threadsInboxLists({ ...busy, needs: before, held: quiet, keyOf })).toEqual({
      needs: ["b", "c"],
      rest: ["a", "d"],
      working: ["w"],
    });
    const asks = waits({ b: 1, c: 3, d: 0 });
    expect(threadsInboxLists({ ...base, needs: asks, held: quiet, keyOf }).rest).toEqual([
      "a",
      "d",
    ]);
  });

  it("goes on to the next one that needs the user, in the order shown, and past the end", () => {
    const order = ["b", "c", "a", "d"];
    const needs = waits({ b: 1, c: 3 });
    const next = (current: string | null, skipped = new Set<string>()) =>
      nextNeedingKey({ order, current, needs, skipped });
    expect(next("b")).toBe("c");
    expect(next("c")).toBe("b");
    expect(next("d")).toBe("b");
    expect(next("c", new Set(["b"]))).toBeNull();
    // Skipping its questions doesn't hide what else it waits with.
    const both = need({ ...shell(), hasPendingApprovals: true }, { asks: [ask], read: true })!;
    expect(both).toMatchObject({ kind: "approval", asks: 1, onlyAsks: false });
    expect(
      nextNeedingKey({ order, current: "c", needs: new Map([["b", both]]), skipped: new Set("b") }),
    ).toBe("b");
    expect(next(null)).toBe("b");
  });
});
