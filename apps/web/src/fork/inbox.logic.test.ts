import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { parseBoardPayload, type BoardData, type BoardDesk, type BoardItem } from "./boardData";
import {
  boardAnswerFingerprint,
  boardSentAsk,
  recordBoardSentAnswer,
  withAnswersFromHere,
  type BoardSentAnswers,
} from "./boardSentAnswers";
import {
  buildInbox,
  closedAskExchange,
  closedAskThread,
  compareInboxUrgency,
  EMPTY_INBOX,
  filterInbox,
  inboxFacets,
  isInboxFilterActive,
  inboxPriority,
  isStuckAsk,
  inboxAskTab,
  inboxClosedDay,
  inboxClosedState,
  readInboxTab,
  type InboxBoardReads,
  type InboxClosedAsk,
  type InboxItemEntry,
} from "./inbox.logic";
import { inboxMoveFingerprint, type InboxMoveRecords } from "./inboxMoves.logic";

const NOW = Date.parse("2026-12-18T20:00:00Z");
/** Every Board answered. */
const READ: InboxBoardReads = { failed: [], unanswered: [] };

const item = (
  overrides: Partial<{
    id: string;
    labels: ReadonlyArray<string>;
    when: string;
    startsAt: string | null;
    unblocks: ReadonlyArray<string>;
    reach: number;
    checked: string | null;
  }> = {},
) => ({
  id: "a",
  labels: [],
  when: "anytime",
  startsAt: null,
  unblocks: [],
  reach: 0,
  checked: "2026-12-10T00:00:00Z",
  ...overrides,
});

const order = (items: ReadonlyArray<ReturnType<typeof item>>) =>
  items.toSorted((a, b) => compareInboxUrgency(a, b, NOW)).map((entry) => entry.id);

describe("readInboxTab", () => {
  it("reads earlier builds' tab names as the tabs that list them now", () => {
    expect(readInboxTab("inflight")).toBe("running");
    expect(readInboxTab("parked")).toBe("snoozed");
    expect(readInboxTab("running")).toBe("running");
    expect(readInboxTab("toString")).toBeUndefined();
    expect(readInboxTab(undefined)).toBeUndefined();
  });
});

describe("compareInboxUrgency", () => {
  it("puts urgent first, then now before anytime, then what unblocks most, then the oldest", () => {
    expect(
      order([
        item({ id: "old-anytime", checked: "2026-11-01T00:00:00Z" }),
        item({ id: "reach", reach: 3 }),
        item({ id: "unblocks", unblocks: ["x"], reach: 0 }),
        item({ id: "now", when: "now" }),
        item({ id: "urgent", labels: ["money", "urgent"] }),
        item({ id: "anytime" }),
      ]),
    ).toEqual(["urgent", "now", "unblocks", "reach", "old-anytime", "anytime"]);
  });

  it("reads a start that has passed as now, and an unchecked item as the newest", () => {
    expect(
      order([
        item({ id: "unchecked", checked: null }),
        item({ id: "started", startsAt: "2026-12-18T19:00:00Z" }),
        item({ id: "checked" }),
      ]),
    ).toEqual(["started", "checked", "unchecked"]);
  });

  it("keeps the Board's order on a tie", () => {
    expect(order([item({ id: "first" }), item({ id: "second" })])).toEqual(["first", "second"]);
  });
});

describe("inboxPriority", () => {
  it("gives urgent or overdue 4, now 3, unblocking 2, else 1", () => {
    expect(inboxPriority(item({ labels: ["urgent"] }), NOW)).toBe(4);
    expect(inboxPriority(item({ startsAt: "2026-12-18T19:00:00Z" }), NOW)).toBe(4);
    expect(inboxPriority(item({ when: "now" }), NOW)).toBe(3);
    expect(inboxPriority(item({ unblocks: ["x"] }), NOW)).toBe(2);
    expect(inboxPriority(item(), NOW)).toBe(1);
    expect(inboxPriority(item({ startsAt: "2026-12-19T19:00:00Z" }), NOW)).toBe(1);
  });
});

