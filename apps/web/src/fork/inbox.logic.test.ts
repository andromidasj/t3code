import { describe, expect, it } from "vite-plus/test";

import { parseBoardPayload, type BoardDesk, type BoardItem } from "./boardData";
import {
  boardAnswerFingerprint,
  boardSentAsk,
  withAnswersFromHere,
  type BoardSentAnswers,
} from "./boardSentAnswers";
import {
  buildInbox,
  closedAskExchange,
  compareInboxUrgency,
  EMPTY_INBOX,
  filterInbox,
  inboxFacets,
  isInboxFilterActive,
  inboxPriority,
  isStuckAsk,
  inboxAskTab,
  inboxClosedDay,
  readInboxTab,
  type InboxItemEntry,
} from "./inbox.logic";
import { inboxMoveFingerprint, type InboxMoveRecords } from "./inboxMoves.logic";

const NOW = Date.parse("2026-12-18T20:00:00Z");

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
  const user = (messageId: string, text: string) => ({
    item: { type: "user_message", messageId, text },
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
    expect(closedAskExchange(items, "rotate")).toEqual({
      answer: { messageId: "u3", text: "Board rotate: Rotate now" },
      reply: "Rotated the keys.",
    });
  });

  it("has no answer when the thread holds none, and no reply until one comes", () => {
    expect(closedAskExchange([user("u1", "Board other: Yes")], "rotate")).toEqual({
      answer: null,
      reply: null,
    });
    expect(closedAskExchange([user("u1", "Board rotate: Go")], "rotate").reply).toBeNull();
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
});
