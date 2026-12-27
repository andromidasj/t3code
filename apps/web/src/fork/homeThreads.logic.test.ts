import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";

import { homeThreadGroups } from "./homeThreads.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";

const desk = EnvironmentId.make("desk");
const worker = EnvironmentId.make("worker");
const RULES = { now: "2026-01-01T10:30:00.000Z", localLastVisitedAt: {} };
const since = Date.parse("2026-01-01T10:00:00Z");

function thread(id: string, environmentId = desk) {
  return makeThreadFixture({ environmentId, id: ThreadId.make(id), title: id });
}

describe("Home thread activity", () => {
  it("keeps concurrent orchestrators separate across remote delegation, child tasks and local launches", () => {
    const first = thread("first");
    const second = thread("second");
    const remote = {
      ...thread("remote", worker),
      delegatedFrom: { environmentId: desk, threadId: first.id, title: first.title },
    };
    const child = {
      ...thread("child", worker),
      lineage: {
        parentThreadId: remote.id,
        rootThreadId: remote.id,
        relationshipToParent: "subagent" as const,
      },
      hasPendingApprovals: true,
    };
    const launched = { ...thread("launched"), hasPendingUserInput: true };
    const orphan = { ...thread("first", worker), hasPendingUserInput: true };
    const groups = homeThreadGroups(
      [child, second, orphan, remote, first, launched],
      [desk, worker],
      since,
      new Map([[sidebarThreadKey(launched), sidebarThreadKey(second)]]),
      RULES,
    );
    expect(groups).toHaveLength(3);
    expect(groups.find((group) => group.parent === first)?.rows.map((row) => row.thread)).toEqual([
      child,
    ]);
    expect(groups.find((group) => group.parent === second)?.rows.map((row) => row.thread)).toEqual([
      launched,
    ]);
    expect(groups.find((group) => group.parent === orphan)?.grouped).toBe(false);
  });

  it("uses recorded run bounds and excludes stale cached work even after an unrelated update", () => {
    const completed = {
      ...thread("done"),
      latestRun: {
        runId: RunId.make("done"),
        status: "completed" as const,
        requestedAt: null,
        startedAt: "2026-01-01T09:50:00Z",
        completedAt: "2026-01-01T10:10:00Z",
        assistantMessageId: null,
      },
    };
    const old = {
      ...thread("old"),
      updatedAt: "2026-01-01T10:15:00Z",
      latestRun: { ...completed.latestRun, completedAt: "2026-01-01T09:55:00Z" },
    };
    const question = { ...thread("question"), hasPendingUserInput: true };
    const offline = { ...thread("offline", worker), hasPendingApprovals: true };
    const groups = homeThreadGroups(
      [old, completed, offline, question],
      [desk],
      since,
      new Map(),
      RULES,
    );
    expect(groups.flatMap((group) => group.rows)).toMatchObject([
      { thread: question, state: "needs", start: null, end: null },
      { thread: completed, state: "finished", start: since - 600_000, end: since + 600_000 },
    ]);
  });

  it("says a blocked run needs the user until they open it", () => {
    const base = thread("blocked");
    const blocked = {
      ...base,
      source: { ...base.source, latestRunPermissionDenied: true },
      latestRun: {
        runId: RunId.make("blocked"),
        status: "completed" as const,
        requestedAt: null,
        startedAt: "2026-01-01T10:00:00Z",
        completedAt: "2026-01-01T10:10:00Z",
        assistantMessageId: null,
      },
    };
    const state = (localLastVisitedAt: Record<string, string>) =>
      homeThreadGroups([blocked], [desk], since, new Map(), { ...RULES, localLastVisitedAt })[0]!
        .rows[0]!.state;
    expect(state({})).toBe("needs");
    expect(state({ [sidebarThreadKey(blocked)]: RULES.now })).toBe("finished");
  });
});
