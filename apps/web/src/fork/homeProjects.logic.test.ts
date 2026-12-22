import {
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  ThreadId,
  type ThreadPullRequestLink,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";
import { boardProjectKey } from "./board.logic";
import { parseBoardPayload } from "./boardData";
import {
  boardProjectEntries,
  chunkProgress,
  formatElapsed,
  groupProjects,
  homeProjectLinks,
  homeProjects,
  pickProjectWidgets,
  projectHealth,
  projectMilestones,
  projectPill,
  projectSearchHit,
  projectWidgetLine,
  verifiedStage,
} from "./homeProjects.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";

const linkedAt = "2026-11-11T12:00:00.000Z";
const projectId = ProjectId.make("app");
const pr: ThreadPullRequestLink = {
  host: "github.com",
  repository: "example/client",
  number: 21,
  url: "https://github.com/example/client/pull/21",
  source: "manual",
  linkedAt,
  snapshot: {
    state: "open",
    title: "Sync settings",
    headBranch: "sync",
    baseBranch: "main",
    isDraft: true,
    updatedAt: linkedAt,
    syncedAt: linkedAt,
  },
  stack: null,
};

describe("work projects", () => {
  it("uses the latest PR snapshot across workers and keeps unconfirmed states out of active counts", () => {
    const merged = makeThreadFixture({
      id: ThreadId.make("parent"),
      pullRequests: [
        {
          ...pr,
          snapshot: { ...pr.snapshot!, syncedAt: "2026-11-12T12:00:00.000Z", state: "merged" },
        },
      ],
    });
    const worker = makeThreadFixture({
      id: ThreadId.make("worker"),
      pullRequests: [
        pr,
        { ...pr, url: pr.url + "1", number: 211 },
        { ...pr, url: pr.url + "2", number: 212, snapshot: null },
        { ...pr, url: pr.url + "3", number: 213, source: "stack-dismissed" },
      ],
      branchPullRequest: { ...pr, projectId, url: pr.url + "3", number: 213 },
    });
    const links = homeProjectLinks([merged, worker], []);
    expect(links.prs.map((link) => link.url)).toEqual([pr.url + "1"]);
    expect(links.unknownPrs.map((link) => link.url)).toEqual([pr.url + "2"]);
  });

  it("joins a Linear status by workspace and key without importing dependencies or similarly named hosts", () => {
    const url = "https://linear.app/team/issue/ENG-2";
    const issue = {
      projectId,
      tracker: IssueTrackerKind.make("linear"),
      host: "linear.app",
      scope: "ENG",
      key: "ENG-2",
      displayKey: "ENG-2",
      url,
      linkedAt,
      title: "Sync settings",
      source: "manual" as const,
    };
    const thread = makeThreadFixture({
      projectId,
      issues: [issue, { ...issue, url: url.replace("/team/", "/team2/") }],
    });
    const board = parseBoardPayload({
      desks: [
        {
          slug: "dev",
          name: "Dev",
          rows: [
            {
              id: "sync",
              cols: ["id", "Ticket", "Ticket status", "Blocked by"],
              cells: [
                "sync",
                "[ENG-2](" + url + "/sync)",
                "In QA",
                "https://linear.app/team/issue/ENG-1",
              ],
              url: "https://linear.app.example.org/team/issue/ENG-2",
            },
          ],
        },
      ],
    });
    const { tickets } = homeProjectLinks([thread], board!.desks);
    expect(tickets.map((link) => [link.url, link.boardStatus])).toEqual([
      [url, "In QA"],
      [issue.url.replace("/team/", "/team2/"), ""],
    ]);
  });

  it("keeps project plans separate by environment and requires evidence for all five stages", () => {
    const local = makeThreadFixture({ projectId, pullRequests: [pr] });
    const other = makeThreadFixture({ projectId, environmentId: EnvironmentId.make("second") });
    const key = boardProjectKey(local.environmentId, projectId);
    const links = homeProjectLinks([other, local], []);
    const projects = homeProjects(links, new Map(), {
      [key]: {
        priority: "1",
        due: "2026-12-16",
        next: "",
        verified: ["scope", "build", "qa", "analytics"],
      },
    });
    expect(projects.map((p) => [p.stage, p.plan?.due])).toEqual([
      ["rollout", "2026-12-16"],
      [null, undefined],
    ]);
    expect(verifiedStage(["scope", "build", "qa", "rollout"])).toBe("analytics");
    expect(verifiedStage(["scope", "build", "qa", "rollout", "analytics"])).toBe("complete");
  });
});

describe("pinned project threads", () => {
  it("groups work under the threads pinned beside the Board's main thread", () => {
    const at = "2026-12-14T14:00:00.000Z";
    const main = makeThreadFixture({ id: ThreadId.make("main"), projectId, pinnedAt: at });
    const adoption = makeThreadFixture({
      id: ThreadId.make("adoption"),
      projectId,
      title: "Web Adoption",
      pinnedAt: at,
    });
    const lane = makeThreadFixture({ id: ThreadId.make("lane"), projectId, pullRequests: [pr] });
    const oldDesk = makeThreadFixture({
      id: ThreadId.make("old"),
      projectId: ProjectId.make("old-desk"),
      pullRequests: [{ ...pr, url: pr.url + "9", number: 219 }],
    });
    const board = parseBoardPayload({
      desks: [
        {
          slug: "work",
          name: "Work",
          thread: `t3-thread://v2/${main.environmentId}/${main.id}`,
          rows: [
            {
              id: "ticket",
              cols: ["id", "What for"],
              cells: ["ticket", "[ENG-3](https://linear.app/team/issue/ENG-3)"],
              labels: ["web-adoption"],
            },
          ],
        },
      ],
    });
    const links = homeProjectLinks(
      [main, adoption, lane, oldDesk],
      board!.desks,
      new Map([[sidebarThreadKey(lane), sidebarThreadKey(adoption)]]),
    );
    expect(links.projects.map((p) => [p.name, p.prs.length, p.tickets.length])).toEqual([
      ["Web Adoption", 1, 1],
    ]);
    expect(links.prs.map((link) => link.url).toSorted()).toEqual([pr.url, pr.url + "9"]);
  });
  it("takes a project's plan from the Board over one typed on this device", () => {
    const at = "2026-12-14T14:00:00.000Z";
    const main = makeThreadFixture({ id: ThreadId.make("main"), projectId, pinnedAt: at });
    const reel = makeThreadFixture({
      id: ThreadId.make("reel"),
      projectId,
      title: "Launch Reel",
      pinnedAt: at,
    });
    const board = parseBoardPayload({
      desks: [
        {
          slug: "work",
          name: "Work",
          thread: `t3-thread://v2/${main.environmentId}/${main.id}`,
          projects: [
            {
              thread: `t3-thread://v2/${reel.environmentId}/${reel.id}`,
              priority: "1",
              due: "2026-12-14",
              next: "Export the film",
              verified: ["build", "scope", "unknown"],
            },
          ],
        },
      ],
    });
    const links = homeProjectLinks([main, reel], board!.desks);
    const [project] = homeProjects(links, new Map(), {
      [sidebarThreadKey(reel)]: { priority: "3", due: "", next: "typed", verified: null },
    });
    expect(project).toMatchObject({
      name: "Launch Reel",
      kept: true,
      stage: "qa",
      plan: {
        priority: "1",
        due: "2026-12-14",
        next: "Export the film",
        verified: ["scope", "build"],
      },
    });
  });
});

describe("project chunks", () => {
  const at = "2026-12-14T14:00:00.000Z";
  const main = makeThreadFixture({ id: ThreadId.make("main"), projectId, pinnedAt: at });
  const reel = makeThreadFixture({
    id: ThreadId.make("reel"),
    projectId,
    title: "Launch Reel",
    pinnedAt: at,
  });
  const site = makeThreadFixture({
    id: ThreadId.make("site"),
    projectId,
    title: "Site",
    pinnedAt: at,
  });
  const plan = (thread: typeof reel, extra: object) => ({
    thread: `t3-thread://v2/${thread.environmentId}/${thread.id}`,
    priority: "1",
    due: "2026-12-14",
    next: "Export the film",
    verified: ["scope"],
    ...extra,
  });
  const rows = (projects: object[]) => {
    const board = parseBoardPayload({
      desks: [
        {
          slug: "work",
          name: "Work",
          thread: `t3-thread://v2/${main.environmentId}/${main.id}`,
          projects,
        },
      ],
    });
    return homeProjects(homeProjectLinks([main, reel, site], board!.desks), new Map(), {});
  };

  it("passes a project's chunks and wait through and leaves projects without them on the stage bar", () => {
    const [withChunks, without] = rows([
      plan(reel, {
        chunks: [
          { title: "Animation", state: "waiting", note: "Review" },
          { title: "", state: "done" },
          { title: "Deploy", state: "shipped" },
          { title: "Phone test", state: "todo" },
        ],
        waiting: { on: "Anik", since: "2026-12-14T11:53:00-06:00" },
      }),
      plan(site, { priority: "2", chunks: [], waiting: { on: "Anik", since: "soon" } }),
    ]);
    expect(withChunks).toMatchObject({
      name: "Launch Reel",
      chunks: [
        { title: "Animation", state: "waiting", note: "Review" },
        { title: "Phone test", state: "todo", note: "" },
      ],
      waiting: { on: "Anik", since: "2026-12-14T11:53:00-06:00" },
    });
    expect(without).toMatchObject({ name: "Site", chunks: null, waiting: null, stage: "build" });
  });

  it("reads today's Board data, which has no chunks yet", () => {
    const [project] = rows([plan(reel, {})]);
    expect(project).toMatchObject({ kept: true, chunks: null, waiting: null, stage: "build" });
  });

  it("warms a wait on a project due today after an hour and names the chunk to switch to", () => {
    const chunks = [
      { title: "Animation", state: "waiting", note: "Review" },
      { title: "Mobile", state: "active", note: "Draft #2102" },
      { title: "Deploy", state: "todo", note: "" },
      { title: "Copy", state: "done", note: "" },
    ] as const;
    const waiting = { on: "Anik", since: "2026-12-14T17:00:00.000Z" };
    const minutes = (n: number) => Date.parse(waiting.since) + n * 60_000;
    const at = (n: number, due = "2026-12-14") => chunkProgress(chunks, waiting, due, minutes(n));
    expect(at(45)).toMatchObject({
      done: 1,
      current: [{ title: "Animation" }, { title: "Mobile" }],
      waiting: { on: "Anik", elapsed: "45m", level: "calm", switchTo: "Mobile" },
    });
    expect(at(60).waiting?.level).toBe("amber");
    expect(at(125).waiting).toMatchObject({ level: "red", elapsed: "2h 5m" });
    expect(at(125, "2026-12-13").waiting?.level).toBe("red");
    expect(at(125, "2026-12-17").waiting?.level).toBe("calm");
    expect(at(125, "").waiting?.level).toBe("calm");
    expect(chunkProgress(null, null, "2026-12-14", minutes(0))).toMatchObject({
      chunks: null,
      done: 0,
      current: [],
      waiting: null,
    });
  });

  it("formats a wait compactly", () => {
    expect([0, 59, 60, 61, 24 * 60, 27 * 60 + 5].map((m) => formatElapsed(m * 60_000))).toEqual([
      "0m",
      "59m",
      "1h",
      "1h 1m",
      "1d",
      "1d 3h",
    ]);
  });
});

describe("project health", () => {
  const chunks = [
    { title: "Outline", state: "done", note: "" },
    { title: "Draft", state: "active", note: "" },
  ] as const;
  const plan = (extra: object = {}) => ({
    due: "",
    chunks,
    verified: null,
    waiting: null,
    updatedAt: null,
    ...extra,
  });
  const CENTRAL = "America/Chicago";
  // Monday 2026-12-21, 1:00 PM in Chicago.
  const now = Date.parse("2026-12-21T19:00:00.000Z");
  const health = (extra: object, at = now, zone = CENTRAL) =>
    projectHealth(plan(extra), at, zone).health;

  it("reads overdue, due soon, waiting, stale and on track from the entry's facts", () => {
    expect(health({ due: "2026-12-20" })).toBe("overdue");
    expect(health({ due: "2026-12-24" })).toBe("dueSoon");
    expect(health({ due: "2026-12-25" })).toBe("onTrack");
    // Every chunk done: nothing left to be due.
    expect(
      health({ due: "2026-12-22", chunks: [{ title: "Outline", state: "done", note: "" }] }),
    ).toBe("onTrack");
    // Without chunks, the checkpoints say whether work is open.
    expect(health({ due: "2026-12-22", chunks: null, verified: ["scope"] })).toBe("dueSoon");
    expect(
      health({
        due: "2026-12-22",
        chunks: null,
        verified: ["scope", "build", "qa", "rollout", "analytics"],
      }),
    ).toBe("onTrack");
    expect(health({ waiting: { on: "Legal", since: "2026-12-21T18:00:00.000Z" } })).toBe("waiting");
    expect(health({ updatedAt: "2026-12-13T12:00:00-06:00" })).toBe("stale");
    expect(health({ updatedAt: "2026-12-15T12:00:00-06:00" })).toBe("onTrack");
    // No stamp, never stale.
    expect(health({})).toBe("onTrack");
  });

  it("ranks overdue over due soon over waiting over stale", () => {
    const waiting = { on: "Legal", since: "2026-12-01T12:00:00.000Z" };
    const old = "2026-11-01T12:00:00-06:00";
    expect(health({ due: "2026-12-20", waiting, updatedAt: old })).toBe("overdue");
    expect(health({ due: "2026-12-22", waiting, updatedAt: old })).toBe("dueSoon");
    expect(health({ waiting, updatedAt: old })).toBe("waiting");
  });

  it("turns a wait amber after a day, or after an hour on the due date", () => {
    const since = (hours: number) => ({
      on: "Legal",
      since: new Date(now - hours * 3_600_000).toISOString(),
    });
    const amber = (extra: object) => projectHealth(plan(extra), now, CENTRAL).amber;
    expect(amber({ waiting: since(23) })).toBe(false);
    expect(amber({ waiting: since(24) })).toBe(true);
    // Due today counts as due soon, which outranks the wait; past the due date it is overdue.
    expect(projectHealth(plan({ due: "2026-12-21", waiting: since(1) }), now, CENTRAL)).toEqual({
      health: "dueSoon",
      amber: false,
    });
    const done = [{ title: "Outline", state: "done", note: "" }];
    expect(amber({ due: "2026-12-21", chunks: done, waiting: since(0.5) })).toBe(false);
    expect(amber({ due: "2026-12-21", chunks: done, waiting: since(1) })).toBe(true);
    expect(amber({ due: "2026-12-29", chunks: done, waiting: since(1) })).toBe(false);
  });

  it("says in its pill what to flag first, and On track only for a project under way", () => {
    const waiting = { on: "Legal", since: "2026-12-15T18:00:00.000Z" };
    const updatedAt = "2026-12-01T12:00:00-06:00";
    const pill = (extra: object) => projectPill(plan(extra), now, CENTRAL)?.health ?? null;
    expect(pill({ due: "2026-12-20", waiting, updatedAt })).toBe("overdue");
    expect(pill({ due: "2026-12-22", waiting, updatedAt })).toBe("dueSoon");
    expect(pill({ waiting, updatedAt })).toBe("waiting");
    expect(pill({ updatedAt })).toBe("stale");
    expect(pill({})).toBe("onTrack");
    // Nothing active yet: nothing to flag.
    const todo = [{ title: "Outline", state: "todo", note: "" }];
    expect(pill({ chunks: todo })).toBeNull();
    expect(pill({ chunks: null, verified: ["scope"] })).toBeNull();
    expect(pill({ chunks: todo, updatedAt })).toBe("stale");
  });

  it("turns over at midnight on the Mac's calendar, not Central's", () => {
    // 11:59 PM and 12:00 AM in Chicago, while Tokyo is already into the next day.
    const before = Date.parse("2026-12-22T05:59:00.000Z");
    const after = Date.parse("2026-12-22T06:00:00.000Z");
    expect(health({ due: "2026-12-21" }, before)).toBe("dueSoon");
    expect(health({ due: "2026-12-21" }, after)).toBe("overdue");
    expect(health({ due: "2026-12-21" }, before, "Asia/Tokyo")).toBe("overdue");
    expect(health({ due: "2026-12-25" }, before)).toBe("onTrack");
    expect(health({ due: "2026-12-25" }, before, "Asia/Tokyo")).toBe("dueSoon");
  });
});

describe("Projects entries", () => {
  const environmentId = EnvironmentId.make("env");
  const projectThread = makeThreadFixture({
    id: ThreadId.make("launch"),
    environmentId,
    projectId,
    title: "Launch thread",
  });
  const lane = makeThreadFixture({
    id: ThreadId.make("lane"),
    environmentId,
    projectId,
    lineage: {
      rootThreadId: projectThread.id,
      parentThreadId: projectThread.id,
      relationshipToParent: "subagent",
    },
    pullRequests: [
      pr,
      { ...pr, number: 22, url: pr.url + "2", snapshot: { ...pr.snapshot!, state: "merged" } },
    ],
  });
  const stranger = makeThreadFixture({ id: ThreadId.make("stranger"), environmentId, projectId });
  const desks = (projects: object[]) =>
    parseBoardPayload({ desks: [{ slug: "studio", name: "Studio", projects }] })!.desks;

  it("orders by priority, then due date, then name, and reaches a project thread's lineage", () => {
    const entries = boardProjectEntries(
      desks([
        { name: "Zine", priority: "2", due: "" },
        { name: "Atlas", priority: "2", due: "" },
        { name: "", thread: `t3-thread://v2/${environmentId}/${projectThread.id}`, priority: "1" },
        { name: "Soon", priority: "2", due: "2027-01-05" },
        { name: "Unranked", priority: "" },
      ]),
      [projectThread, lane, stranger],
    );
    expect(entries.map((entry) => entry.name)).toEqual([
      "Launch thread",
      "Soon",
      "Atlas",
      "Zine",
      "Unranked",
    ]);
    const [launch] = entries;
    expect([...launch!.lineage].toSorted()).toEqual(
      [sidebarThreadKey(projectThread), sidebarThreadKey(lane)].toSorted(),
    );
    // Its lane's open pull request; the merged one is done.
    expect(launch!.prs.map((entry) => entry.label)).toEqual(["example/client#21"]);
    expect(launch!.prs[0]).toMatchObject({ environmentId, projectId, number: 21 });
  });

  it("goes by the newest copy of a pull request across the lineage, whichever thread holds it (closing xc#8)", () => {
    const merged = {
      ...projectThread,
      pullRequests: [
        {
          ...pr,
          snapshot: {
            ...pr.snapshot!,
            state: "merged" as const,
            syncedAt: "2026-11-12T12:00:00.000Z",
          },
        },
      ],
    };
    const project = desks([{ name: "A", thread: `t3-thread://v2/${environmentId}/launch` }]);
    // The lane still holds yesterday's open copy.
    for (const threads of [
      [merged, lane],
      [lane, merged],
    ]) {
      expect(boardProjectEntries(project, threads)[0]!.prs).toEqual([]);
    }
  });

  it("reads a project link's thread id as written when this client holds it, else decoded (r1 #11)", () => {
    const launched = makeThreadFixture({ id: ThreadId.make("mcp:launch:abc"), environmentId });
    const literal = makeThreadFixture({ id: ThreadId.make("odd%3Aid"), environmentId });
    const [encoded, written] = boardProjectEntries(
      desks([
        { name: "A", thread: `t3-thread://v2/${environmentId}/${encodeURIComponent(launched.id)}` },
        { name: "B", thread: `t3-thread://v2/${environmentId}/${literal.id}` },
      ]),
      [launched, literal],
    );
    expect(encoded).toMatchObject({ thread: { environmentId, threadId: launched.id } });
    expect([...encoded!.lineage]).toEqual([sidebarThreadKey(launched)]);
    expect(written).toMatchObject({ thread: { environmentId, threadId: literal.id } });
    expect([...written!.lineage]).toEqual([sidebarThreadKey(literal)]);
  });

  it("gives a project without a thread no lineage, so nothing matches it", () => {
    const [entry] = boardProjectEntries(desks([{ name: "Solo", thread: "" }]), [
      projectThread,
      lane,
    ]);
    expect(entry).toMatchObject({ name: "Solo", thread: null, prs: [] });
    expect(entry!.lineage.size).toBe(0);
  });
});

describe("Projects list", () => {
  const entry = (name: string, extra: object = {}) => ({
    project: {
      name,
      plan: parseBoardPayload({
        desks: [{ slug: "studio", name: "Studio", projects: [{ name, ...extra }] }],
      })!.desks[0]!.projects![0]!,
    },
  });
  const active = [{ title: "Draft", state: "active", note: "" }];

  it("puts projects in progress first, then the ones waiting on others, then the rest, in the order given", () => {
    const waiting = { on: "Legal", since: "2026-12-15T18:00:00.000Z" };
    const groups = groupProjects([
      entry("Rest 1"),
      entry("Waiting, with work under way", { chunks: active, waiting }),
      entry("Under way 1", { chunks: active }),
      entry("Rest 2", { chunks: [{ title: "Held", state: "waiting", note: "" }] }),
      entry("Under way 2", { chunks: active }),
    ]);
    expect(groups.map(({ id, entries }) => [id, entries.map((e) => e.project.name)])).toEqual([
      ["inProgress", ["Under way 1", "Under way 2"]],
      ["waiting", ["Waiting, with work under way"]],
      ["upNext", ["Rest 1", "Rest 2"]],
    ]);
  });

  it("counts a project's chunks, else its checkpoints, else nothing", () => {
    const states = (extra: object) =>
      projectMilestones(entry("Atlas", extra).project.plan).map((step) => step.state);
    expect(states({ chunks: active, verified: ["scope"] })).toEqual(["active"]);
    expect(states({ verified: ["scope", "qa"] })).toEqual(["done", "todo", "done", "todo", "todo"]);
    expect(states({})).toEqual([]);
  });

  it("names what a search found when the project's name doesn't say it", () => {
    const { project } = entry("Atlas launch", {
      next: "Book the venue",
      chunks: [{ title: "Contract", state: "done", note: "" }],
    });
    expect(projectSearchHit(project, "")).toBeNull();
    expect(projectSearchHit(project, "ATLAS")).toBeNull();
    expect(projectSearchHit(project, "venue")).toEqual({ kind: "next" });
    expect(projectSearchHit(project, " contract ")).toEqual({
      kind: "milestone",
      title: "Contract",
    });
  });
});

describe("project widgets", () => {
  const entry = (name: string, pinned: boolean) => ({
    name,
    project: { plan: { pinned } },
  });

  it("shows the pinned projects, else the first four by priority", () => {
    const listed = ["A", "B", "C", "D", "E"].map((name) => entry(name, false));
    expect(pickProjectWidgets(listed).map((widget) => widget.name)).toEqual(["A", "B", "C", "D"]);
    const pinned = [entry("A", false), entry("B", true), entry("C", false), entry("D", true)];
    expect(pickProjectWidgets(pinned).map((widget) => widget.name)).toEqual(["B", "D"]);
  });

  it("reads its line from the active chunk's note, else the wait, else what's next", () => {
    const now = Date.parse("2026-12-21T19:00:00.000Z");
    const waiting = { on: "Legal", since: "2026-12-19T15:00:00.000Z" };
    const chunks = [
      { title: "Draft", state: "active", note: "Second pass" },
      { title: "Review", state: "waiting", note: "With legal" },
    ] as const;
    expect(projectWidgetLine({ chunks, waiting, next: "Ship" }, now)).toEqual({
      kind: "note",
      text: "Second pass",
    });
    const quiet = [{ title: "Draft", state: "active", note: "" }] as const;
    expect(projectWidgetLine({ chunks: quiet, waiting, next: "Ship" }, now)).toEqual({
      kind: "waiting",
      on: "Legal",
      elapsed: "2d",
    });
    expect(projectWidgetLine({ chunks: null, waiting: null, next: "Ship" }, now)).toEqual({
      kind: "next",
      text: "Ship",
    });
    expect(projectWidgetLine({ chunks: null, waiting: null, next: "" }, now)).toBeNull();
  });
});