describe("inboxFacets", () => {
  const domains = [
    { slug: "ops", label: "Ops", color: "#1" },
    { slug: "money", label: "Money", color: "#2" },
  ];
  const desk = { slug: "desk", domains } as unknown as BoardDesk;
  const other = { slug: "other", domains } as unknown as BoardDesk;
  const entry = (
    id: string,
    domain: string,
    labels: ReadonlyArray<string>,
    owner = desk,
  ): InboxItemEntry => ({
    kind: "item",
    key: `${owner.slug}/${id}`,
    row: {
      key: `${owner.slug}/${id}`,
      desk: owner,
      item: { id, domain, labels } as unknown as BoardItem,
    },
    sent: null,
    at: null,
    wakeAt: null,
  });
  const model = {
    ...EMPTY_INBOX,
    needs: [
      entry("a", "ops", ["urgent"]),
      entry("b", "money", []),
      entry("c", "ops", []),
      entry("e", "ops", [], other),
    ],
    inflight: { ...EMPTY_INBOX.inflight, acting: [entry("d", "money", ["urgent"])] },
  };
  const none = { domains: [], labels: [], desk: null };

  it("counts the tab's asks per desk, domain and label, each under the other picks", () => {
    expect(inboxFacets(model, "needs", none)).toEqual({
      desks: [
        { desk, count: 3 },
        { desk: other, count: 1 },
      ],
      domains: [
        { domain: domains[0], count: 3 },
        { domain: domains[1], count: 1 },
      ],
      labels: [{ label: "urgent", count: 1 }],
    });
    // The urgent pick narrows the domain counts; the Money pick narrows the label counts.
    expect(
      inboxFacets(model, "needs", { ...none, domains: ["money"], labels: ["urgent"] }),
    ).toEqual({
      desks: [
        { desk, count: 0 },
        { desk: other, count: 0 },
      ],
      domains: [
        { domain: domains[0], count: 1 },
        { domain: domains[1], count: 0 },
      ],
      labels: [{ label: "urgent", count: 0 }],
    });
    // A desk pick narrows the domain and label counts, not the other desks'.
    expect(inboxFacets(model, "needs", { ...none, desk: "other" })).toEqual({
      desks: [
        { desk, count: 3 },
        { desk: other, count: 1 },
      ],
      domains: [
        { domain: domains[0], count: 1 },
        { domain: domains[1], count: 0 },
      ],
      labels: [{ label: "urgent", count: 0 }],
    });
    // Another tab keeps every chip, with its own counts.
    expect(inboxFacets(model, "running", none).domains).toEqual([
      { domain: domains[0], count: 0 },
      { domain: domains[1], count: 1 },
    ]);
  });

  it("keeps one desk's rows, and threads, under a desk pick", () => {
    const filtered = filterInbox(model, { ...none, desk: "other" });
    expect(filtered.needs.map((row) => row.key)).toEqual(["other/e"]);
    expect(filtered.inflight.acting).toEqual([]);
    expect(isInboxFilterActive({ ...none, desk: "other" })).toBe(true);
    expect(isInboxFilterActive(none)).toBe(false);
  });
});

describe("inboxClosedDay", () => {
  it("groups by this device's calendar days, across midnight and the week", () => {
    const now = new Date(2026, 11, 21, 0, 5);
    expect(inboxClosedDay(new Date(2026, 11, 21, 0, 0).toISOString(), now)).toBe("today");
    expect(inboxClosedDay(new Date(2026, 11, 20, 23, 59).toISOString(), now)).toBe("yesterday");
    expect(inboxClosedDay(new Date(2026, 11, 20, 0, 0).toISOString(), now)).toBe("yesterday");
    expect(inboxClosedDay(new Date(2026, 11, 19, 23, 59).toISOString(), now)).toBe("week");
    const lateNow = new Date(2026, 11, 21, 23, 59);
    expect(inboxClosedDay(new Date(2026, 11, 21, 0, 1).toISOString(), lateNow)).toBe("today");
  });
});

