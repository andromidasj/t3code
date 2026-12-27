import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";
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
  closedAskEvidence,
  closedAskThread,
  compareInboxUrgency,
  EMPTY_INBOX,
  filterInbox,
  inboxFacets,
  isInboxFilterActive,
  isStuckAsk,
  inboxAskTab,
  inboxClosedDay,
  inboxClosedState,
  inboxTabCount,
  inboxThreadWaits,
  nextInboxAsk,
  queuedAnswerRevision,
  readInboxTab,
  type InboxBoardReads,
  type InboxClosedAsk,
  type InboxFilter,
  type InboxItemEntry,
} from "./inbox.logic";
import { boardProjectEntries } from "./homeProjects.logic";
import { inboxMoveFingerprint, type InboxMoveRecords } from "./inboxMoves.logic";
import { inboxRuns } from "./inboxRuns.logic";
import { shownPillItem } from "./statusPill";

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

  it("filters projects, runs and ended runs by the desk pick alone (x1 #1)", () => {
    const desks = parseBoardPayload({
      desks: [
        {
          slug: "studio",
          name: "Studio",
          domains,
          projects: [{ name: "Launch", pinned: true }],
          runs: [
            { id: "fork/r1", title: "Build", state: "running" },
            { id: "fork/r2", title: "Deploy", state: "running", domain: "ops" },
          ],
        },
      ],
    })!.desks;
    const ended = {
      kind: "ended" as const,
      key: "studio/fork/r0",
      desk: desks[0]!,
      title: "Lint",
      status: "done" as const,
      thread: null,
      at: "2026-12-18T19:00:00Z",
      steps: [],
    };
    const tagged = {
      ...model,
      runs: inboxRuns(desks),
      projects: boardProjectEntries(desks, []).map((project) => ({
        kind: "project" as const,
        key: project.key,
        project,
        asks: [],
        runs: [],
      })),
      closed: [ended],
    };
    const kept = (filter: Partial<InboxFilter>) => {
      const filtered = filterInbox(tagged, { ...none, ...filter });
      return [filtered.projects, filtered.runs, filtered.closed].map((rows) =>
        rows.map((row) => row.key),
      );
    };
    const all = [["studio/Launch"], ["|studio/fork/r1", "|studio/fork/r2"], ["studio/fork/r0"]];
    expect(kept({ domains: ["money"] })).toEqual(all);
    expect(kept({ labels: ["urgent"] })).toEqual(all);
    expect(kept({ desk: "studio" })).toEqual(all);
    expect(kept({ desk: "desk" })).toEqual([[], [], []]);
    // Their chips count the asks alone.
    expect(inboxFacets(tagged, "running", none).domains).toEqual([
      { domain: domains[0], count: 0 },
      { domain: domains[1], count: 1 },
    ]);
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

describe("queuedAnswerRevision", () => {
  const messageId = MessageId.make("u1");
  const now = (
    text: string,
    status: OrchestrationV2Run["status"] = "queued",
    startedAt: string | null = null,
    attachments: ReadonlyArray<unknown> = [],
  ) =>
    queuedAnswerRevision(
      {
        runs: [{ userMessageId: messageId, status, startedAt }],
        messages: [{ id: messageId, text, attachments }],
      },
      "rotate",
      { answer: "Rotate now", messageId },
    );

  it("follows a queued answer's edits, and lets go of one removed or edited into something else", () => {
    expect(now("Board rotate: Rotate now")).toBeUndefined();
    expect(now("Board rotate: Not yet")).toBe("Not yet");
    expect(now("Board rotate: Rotate now", "cancelled")).toBeNull();
    // Stopped once it ran, the bot still has it.
    expect(
      now("Board rotate: Rotate now", "cancelled", "2026-12-18T15:02:20.000Z"),
    ).toBeUndefined();
    expect(now("Never mind")).toBeNull();
    expect(now("Board rotate: Park")).toBeNull();
    expect(now("Board rotate:", "queued", null, ["shot.png"])).toBeUndefined();
  });
});

describe("closedAskEvidence", () => {
  const user = (messageId: string, text: string, at?: string, runId?: string) => ({
    item: {
      type: "user_message",
      messageId,
      text,
      ...(runId === undefined ? {} : { runId }),
      ...(at === undefined ? {} : { updatedAt: DateTime.makeUnsafe(at) }),
    },
  });
  const reply = (messageId: string, text: string, runId?: string) => ({
    item: { type: "assistant_message", messageId, text, ...(runId === undefined ? {} : { runId }) },
  });
  const AT = "2026-12-21T12:00:00.000Z";

  it("finds the answer by its receipt and the first reply in its run", () => {
    const items = [
      user("u1", "Board rotate: Not yet", undefined, "r1"),
      reply("a1", "Holding off.", "r1"),
      user("u3", "Board rotate: Rotate now", undefined, "r3"),
      reply("a2", "", "r3"),
      { item: { type: "reasoning" } },
      reply("a3", "Rotated the keys.", "r3"),
      reply("a4", "Anything else?", "r3"),
    ];
    expect(
      closedAskEvidence(items, "rotate", { text: "Rotate now", at: AT, messageId: "u3" }),
    ).toEqual({
      kind: "located",
      answer: { text: "Rotate now", at: AT, messageId: "u3" },
      reply: "Rotated the keys.",
      revised: null,
    });
  });

  // r2 #2, s2#2: a thread's `Board <id>:` message is no answer from this Mac.
  it("has no answer without a receipt, whatever the thread holds, and waits for a receipt's message", () => {
    const items = [user("u1", "Board rotate: Yes"), reply("a1", "Rotated.")];
    expect(closedAskEvidence(items, "rotate", null)).toEqual({ kind: "none" });
    const receipt = { text: "Yes", at: AT, messageId: "u9" };
    expect(closedAskEvidence(items, "rotate", receipt)).toEqual({
      kind: "unlocated",
      answer: receipt,
    });
  });

  // r1 #8, x1#2: a Reopen sent after the answer is no answer.
  const answered = [
    user("u1", "Board rotate: Rotate now", "2026-12-21T12:00:01Z", "r1"),
    reply("a1", "Rotated.", "r1"),
    user("u2", "Board rotate: Reopen", "2026-12-21T13:00:00Z", "r2"),
    reply("a2", "Reopened.", "r2"),
  ];
  const receipt = { text: "Rotate now", at: AT };
  const expected = {
    kind: "located",
    answer: { text: "Rotate now", at: AT, messageId: "u1" },
    reply: "Rotated.",
    revised: null,
  };

  it("finds the answer, not a Reopen sent after it (r1 #8)", () => {
    // By the receipt's message, or by its text and time (an older build's).
    expect(closedAskEvidence(answered, "rotate", { ...receipt, messageId: "u1" })).toEqual(
      expected,
    );
    expect(closedAskEvidence(answered, "rotate", { ...receipt, messageId: null })).toEqual(
      expected,
    );
    // The same words sent before this answer are another answer's.
    expect(
      closedAskEvidence(answered, "rotate", {
        ...receipt,
        at: "2026-12-21T12:30:00Z",
        messageId: null,
      }).kind,
    ).toBe("unlocated");
  });

  it("takes an older build's first answer of its text from its time on, not the last", () => {
    const again = [...answered, user("u3", "Board rotate: Rotate now", "2026-12-21T14:00:00Z")];
    expect(closedAskEvidence(again, "rotate", { ...receipt, messageId: null })).toEqual(expected);
  });

  // r2 #4: Josh edits his queued answer before it runs.
  it("reads a queued answer edited before it ran, and withdraws one edited into a move or another ask", () => {
    const edited = (text: string) => [
      user("u1", text, undefined, "r1"),
      reply("a1", "Leaving them.", "r1"),
    ];
    const sent = { ...receipt, text: "Yes", messageId: "u1" };
    expect(closedAskEvidence(edited("Board rotate: No"), "rotate", sent)).toEqual({
      kind: "located",
      answer: { text: "No", at: AT, messageId: "u1" },
      reply: "Leaving them.",
      revised: "No",
    });
    for (const text of ["Board other: No", "Board rotate: Park", "Board rotate: Reopen"]) {
      expect(closedAskEvidence(edited(text), "rotate", sent)).toEqual({ kind: "withdrawn" });
    }
  });

  // r2 #5: the desk thread is shared, so a later turn's reply isn't this answer's.
  it("takes the reply from the answer's own turn only", () => {
    const sent = { text: "Yes", at: AT, messageId: "u1" };
    const u1 = user("u1", "Board rotate: Yes", undefined, "r1");
    const a1 = reply("a1", "Rotated.", "r1");
    const invoice = user("u2", "Board invoice: Pay it", "2026-12-21T13:00:00Z", "r2");
    const paid = reply("a2", "Paid the invoice.", "r2");
    const replyTo = (items: ReadonlyArray<{ readonly item: { readonly type: string } }>) => {
      const evidence = closedAskEvidence(items, "rotate", sent);
      return evidence.kind === "located" ? evidence.reply : "not located";
    };
    expect(replyTo([u1])).toBeNull();
    expect(replyTo([u1, invoice, paid])).toBeNull();
    expect(replyTo([u1, a1, invoice, paid])).toBe("Rotated.");
    // Another run's message before this one's reply, and history without run ids.
    expect(replyTo([u1, reply("w1", "Woke for a check.", "r0"), a1])).toBe("Rotated.");
    const bare = user("u1", "Board rotate: Yes");
    expect(replyTo([bare, user("u2", "Board invoice: Pay it"), reply("a2", "Paid.")])).toBeNull();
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

  it("keeps an answer only for the question its done item closed, and finds none in its thread (r1 #2, r2 #2)", () => {
    // The desk rewrote rotate in place for its next step, then closed that one.
    const rewritten = boardOf({
      thread: "t3code://threads/mac/desk",
      done: [
        {
          id: "rotate",
          ask: "Delete the old keys?",
          type: "decide",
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
    // The old answer still sits in the desk's thread.
    const items = [
      { item: { type: "user_message", messageId: "u1", text: "Board rotate: Yes" } },
      { item: { type: "assistant_message", messageId: "a1", text: "Rotated." } },
    ];
    expect(closedAskEvidence(items, "rotate", entry!.answer)).toEqual({ kind: "none" });
    expect(inboxClosedState(entry!, null)).toBe("bot");
  });

  // r2 #3: a desk reuses a short title, with the difference in the summary.
  const budgetDone = (summary: string, thread: string) =>
    boardOf({
      thread: "t3code://threads/mac/desk",
      done: [
        {
          id: "budget",
          ask: "Approve the budget?",
          type: "decide",
          summary,
          domain: null,
          labels: [],
          thread,
          closedAt: now,
        },
      ],
    });
  const budget = {
    answer: "Yes",
    fingerprint: boardAnswerFingerprint({
      ask: "Approve the budget?",
      summary: "$500 for A",
      options: [],
    }),
    sentAt: "2026-12-21T12:00:00Z",
    environmentId: "mac",
    threadId: "chosen",
  };

  it("keeps an answer only for the summary it answered, in either build's record (r2 #3)", () => {
    const modern = { ...budget, ask: "Approve the budget?", messageId: "u1" };
    for (const receipt of [modern, budget]) {
      const answers: BoardSentAnswers = { "lab/budget": receipt };
      const [same] = closed(budgetDone("$500 for A", "t3code://threads/mac/chosen"), answers);
      expect(same?.answer?.text).toBe("Yes");
      expect(closedAskThread(same!)).toMatchObject({ threadId: "chosen" });
      const [changed] = closed(budgetDone("$5,000 for B", "t3code://threads/mac/desk"), answers);
      expect(changed?.answer).toBeNull();
      expect(closedAskThread(changed!)).toEqual({ environmentId: "mac", threadId: "desk" });
    }
  });

  // s2#1: board.py links a sibling's id only while that sibling is open.
  it("keeps an answer whose ask and summary differ from the done item's by Board links alone", () => {
    const answers: BoardSentAnswers = {
      "lab/merge": {
        ...budget,
        fingerprint: boardAnswerFingerprint({
          ask: "Merge [`b`](t3code://board/lab/b) first?",
          summary: "After [`b`](t3code://board/lab/b) lands.",
          options: [],
        }),
      },
    };
    const done = boardOf({
      done: [
        {
          id: "merge",
          ask: "Merge `b` first?",
          type: "decide",
          summary: "After `b` lands.",
          domain: null,
          labels: [],
          thread: null,
          closedAt: now,
        },
      ],
    });
    expect(closed(done, answers)[0]?.answer?.text).toBe("Yes");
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
          type: "decide",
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

  // s2#3: in a shared desk thread the latest run is often another answer's.
  it("calls a closed ask done once a later turn followed its answer, whatever that turn did", () => {
    const entry = closed(boardOf({}), sent)[0]!;
    const shell = (status: string, requestedAt: string) =>
      ({
        latestRun: { status, requestedAt, completedAt: "2026-12-21T13:05:00Z" },
      }) as unknown as EnvironmentThreadShell;
    expect(inboxClosedState(entry, shell("failed", "2026-12-21T13:00:00Z"))).toBe("done");
    expect(inboxClosedState(entry, shell("interrupted", "2026-12-21T13:00:00Z"))).toBe("done");
    // The answer's own run, requested as it went out.
    expect(inboxClosedState(entry, shell("failed", "2026-12-21T12:00:01Z"))).toBe("noReply");
  });
});

describe("a thread whose run ended blocked", () => {
  const now = "2026-12-18T15:00:00.000Z";
  const rules = { now, localLastVisitedAt: {} };
  const blocked = (
    options: { bot?: boolean; run?: string; overrides?: Partial<EnvironmentThreadShell> } = {},
  ): EnvironmentThreadShell => {
    const base = makeThreadFixture({ environmentId: EnvironmentId.make("env"), title: "Blocked" });
    return {
      ...base,
      source: {
        ...base.source,
        createdBy: options.bot ? "agent" : "user",
        latestRunPermissionDenied: true,
      },
      latestRun: {
        runId: RunId.make(options.run ?? "run-1"),
        status: "completed",
        requestedAt: null,
        startedAt: "2026-12-18T13:00:00.000Z",
        completedAt: "2026-12-18T14:00:00.000Z",
        assistantMessageId: null,
      },
      lastVisitedAt: "2026-12-18T12:00:00.000Z",
      ...options.overrides,
    };
  };
  const inbox = (
    thread: EnvironmentThreadShell,
    requestThreads: ReadonlyArray<EnvironmentThreadShell> = [thread],
  ) =>
    buildInbox({
      data: null,
      reads: READ,
      sent: {},
      moves: {},
      threads: [thread],
      requestThreads,
      rules,
    });
  const shape = (model: ReturnType<typeof inbox>) => ({
    requests: model.requests.map((entry) => entry.request),
    replies: model.replies.length,
    working: model.lanes.working.map((entry) => entry.status),
    finished: model.lanes.finished.map((entry) => entry.status),
    needs: inboxTabCount(model, "needs"),
  });
  const once = { requests: ["blocked"], replies: 0, working: [], finished: [], needs: 1 };

  it("lists once under Needs you, whoever started it, and not as a reply or a finished lane", () => {
    expect(shape(inbox(blocked()))).toEqual(once);
    expect(shape(inbox(blocked({ bot: true })))).toEqual(once);
  });

  it("leaves Needs you once it is opened", () => {
    const overrides = { lastVisitedAt: now };
    const seen = { requests: [], replies: 0, working: [], finished: [], needs: 0 };
    expect(shape(inbox(blocked({ overrides })))).toEqual(seen);
    expect(shape(inbox(blocked({ bot: true, overrides })))).toEqual({
      ...seen,
      finished: ["finished"],
    });
  });

  it("waits in Running when another Space's Needs you lists it", () => {
    expect(shape(inbox(blocked({ bot: true }), []))).toEqual({
      requests: [],
      replies: 0,
      working: ["waiting"],
      finished: [],
      needs: 0,
    });
  });

  it("gives way to a real approval, and a later blocked run is another row", () => {
    const asking = blocked({ overrides: { hasPendingApprovals: true } });
    expect(shape(inbox(asking))).toEqual({ ...once, requests: ["approval"] });
    const [first, second] = ["run-1", "run-2"].map(
      (run) => inbox(blocked({ run })).requests[0]!.key,
    );
    expect(first).not.toBe(second);
  });

  it("makes an answered ask over it wait on the user until it is opened", () => {
    const thread = blocked();
    const ref = { environmentId: thread.environmentId, threadId: thread.id };
    expect(inboxThreadWaits([thread], ref, rules)).toBe(true);
    expect(inboxThreadWaits([{ ...thread, lastVisitedAt: now }], ref, rules)).toBe(false);
  });

  it("is passed over when an answer opens the next row", () => {
    const rows: ReadonlyArray<{ readonly key: string; readonly request?: "blocked" }> = [
      { key: "a" },
      { key: "blocked", request: "blocked" },
      { key: "b" },
    ];
    expect(nextInboxAsk(rows, "a")?.key).toBe("b");
    expect(nextInboxAsk(rows.slice(0, 2), "a")).toBeNull();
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
      data: withAnswersFromHere(data, sent),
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

  describe("an answered ask's start", () => {
    const errand: BoardItem = { ...copy, type: "do", when: "anytime", options: [] };
    const MONDAY = "2026-12-21T09:00:00-06:00";
    const BEFORE = "2026-12-20T15:00:00.000Z";
    const AFTER = "2026-12-21T15:05:00.000Z";
    const answerTo = (item: BoardItem) => ({
      ...boardSentAsk(item),
      answer: "snooze until Monday",
      sentAt: "2026-12-18T15:02:12.000Z",
      environmentId: "env",
      threadId: "desk",
    });
    const place = (item: BoardItem, entry: BoardSentAnswers[string], now: string) => {
      const sent = { "studio/copy": entry };
      const board = { ...data, desks: [{ ...data.desks[0]!, items: [item] }] };
      const model = buildInbox({
        data: withAnswersFromHere(board, sent),
        reads: READ,
        sent,
        moves: {},
        threads: [],
        rules: { now, localLastVisitedAt: {} },
      });
      return [inboxAskTab(model, "studio/copy"), model.snoozed[0]?.wakeAt ?? null];
    };

    it("snoozes the ask until the start its desk set for the answer, then needs him again", () => {
      const answer = answerTo(errand);
      const snoozed = { ...errand, startsAt: MONDAY, checked: "2026-12-18T09:03:00-06:00" };
      expect(place(errand, answer, BEFORE)).toEqual(["running", null]);
      expect(place(snoozed, answer, BEFORE)).toEqual(["snoozed", MONDAY]);
      expect(place({ ...snoozed, when: "now" }, answer, AFTER)).toEqual(["needs", null]);
      expect(place({ ...errand, when: "later" }, answer, BEFORE)).toEqual(["snoozed", null]);
    });

    it("keeps an ask answered before its existing start in Running once that start passes", () => {
      const dated = { ...errand, startsAt: MONDAY };
      expect(place(dated, answerTo(dated), BEFORE)).toEqual(["running", null]);
      expect(place({ ...dated, when: "now" }, answerTo(dated), AFTER)).toEqual(["running", null]);
    });
  });

  it("lists a reworded ask with a history under Needs you, whatever an older build sent on it (Deep Review r1 #1)", () => {
    const asked: BoardItem = { ...copy, when: "now", turn: "josh", turns: [] };
    // As the base build wrote it: no `closed`, though its desk may have closed that ask since.
    const sent: BoardSentAnswers = {
      "studio/copy": {
        ask: asked.ask,
        domain: asked.domain,
        labels: asked.labels,
        ...answered["studio/copy"],
        messageId: "m1",
      },
    };
    const place = (item: BoardItem) =>
      inboxAskTab(
        buildInbox({
          data: withAnswersFromHere(
            { ...data, desks: [{ ...data.desks[0]!, items: [item] }] },
            sent,
          ),
          reads: READ,
          sent,
          moves: {},
          threads: [],
          rules: { now: "2026-12-18T15:03:00.000Z", localLastVisitedAt: {} },
        }),
        "studio/copy",
      );
    expect(place(asked)).toBe("running");
    expect(place({ ...asked, ask: "Send the second launch note?" })).toBe("needs");
    expect(place({ ...asked, options: [] })).toBe("needs");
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
        data: withAnswersFromHere(board, sentAnswers),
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

  it("joins a project's asks and runs through encoded thread links (r1 #11)", () => {
    const thread = makeThreadFixture({
      id: ThreadId.make("mcp:launch:abc"),
      environmentId: EnvironmentId.make("env"),
    });
    const link = `t3-thread://v2/env/${encodeURIComponent(thread.id)}`;
    const board = parseBoardPayload({
      desks: [
        {
          slug: "studio",
          name: "Studio",
          items: [{ id: "logo", type: "decide", ask: "Logo?", when: "now", thread: link }],
          projects: [{ name: "Beacon", thread: link }],
          runs: [{ id: "render/logo", title: "Logo export", thread: link }],
        },
      ],
    })!;
    const model = buildInbox({
      data: board,
      reads: READ,
      sent: {},
      moves: {},
      threads: [thread],
      rules: { now: "2026-12-21T16:00:00Z", localLastVisitedAt: {} },
      projects: boardProjectEntries(board.desks, [thread]),
    });
    const [beacon] = model.projects;
    expect(beacon!.asks.map((entry) => entry.key)).toEqual(["studio/logo"]);
    expect(beacon!.runs.map((entry) => entry.key)).toEqual([model.runs[0]!.key]);
  });
});

describe("the status pill's item in front", () => {
  const item = (id: string, waits = false) => ({ id, waits });
  const working = item("working");
  const stepped = { id: "working", among: ["mismatch", "working"] };

  it("stays on what the user stepped to until something newer ranks above it", () => {
    const mismatch = item("mismatch");
    expect(shownPillItem([mismatch, working], stepped)).toBe(working);
    const error = item("error");
    expect(shownPillItem([error, mismatch, working], stepped)).toBe(error);
    const request = item("request", true);
    expect(shownPillItem([request, error, mismatch, working], stepped)).toBe(request);
  });

  it("never leaves a request they chose, and falls back to the first once it is gone", () => {
    const [older, chosen] = [item("older", true), item("chosen", true)];
    const choice = { id: "chosen", among: [] };
    expect(shownPillItem([older, chosen], choice)).toBe(chosen);
    expect(shownPillItem([older], choice)).toBe(older);
  });
});
