import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";

import { boardProjectKey } from "./board.logic";
import { parseBoardPayload } from "./boardData";
import {
  answerEnd,
  deskHub,
  deskMoving,
  deskPulls,
  deskRowTarget,
  deskTargetFromSearch,
  deskTargetRow,
  deskTargetSearch,
  holdDeskRows,
  matchDeskThreads,
  type DeskHold,
  type DeskMovingEntry,
  type DeskSections,
  turnDeskHolds,
} from "./frontDesk.logic";
import { showsWholeApproval } from "./dockedRequests";
import { boardProjectEntries } from "./homeProjects.logic";
import { buildInbox, type InboxItemEntry, type InboxReplyEntry } from "./inbox.logic";

const NOW = "2026-12-28T18:00:00Z";
const env = EnvironmentId.make("env");

type Fixture = NonNullable<Parameters<typeof makeThreadFixture>[0]>;

const run = (status: "running" | "failed" | "completed"): NonNullable<Fixture["latestRun"]> => ({
  runId: RunId.make("run"),
  status,
  requestedAt: "2026-12-28T17:00:00Z",
  startedAt: "2026-12-28T17:00:00Z",
  completedAt: status === "running" ? null : "2026-12-28T17:30:00Z",
  assistantMessageId: null,
});

const thread = (id: string, overrides: Fixture = {}) =>
  makeThreadFixture({
    id: ThreadId.make(id),
    environmentId: env,
    title: id,
    latestUserAuthoredMessageAt: "2026-12-28T16:00:00Z",
    ...overrides,
  });

/** A bot's own thread, which the Inbox lists as a lane. */
const lane = (id: string, overrides: Fixture = {}) => {
  const made = thread(id, { latestUserAuthoredMessageAt: null, ...overrides });
  return { ...made, source: { ...made.source, createdBy: "agent" as const } };
};

const under = (parent: string): Pick<Fixture, "lineage"> => ({
  lineage: {
    parentThreadId: ThreadId.make(parent),
    rootThreadId: ThreadId.make(parent),
    relationshipToParent: "fork",
  },
});

const board = (desk: Record<string, unknown>) =>
  parseBoardPayload({ desks: [{ slug: "bakery", name: "Bakery", items: [], ...desk }] })!;

const ask = (id: string, at: string | null = null): InboxItemEntry => {
  const data = board({ items: [{ id, type: "decide", ask: id, when: "now", checked: at }] });
  const desk = data.desks[0]!;
  const row = { key: `bakery/${id}`, desk, item: desk.items[0]! };
  return { kind: "item", key: row.key, row, sent: null, at, wakeAt: null };
};

const reply = (id: string, at: string | null = null): InboxReplyEntry => ({
  kind: "reply",
  key: `env:${id}`,
  thread: thread(id),
  at,
});

const moving = (
  threads: ReadonlyArray<ReturnType<typeof thread>>,
  options: {
    readonly data?: ReturnType<typeof board>;
    readonly deskThreads?: ReadonlyArray<string>;
    readonly launchers?: ReadonlyMap<string, string>;
  } = {},
) => {
  const data = options.data ?? board({});
  const model = buildInbox({
    data,
    reads: { failed: [], unanswered: [] },
    sent: {},
    moves: {},
    threads,
    rules: { now: NOW, localLastVisitedAt: {} },
    projects: boardProjectEntries(data.desks, threads),
  });
  return deskMoving({
    model,
    threads,
    allThreads: threads,
    launchers: options.launchers ?? new Map(),
    deskThreads: new Set(options.deskThreads ?? []),
    isLive: (entry) => entry.settledAt === null,
  });
};

describe("the composer's target", () => {
  it("survives the route both ways, encoded thread ids included", () => {
    const targets = [
      { kind: "new" },
      { kind: "ask", key: "bakery/cover" },
      { kind: "request", key: "env:thread:request" },
      { kind: "thread", environmentId: env, threadId: ThreadId.make("mcp:launch:abc") },
    ] as const;
    for (const target of targets) {
      expect(deskTargetFromSearch(deskTargetSearch(target))).toEqual(target);
    }
  });

  it("is new work for a route that names no thread", () => {
    expect(deskTargetFromSearch({ deskThread: "nonsense" })).toEqual({ kind: "new" });
  });

  it("finds the effort a lane's thread belongs to", () => {
    const [entry] = moving([
      thread("survey"),
      lane("cover", { ...under("survey"), latestRun: run("running") }),
    ]);
    const sections: DeskSections = { needs: [], back: [], moving: [entry!] };
    const target = {
      kind: "thread",
      environmentId: env,
      threadId: ThreadId.make("cover"),
    } as const;
    expect(deskTargetRow(sections, target)?.row).toBe(entry);
    expect(deskRowTarget(entry!)).toEqual({ ...target, threadId: "survey" });
  });
});