describe("closedAskExchange", () => {
  const user = (messageId: string, text: string, at?: string) => ({
    item: {
      type: "user_message",
      messageId,
      text,
      ...(at === undefined ? {} : { updatedAt: DateTime.makeUnsafe(at) }),
    },
  });
  const reply = (messageId: string, text: string) => ({
    item: { type: "assistant_message", messageId, text },
  });

  it("finds the latest answer to the ask and the first reply after it", () => {
    const items = [
      user("u1", "Board rotate: Not yet"),
      reply("a1", "Holding off."),
      user("u2", "Board other: Yes"),
      user("u3", "Board rotate: Rotate now"),
      reply("a2", ""),
      { item: { type: "reasoning" } },
      reply("a3", "Rotated the keys."),
      reply("a4", "Anything else?"),
    ];
    expect(closedAskExchange(items, "rotate", null)).toEqual({
      answer: { messageId: "u3", text: "Board rotate: Rotate now", at: null },
      reply: "Rotated the keys.",
    });
  });

  it("has no answer when the thread holds none, and no reply until one comes", () => {
    expect(closedAskExchange([user("u1", "Board other: Yes")], "rotate", null)).toEqual({
      answer: null,
      reply: null,
    });
    expect(closedAskExchange([user("u1", "Board rotate: Go")], "rotate", null).reply).toBeNull();
  });

  // r1 x1#2: a Reopen, or the Park before a watch closed the ask, is no answer.
  const answered = [
    user("u1", "Board rotate: Rotate now", "2026-12-21T12:00:01Z"),
    reply("a1", "Rotated."),
    user("u2", "Board rotate: Reopen", "2026-12-21T13:00:00Z"),
    reply("a2", "Reopened."),
  ];
  const receipt = { text: "Rotate now", at: "2026-12-21T12:00:00.000Z" };

  it("finds the answer, not a Reopen sent after it", () => {
    const expected = {
      answer: { messageId: "u1", text: "Board rotate: Rotate now", at: "2026-12-21T12:00:01.000Z" },
      reply: "Rotated.",
    };
    // By the receipt's message, by its text and time (an older build's), or with no receipt.
    expect(closedAskExchange(answered, "rotate", { ...receipt, messageId: "u1" })).toEqual(
      expected,
    );
    expect(closedAskExchange(answered, "rotate", { ...receipt, messageId: null })).toEqual(
      expected,
    );
    expect(closedAskExchange(answered, "rotate", null)).toEqual(expected);
    // The same words sent before this answer are another answer's.
    expect(
      closedAskExchange(answered, "rotate", {
        ...receipt,
        at: "2026-12-21T12:30:00Z",
        messageId: null,
      }).answer,
    ).toBeNull();
  });

  it("takes no Park, Unpark or Snooze as the answer of an ask a watch closed later", () => {
    const moved = [
      user("u1", "Board rotate: Park"),
      reply("a1", "Parked."),
      user("u2", "Board rotate: Snooze until 2026-12-22 9:00 AM"),
      user("u3", "Board rotate: Unpark"),
    ];
    expect(closedAskExchange(moved, "rotate", null)).toEqual({ answer: null, reply: null });
  });
});

