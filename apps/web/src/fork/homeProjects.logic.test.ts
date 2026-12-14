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
  chunkProgress,
  formatElapsed,
  homeProjectLinks,
  homeProjects,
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
