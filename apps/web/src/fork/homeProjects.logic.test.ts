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
import { homeProjectLinks, homeProjects, verifiedStage } from "./homeProjects.logic";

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