describe("Recently closed", () => {
  const now = "2026-12-21T14:00:00Z";
  const desk = (fields: Partial<BoardDesk>): BoardDesk => ({
    ...parseBoardPayload({ desks: [{ name: "Lab", slug: "lab" }] })!.desks[0]!,
    environmentId: "mac",
    ...fields,
  });
  const boardOf = (fields: Partial<BoardDesk>): BoardData => ({
    ...parseBoardPayload({ desks: [] })!,
    desks: [desk(fields)],
  });
  const closed = (data: BoardData, sent: BoardSentAnswers, reads = READ, at = now) =>
    buildInbox({
      data,
      reads,
      sent,
      moves: {},
      threads: [],
      rules: { now: at, localLastVisitedAt: {} },
    }).closed.filter((entry): entry is InboxClosedAsk => entry.kind === "closed");
  const rotate = parseBoardPayload({
    desks: [
      { name: "Lab", slug: "lab", items: [{ id: "rotate", ask: "Rotate?", options: ["Yes"] }] },
    ],
  })!.desks[0]!.items[0]!;
  const sent = recordBoardSentAnswer({}, "lab/rotate", {
    ...boardSentAsk(rotate),
    answer: "Yes",
    sentAt: "2026-12-21T12:00:00Z",
    environmentId: "mac",
    threadId: "chosen",
  });

  it("lists an answered ask gone from its desk only once the desk read in full (r1 x1#3)", () => {
    const gone = boardOf({});
    expect(closed(gone, sent).map((entry) => entry.key)).toEqual(["lab/rotate"]);
    // A file the desk couldn't read may be that ask, and a failed or missing read shows nothing.
    expect(closed(boardOf({ errors: ["rotate.md: no frontmatter block"] }), sent)).toEqual([]);
    expect(closed(gone, sent, { failed: ["mac"], unanswered: [] })).toEqual([]);
    expect(closed(gone, sent, { failed: [], unanswered: ["mac"] })).toEqual([]);
  });

  it("keeps an answer only for the question its done item closed (r1 #2)", () => {
    // The desk rewrote rotate in place for its next step, then closed that one.
    const rewritten = boardOf({
      thread: "t3code://threads/mac/desk",
      done: [
        {
          id: "rotate",
          ask: "Delete the old keys?",
          summary: "",
          domain: null,
          labels: [],
          thread: "t3code://threads/mac/new",
          closedAt: now,
        },
      ],
    });
    const [entry] = closed(rewritten, sent);
    expect(entry?.answer).toBeNull();
    expect(closedAskThread(entry!)).toEqual({ environmentId: "mac", threadId: "new" });
  });

  it("keeps a done item's answer as long as the item lists, however long before it closed (r1 #7)", () => {
    // An older build's receipt: the ask only in its fingerprint.
    const legacy: BoardSentAnswers = {
      "lab/rotate": {
        answer: "Yes",
        fingerprint: boardAnswerFingerprint({ ask: "Rotate?", summary: "", options: [] }),
        sentAt: "2026-12-14T12:00:00Z",
        environmentId: "mac",
        threadId: "chosen",
      },
    };
    const done = boardOf({
      done: [
        {
          id: "rotate",
          ask: "Rotate?",
          summary: "",
          domain: null,
          labels: [],
          thread: "t3code://threads/mac/desk",
          closedAt: "2026-12-15T11:00:00Z",
        },
      ],
    });
    for (const at of ["2026-12-21T12:00:00Z", "2026-12-21T12:01:00Z"]) {
      const [entry] = closed(done, legacy, READ, at);
      expect(entry?.answer?.text).toBe("Yes");
      expect(closedAskThread(entry!)).toMatchObject({ threadId: "chosen" });
    }
  });

  it("calls a closed ask done only once a run finished after the answer (r1 #10)", () => {
    const entry = closed(boardOf({}), sent)[0]!;
    const shell = (status: string, completedAt: string | null) =>
      ({ latestRun: { status, completedAt } }) as unknown as EnvironmentThreadShell;
    // The run the answer started failed with no reply, desk closure or not.
    expect(inboxClosedState(entry, shell("failed", "2026-12-21T12:01:00Z"))).toBe("noReply");
    expect(
      inboxClosedState({ ...entry, deskClosed: true }, shell("failed", "2026-12-21T12:01:00Z")),
    ).toBe("noReply");
    expect(inboxClosedState(entry, shell("completed", "2026-12-21T11:59:00Z"))).toBe("noReply");
    expect(inboxClosedState(entry, null)).toBe("noReply");
    expect(inboxClosedState(entry, shell("completed", "2026-12-21T12:01:00Z"))).toBe("done");
    expect(inboxClosedState({ ...entry, answer: null }, null)).toBe("bot");
  });
});

