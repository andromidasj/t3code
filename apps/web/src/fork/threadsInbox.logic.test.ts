import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";

import type { ThreadAsk } from "./threadAsks.logic";
import {
  groupNeed,
  nextNeedingKey,
  threadNeed,
  threadsInboxLists,
  type HeldRow,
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
      Object.entries(entries).map(([id, since]) => [
        `${env}:${id}`,
        { kind, since, asks: 1, onlyAsks: true },
      ]),
    );
  /** `do/a` is thread a of group do. */
  const row = (name: string) => {
    const [id, group] = name.split("/").toReversed() as [string, string?];
    const base = makeThreadFixture({ environmentId: env, id: ThreadId.make(id), title: id });
    return group === undefined ? base : { ...base, group: { id: group, name: group } };
  };
  type Lists = Partial<Record<"pinned" | "active" | "waiting" | "working" | "hidden", string>>;
  const order = (
    lists: Lists,
    needs = waits({}),
    open: { key: string; held: HeldRow | null } | null = null,
  ) => {
    const of = (list: string | undefined) => (list ? list.split(" ").map(row) : []);
    const found = threadsInboxLists({
      pinned: of(lists.pinned),
      active: of(lists.active),
      waiting: of(lists.waiting),
      working: of(lists.working),
      hidden: of(lists.hidden),
      needs,
      openKey: open === null ? null : `${env}:${open.key}`,
      held: open?.held ?? null,
    });
    const names = (threads: readonly { readonly id: string }[]) =>
      threads.map((thread) => thread.id).join(" ");
    return {
      pinned: names(found.pinned),
      listed: names(found.listed),
      waiting: names(found.waiting),
      working: names(found.working),
      held: found.held,
    };
  };

  it("leads with the oldest wait, a working thread or hidden lane included", () => {
    const lists = { active: "a b c d", working: "w", hidden: "lane quiet" };
    expect(order(lists, waits({ c: 3, w: 1, lane: 2 }))).toMatchObject({
      listed: "w lane c a b d",
      working: "",
    });
  });

  it("puts groups and ungrouped threads in one order, by their longest wait", () => {
    const lists = { active: "idle/i1 loose do/d1 late/l1 do/d2 idle/i2 quiet late/l2" };
    expect(order(lists, waits({ l2: 5, d2: 1, loose: 3, d1: 9 })).listed).toBe(
      "d2 d1 loose l2 l1 i1 i2 quiet",
    );
  });

  it("puts pins on top in their order, each with its whole group, whatever waits below", () => {
    const lists = { pinned: "p do/d1 do/d2", active: "a" };
    expect(order(lists, waits({ a: 1, d2: 2 }))).toMatchObject({
      pinned: "p d2 d1",
      listed: "a",
    });
    // Its pin at work, the group stays; the pin is back in place once done.
    expect(order({ ...lists, working: "d1 p" }, waits({ a: 1 }))).toMatchObject({
      pinned: "d2",
      listed: "a",
      working: "d1 p",
    });
    // One that asks while it works is in its place, not under Working.
    expect(order({ ...lists, working: "do/d1" }, waits({ d1: 1 }))).toMatchObject({
      pinned: "p d1 d2",
      working: "",
    });
    // A bot's own thread joins its group once it asks.
    expect(order({ ...lists, hidden: "do/bot" }, waits({ bot: 4 })).pinned).toBe("p bot d1 d2");
  });

  it("holds the open row and its group while its thread is read, asks or works", () => {
    const lists = { active: "do/d1 loose do/d2 late/l1 late/l2" };
    const before = waits({ d2: 1, loose: 3 }, "reply");
    const opened = order(lists, before, { key: "d2", held: null });
    expect(opened.listed).toBe("d2 d1 loose l1 l2");
    const read = { key: "d2", held: opened.held };
    expect(order(lists, waits({ loose: 3 }), read).listed).toBe("d2 d1 loose l1 l2");
    expect(order({ ...lists, working: "do/d2" }, waits({ loose: 3 }), read)).toMatchObject({
      listed: "d2 d1 loose l1 l2",
      working: "",
    });
    // Left again, it takes the place it has now.
    expect(order({ ...lists, working: "do/d2" }, waits({ loose: 3 }))).toMatchObject({
      listed: "loose d1 l1 l2",
      working: "d2",
    });

    // Opened from under Waiting, it stays there while its bot works on what the user wrote.
    const shelved = order({ active: "a", waiting: "x w y" }, waits({}), { key: "w", held: null });
    const wrote = { active: "a", waiting: "x y", working: "w" };
    expect(order(wrote, waits({}), { key: "w", held: shelved.held })).toMatchObject({
      waiting: "x w y",
      working: "",
    });
    expect(order(wrote, waits({ y: 1 }))).toMatchObject({
      listed: "y a",
      waiting: "x",
      working: "w",
    });

    const quiet = order(lists, before, { key: "l2", held: null });
    const asked = waits({ d2: 1, loose: 3, l1: 0, l2: 2 });
    expect(order(lists, asked, { key: "l2", held: quiet.held }).listed).toBe("d2 d1 loose l1 l2");
    expect(order(lists, asked).listed).toBe("l1 l2 d2 d1 loose");
  });

  it("moves the open row at once when the user pins it or changes its group", () => {
    const lists = { active: "a b do/d1 do/d2" };
    const opened = order(lists, waits({}), { key: "b", held: null });
    const held = { key: "b", held: opened.held };
    expect(order({ pinned: "b", active: "a do/d1 do/d2" }, waits({}), held)).toMatchObject({
      pinned: "b",
      listed: "a d1 d2",
    });
    expect(order({ active: "a do/b do/d1 do/d2" }, waits({}), held).listed).toBe("a b d1 d2");
    // Answered here and pinned while the bot is at it: still in the list, now on top.
    expect(order({ pinned: "b", active: "a do/d1", working: "b" }, waits({}), held)).toMatchObject({
      pinned: "b",
      working: "",
    });
  });

  it("counts a folded group's questions, and shows a failed run only without any", () => {
    const needs = new Map([
      ...waits({ a: 1, b: 2 }),
      ["r", { kind: "approval", since: 1, asks: 2, onlyAsks: false } as const],
      ["f", { kind: "failed", since: 1, asks: 0, onlyAsks: false } as const],
      ["u", { kind: "reply", since: 1, asks: 0, onlyAsks: false } as const],
    ]);
    expect(groupNeed([`${env}:a`, `${env}:b`, "f", "r", "none"], needs)).toBe(5);
    expect(groupNeed(["u", "f"], needs)).toBe("failed");
    expect(groupNeed(["u", "none"], needs)).toBeNull();
  });

  it("goes on to the next one that needs the user, in the order shown, and past the end", () => {
    const order = ["b", "c", "a", "d"];
    const needs = new Map(
      [...waits({ b: 1, c: 3 })].map(([key, value]) => [key.split(":")[1]!, value]),
    );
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