describe("holdDeskRows", () => {
  const hold = (section: DeskHold["section"], index: number, row: DeskHold["row"]) =>
    new Map([[row.key, { section, index, row }]]);

  it("keeps an answered ask where it was opened, and lists it nowhere else", () => {
    const [a, b, c] = [ask("a"), ask("b"), ask("c")];
    const live: DeskSections = { needs: [a, c], back: [], moving: [] };
    const shown = holdDeskRows(live, hold("needs", 1, b));
    expect(shown.needs.map((row) => row.key)).toEqual(["bakery/a", "bakery/b", "bakery/c"]);
  });

  it("keeps a read reply in Came back, and an open row's place as others arrive", () => {
    const open = reply("open");
    const live: DeskSections = {
      needs: [],
      back: [reply("newer"), reply("other"), open],
      moving: [],
    };
    expect(holdDeskRows(live, hold("back", 0, open)).back[0]).toBe(open);
    expect(holdDeskRows({ ...live, back: [] }, hold("back", 4, open)).back).toEqual([open]);
  });

  it("shows the newest version of an ask that changed while open", () => {
    const [before, after] = [ask("a", "2026-12-28T10:00:00Z"), ask("a", "2026-12-28T17:00:00Z")];
    const live: DeskSections = { needs: [after], back: [], moving: [] };
    expect(holdDeskRows(live, hold("needs", 0, before)).needs).toEqual([after]);
  });

  it("finds an answered ask in Moving, and lists it once while it is open in either place", () => {
    const answered = ask("a");
    const part = { kind: "ask", key: "a", title: "a", state: "working", at: null } as const;
    const working: DeskMovingEntry = {
      kind: "moving",
      key: "ask:bakery/a",
      title: "a",
      state: "working",
      at: null,
      parts: [{ ...part, entry: answered }],
      thread: null,
      pulls: deskPulls([]),
    };
    const live: DeskSections = { needs: [], back: [], moving: [working] };
    const target = deskRowTarget(working)!;
    expect(deskTargetRow(live, target)?.row).toBe(working);
    expect(holdDeskRows(live, hold("needs", 0, answered))).toEqual({
      needs: [answered],
      back: [],
      moving: [],
    });
  });
});

describe("turnDeskHolds", () => {
  const [running] = moving([thread("survey", { latestRun: run("running") })]);
  const holds = new Map([[running!.key, { section: "moving", index: 0, row: running! } as const]]);

  it("shows an open Moving row's answer in its place once the thread is back", () => {
    const back = reply("survey");
    const live: DeskSections = { needs: [], back: [reply("other"), back], moving: [] };
    const turned = turnDeskHolds(live, holds);
    const shown = holdDeskRows(live, turned);
    expect(shown.moving).toEqual([back]);
    expect(shown.back.map((row) => row.key)).toEqual(["env:other"]);
    expect([...turned.keys()]).toEqual([back.key]);
  });

  it("shows a one-thread project's answer in its place, and never hides one its row isn't about", () => {
    const project = { ...running!, key: "project:bakery/survey" };
    const held = new Map([[project.key, { section: "moving", index: 0, row: project } as const]]);
    const back = reply("survey");
    const done: DeskSections = { needs: [], back: [back], moving: [] };
    const shown = holdDeskRows(done, turnDeskHolds(done, held));
    expect([shown.back, shown.moving]).toEqual([[], [back]]);

    // The project goes on with another thread, so its row says nothing of the answer.
    const [next] = moving([thread("cover", { latestRun: run("running") })]);
    const goesOn: DeskSections = { ...done, moving: [{ ...next!, key: project.key }] };
    const both = holdDeskRows(goesOn, turnDeskHolds(goesOn, held));
    expect(both.back).toEqual([back]);
    expect(both.moving).toEqual(goesOn.moving);
  });

  it("leaves the row while its work still moves, or is only gone", () => {
    const back = [reply("survey")];
    expect(turnDeskHolds({ needs: [], back, moving: [running!] }, holds)).toBe(holds);
    expect(turnDeskHolds({ needs: [], back: [], moving: [] }, holds)).toBe(holds);
  });
});

describe("showsWholeApproval", () => {
  it.each([
    ["a command", { requestKind: "command", detail: "vp build" }, true],
    ["a command with no text", { requestKind: "command", reason: "It must build" }, false],
    ["a blank command", { requestKind: "command", detail: " \n " }, false],
    ["a command cut in the middle", { requestKind: "command", detail: "x".repeat(200_000) }, false],
    ["a file change with its reason", { requestKind: "file-change", reason: "Edit a.ts" }, true],
  ])("%s", (_name, approval, whole) => {
    expect(showsWholeApproval(approval)).toBe(whole);
  });
});