describe("isStuckAsk", () => {
  const hoursAgo = (hours: number) => new Date(NOW - hours * 60 * 60 * 1000).toISOString();

  it("calls a working ask stuck once nothing touched it for 3 hours", () => {
    expect(isStuckAsk({ at: hoursAgo(2.9) }, NOW)).toBe(false);
    expect(isStuckAsk({ at: hoursAgo(3) }, NOW)).toBe(true);
    // An ask the bot never checked has nothing to measure from.
    expect(isStuckAsk({ at: null }, NOW)).toBe(false);
  });
});

describe("buildInbox", () => {
  const data = parseBoardPayload({
    built: "2026-12-18T09:00:00-06:00",
    desks: [
      {
        name: "Studio",
        slug: "studio",
        items: [
          {
            id: "copy",
            type: "send",
            ask: "Send the launch note?",
            when: "later",
            summary: "Ready",
            options: ["Send it", "Hold"],
            checked: "2026-12-18T09:00:00-06:00",
          },
        ],
      },
    ],
  })!;
  const copy = data.desks[0]!.items[0]!;
  const answered = {
    "studio/copy": {
      answer: "Hold",
      fingerprint: boardAnswerFingerprint(copy),
      sentAt: "2026-12-18T15:02:40.000Z",
      environmentId: "env",
      threadId: "desk",
    },
  };
  const tabAt = (now: string, moves: InboxMoveRecords, sent: typeof answered | {} = {}) => {
    const model = buildInbox({
      data: withAnswersFromHere(data, sent, Date.parse(now)),
      reads: READ,
      sent,
      moves,
      threads: [],
      rules: { now, localLastVisitedAt: {} },
    });
    return {
      tab: inboxAskTab(model, "studio/copy"),
      stuck: model.inflight.stuck.length,
    };
  };
  const unpark: InboxMoveRecords = {
    "studio/copy": {
      kind: "unpark",
      fingerprint: inboxMoveFingerprint(copy),
      at: "2026-12-18T15:02:20.000Z",
    },
  };

  it("lists an ask answered after its move in progress, not where the move put it", () => {
    expect(tabAt("2026-12-18T15:03:00.000Z", {}).tab).toBe("snoozed");
    expect(tabAt("2026-12-18T15:03:00.000Z", unpark).tab).toBe("needs");
    expect(tabAt("2026-12-18T15:03:00.000Z", unpark, answered).tab).toBe("running");
  });

  it("lists Snoozed by wake time, then the asks with none (parked, later, not ready) oldest first", () => {
    const now = "2026-12-18T15:03:00.000Z";
    const ask = (id: string, fields: Record<string, unknown>) => ({
      id,
      type: "send",
      ask: id,
      summary: "",
      options: ["Ok"],
      ...fields,
    });
    const board = parseBoardPayload({
      built: "2026-12-18T09:00:00-06:00",
      desks: [
        {
          name: "Studio",
          slug: "studio",
          items: [
            ask("parkedNew", { when: "now", checked: "2026-12-18T08:00:00-06:00" }),
            ask("laterOld", { when: "later", checked: "2026-12-16T08:00:00-06:00" }),
            ask("notReady", {
              when: "now",
              banner: "Waiting on the bank",
              checked: "2026-12-17T08:00:00-06:00",
            }),
            ask("startsMonday", { when: "anytime", startsAt: "2026-12-21T15:00:00Z" }),
            ask("snoozedTomorrow", { when: "now", checked: "2026-12-18T07:00:00-06:00" }),
          ],
        },
      ],
    })!;
    const items = board.desks[0]!.items;
    const record = (id: string, move: { kind: "park" } | { kind: "snooze"; until: string }) => ({
      ...move,
      fingerprint: inboxMoveFingerprint(items.find((entry) => entry.id === id)!),
      at: "2026-12-18T15:00:00.000Z",
    });
    const model = buildInbox({
      data: board,
      reads: READ,
      sent: {},
      moves: {
        "studio/parkedNew": record("parkedNew", { kind: "park" }),
        "studio/snoozedTomorrow": record("snoozedTomorrow", {
          kind: "snooze",
          until: "2026-12-19T15:00:00.000Z",
        }),
      },
      threads: [],
      rules: { now, localLastVisitedAt: {} },
    });
    expect(model.snoozed.map((entry) => [entry.key, entry.wakeAt])).toEqual([
      ["studio/snoozedTomorrow", "2026-12-19T15:00:00.000Z"],
      ["studio/startsMonday", "2026-12-21T15:00:00Z"],
      ["studio/laterOld", null],
      ["studio/notReady", null],
      ["studio/parkedNew", null],
    ]);
    expect(inboxAskTab(model, "studio/notReady")).toBe("snoozed");
  });

  it("keeps an answer that still locks the ask in progress past two hours, then calls it stuck", () => {
    expect(tabAt("2026-12-18T17:30:00.000Z", {}, answered)).toEqual({ tab: "running", stuck: 0 });
    expect(tabAt("2026-12-18T18:05:00.000Z", {}, answered)).toEqual({ tab: "running", stuck: 1 });
  });

  it("lets go of an answer once the desk applies it, even with a check stamped in the answer's minute", () => {
    // Snoozed at 9:02:12 CT; the desk sets tomorrow's start and writes its check as 9:02.
    const errand = { ...copy, type: "do", when: "anytime", options: [] };
    const applied = {
      ...errand,
      startsAt: "2026-12-19T09:00:00-06:00",
      checked: "2026-12-18T09:02:00-06:00",
    };
    const tabOn = (item: BoardItem, sent: BoardSentAnswers) => {
      const now = "2026-12-18T15:05:00.000Z";
      const board = { ...data, desks: [{ ...data.desks[0]!, items: [item] }] };
      return inboxAskTab(
        buildInbox({
          data: withAnswersFromHere(board, sent, Date.parse(now)),
          reads: READ,
          sent,
          moves: {},
          threads: [],
          rules: { now, localLastVisitedAt: {} },
        }),
        "studio/copy",
      );
    };
    const snooze = {
      ...answered["studio/copy"],
      answer: "Snooze",
      sentAt: "2026-12-18T15:02:12.000Z",
      fingerprint: boardAnswerFingerprint(errand),
    };
    const fromThisBuild = { "studio/copy": { ...snooze, ...boardSentAsk(errand) } };
    expect(tabOn(errand, fromThisBuild)).toBe("running");
    expect(tabOn(applied, fromThisBuild)).toBe("snoozed");
    // An older build's receipt keeps its own rule: it holds until a check after the answer.
    expect(tabOn(applied, { "studio/copy": snooze })).toBe("running");
  });

  it("lets a Reopen free the ask its answer closed, even with a check in the answer's minute (r1 #11)", () => {
    const rotate = { ...copy, when: "now", checked: "2026-12-21T12:00:00Z" };
    const receipt = {
      ...boardSentAsk(rotate),
      answer: "Send it",
      sentAt: "2026-12-21T12:00:05Z",
      environmentId: "env",
      threadId: "desk",
    };
    const place = (entry: BoardSentAnswers[string]) => {
      const now = "2026-12-21T16:00:00Z";
      const sentAnswers = { "studio/copy": entry };
      const board = { ...data, desks: [{ ...data.desks[0]!, items: [rotate] }] };
      const model = buildInbox({
        data: withAnswersFromHere(board, sentAnswers, Date.parse(now)),
        reads: READ,
        sent: sentAnswers,
        moves: {},
        threads: [],
        rules: { now, localLastVisitedAt: {} },
      });
      return [model.needs.length, model.inflight.stuck.length];
    };
    expect(place(receipt)).toEqual([0, 1]);
    expect(place({ ...receipt, reopenedAt: "2026-12-21T12:30:00Z" })).toEqual([1, 0]);
  });
});