describe("deskMoving", () => {
  it("lists one line per effort, failed first, with its lanes inside", () => {
    const entries = moving([
      thread("survey"),
      lane("cover", { ...under("survey"), latestRun: run("running") }),
      lane("proof", { ...under("survey"), latestRun: run("running") }),
      thread("boat"),
      lane("winch", { ...under("boat"), latestRun: run("failed") }),
    ]);
    expect(entries.map((entry) => [entry.title, entry.state, entry.parts.length])).toEqual([
      ["boat", "failed", 1],
      ["survey", "working", 2],
    ]);
  });

  it("doesn't fold unrelated efforts into the desk's main thread that launched them", () => {
    const threads = [
      thread("main"),
      lane("survey", { latestRun: run("running") }),
      lane("boat", { latestRun: run("running") }),
    ];
    const launchers = new Map([
      ["env:survey", "env:main"],
      ["env:boat", "env:main"],
    ]);
    expect(moving(threads, { launchers })).toHaveLength(1);
    const apart = moving(threads, { launchers, deskThreads: ["env:main"] });
    expect(apart.map((entry) => entry.title).toSorted()).toEqual(["boat", "survey"]);
  });

  it("names a Board project's work by the project and writes to its thread", () => {
    const threads = [
      thread("beacon root"),
      lane("logo", { ...under("beacon root"), latestRun: run("running") }),
    ];
    const data = board({
      projects: [{ name: "Beacon", thread: "t3-thread://v2/env/beacon%20root" }],
    });
    const [entry] = moving(threads, { data });
    expect(entry).toMatchObject({ title: "Beacon", thread: { threadId: "beacon root" } });
  });

  it("leaves out finished lanes and settled threads", () => {
    expect(
      moving([
        lane("done", { latestRun: run("completed") }),
        thread("settled", { latestRun: run("failed"), settledAt: "2026-12-28T17:40:00Z" }),
      ]),
    ).toEqual([]);
  });

  it("counts each open pull request once", () => {
    const link = (number: number, checksState: string, state = "open") => ({
      url: `https://example.com/pull/${number}`,
      snapshot: { state, checksState },
    });
    const threads = [
      { pullRequests: [link(1, "failing"), link(2, "passing")] },
      { pullRequests: [link(1, "failing"), link(3, "passing", "merged")] },
    ] as unknown as Parameters<typeof deskPulls>[0];
    expect(deskPulls(threads)).toEqual({ open: 2, failing: 1, pending: 0, passing: 1 });
  });
});

describe("deskHub", () => {
  const project = (id: string, workspaceRoot: string) => ({
    id: ProjectId.make(id),
    environmentId: env,
    title: id,
    workspaceRoot,
  });
  const [desk, repo] = [project("desk", "/work/bakery"), project("site", "/work/site")];

  it("takes the Space's only desk project, else its only project, and never guesses between two", () => {
    const data = board({});
    expect(deskHub({ data, projects: [repo, desk], picked: null, known: null })).toEqual({
      hub: desk,
      choices: [desk, repo],
    });
    expect(deskHub({ data, projects: [repo], picked: null, known: null }).hub).toBe(repo);
    const twin = project("twin", "/other/bakery");
    expect(deskHub({ data, projects: [desk, twin], picked: null, known: null }).hub).toBeNull();
    expect(
      deskHub({ data: null, projects: [desk, repo], picked: null, known: null }).hub,
    ).toBeNull();
  });

  it("keeps the project picked here until the Space no longer has it", () => {
    const data = board({});
    const picked = boardProjectKey(env, "site");
    expect(deskHub({ data, projects: [desk, repo], picked, known: null }).hub).toBe(repo);
    expect(deskHub({ data, projects: [desk], picked, known: null }).hub).toBe(desk);
  });

  it("goes by the last read Board's project only while the Board can't be read", () => {
    const known = boardProjectKey(env, "site");
    const projects = [desk, repo];
    expect(deskHub({ data: null, projects, picked: null, known }).hub).toBe(repo);
    expect(deskHub({ data: board({}), projects, picked: null, known }).hub).toBe(desk);
  });
});

describe("matchDeskThreads", () => {
  const titled = (...titles: string[]) => titles.map((title, at) => ({ title, at }));
  const found = (text: string, ...titles: string[]) =>
    matchDeskThreads(text, titled(...titles)).map((entry) => entry.title);

  it("finds a thread by its words, whatever their form", () => {
    expect(found("how are the reader surveys going?", "Reader survey", "Boat repairs")).toEqual([
      "Reader survey",
    ]);
  });

  it("needs more than one common word, and more than a prefix many titles share", () => {
    expect(found("fix the menu", "Fix the oven", "Fix the door")).toEqual([]);
    expect(
      found(
        "bakery opening hours",
        "Bakery: ovens",
        "Bakery: flour",
        "Bakery: menu",
        "Bakery: rent",
      ),
    ).toEqual([]);
  });

  it("offers at most three, best first", () => {
    const list = found(
      "winch and anchor paint",
      "Anchor",
      "Winch anchor",
      "Winch",
      "Paint",
      "Sails",
    );
    expect(list).toHaveLength(3);
    expect(list[0]).toBe("Winch anchor");
  });
});

describe("answerEnd", () => {
  it("shows a short answer whole and a long one from a block's start", () => {
    expect(answerEnd("  Done.  ")).toEqual({ text: "Done.", cut: false });
    const long = `${"a".repeat(900)}\n\nSecond part.\n\nThird part.`;
    expect(answerEnd(long, 100)).toEqual({ text: "Second part.\n\nThird part.", cut: true });
  });

  it("never cuts into a fenced block", () => {
    const fence = "```sh\nfirst\n\nsecond\n```";
    expect(answerEnd(`Intro.\n\n${fence}`, 10)).toEqual({ text: fence, cut: true });
  });
});
