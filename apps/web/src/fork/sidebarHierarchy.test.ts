import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  isBackgroundBotThread,
  isInboxLane,
  isThreadRunning,
  sidebarThreadKey,
  type SidebarHierarchyThread,
} from "./sidebarHierarchy";

type Thread = SidebarHierarchyThread;
type RunStatus = NonNullable<Thread["latestRun"]>["status"];

function thread(
  id: string,
  overrides: Partial<Omit<Thread, "latestRun" | "source">> & {
    readonly createdBy?: "user" | "agent" | "system";
    readonly run?: RunStatus;
    /** A lane delegated from another thread, the usual background bot thread. */
    readonly lane?: boolean;
  } = {},
): Thread {
  const { createdBy = "agent", run, lane = false, ...rest } = overrides;
  return {
    environmentId: EnvironmentId.make("env"),
    id: ThreadId.make(id),
    projectId: ProjectId.make("desk"),
    title: id,
    delegatedFrom: lane
      ? { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("parent"), title: "p" }
      : null,
    lineage: { rootThreadId: ThreadId.make(id), parentThreadId: null, relationshipToParent: null },
    workflowRun: null,
    worktreePath: null,
    latestUserAuthoredMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingSubagentRequest: null,
    latestRun:
      run === undefined
        ? null
        : {
            runId: RunId.make(`${id}-run`),
            status: run,
            requestedAt: null,
            startedAt: null,
            completedAt: null,
            assistantMessageId: null,
          },
    source: { createdBy },
    ...rest,
  };
}

describe("isBackgroundBotThread", () => {
  it("is a bot's lane the user never wrote in, whatever it waits for", () => {
    const parent = ThreadId.make("parent");
    const lineage = { rootThreadId: parent, parentThreadId: parent, relationshipToParent: null };
    for (const lane of [
      thread("delegated", { lane: true }),
      thread("system", { createdBy: "system", lane: true }),
      thread("subagent", { lineage }),
      thread("workflow", { workflowRun: {} as NonNullable<Thread["workflowRun"]> }),
      thread("worktree", { worktreePath: "/worktrees/lane" }),
      thread("jobs", { title: "Desk · scheduled jobs" }),
      thread("mid-pointer", { lane: true, title: "Status 👉 later" }),
      thread("failed", { lane: true, run: "failed" }),
      thread("waiting", { lane: true, hasPendingUserInput: true }),
    ]) {
      expect(isBackgroundBotThread(lane), lane.id).toBe(true);
    }
  });

  it("is not one the user started or wrote in, a pointer at them, or a bot's own report", () => {
    for (const own of [
      thread("mine", { lane: true, createdBy: "user" }),
      thread("answered", { lane: true, latestUserAuthoredMessageAt: "2026-11-25T00:00:00Z" }),
      thread("pointer", { lane: true, title: "  👉 Review" }),
      thread("digest", { title: "Desk · digest · Nov 26" }),
      thread("system", { createdBy: "system" }),
    ]) {
      expect(isBackgroundBotThread(own), own.id).toBe(false);
    }
  });
});

describe("isInboxLane", () => {
  const at = "2026-12-22T20:00:00.000Z";
  const group = { id: "g", title: "Lanes" } as unknown as Thread["group"];

  it.each([
    ["the user started", thread("a", { createdBy: "user" }), false],
    ["the user wrote in", thread("b", { latestUserAuthoredMessageAt: at }), false],
    ["the user pinned", thread("c", { pinnedAt: at }), false],
    ["a bot pointed at the user", thread("d", { title: "👉 Pick a logo" }), false],
    ["a bot launched", thread("e", { lane: true, run: "running" }), true],
    ["a bot opened with no launcher and no worktree", thread("f"), true],
    ["the system started", thread("g", { createdBy: "system" }), true],
    ["a bot grouped", thread("h", { group }), true],
    ["a bot left failed", thread("i", { run: "failed" }), true],
  ])("reads a thread %s", (_name, entry, lane) => {
    expect(isInboxLane(entry)).toBe(lane);
  });

  it("lists one only the user will read", () => {
    const report = thread("report");
    expect(isInboxLane(report, new Set([sidebarThreadKey(report)]))).toBe(false);
  });
});

describe("isThreadRunning", () => {
  const awaited = [{ taskId: "bash-1", kind: "command", awaited: true }] as const;

  it("counts every open run status, a turn that ended included", () => {
    for (const run of ["preparing", "queued", "starting", "running", "waiting"] as const) {
      expect(isThreadRunning(thread(run, { run }))).toBe(true);
    }
    const ended = thread("ended", { run: "waiting" });
    expect(isThreadRunning({ ...ended, latestRun: { ...ended.latestRun!, turnEnded: true } })).toBe(
      true,
    );
  });

  it("counts a finished turn its awaited background work holds, unless the run failed", () => {
    expect(
      isThreadRunning(thread("held", { run: "completed", pendingBackgroundTasks: awaited })),
    ).toBe(true);
    expect(
      isThreadRunning(
        thread("subagent", {
          run: "completed",
          pendingBackgroundTasks: [{ taskId: "agent-1", kind: "subagent" }],
        }),
      ),
    ).toBe(true);
    expect(
      isThreadRunning(thread("failed", { run: "failed", pendingBackgroundTasks: awaited })),
    ).toBe(false);
  });

  it("leaves out finished runs and work nothing waits on", () => {
    expect(isThreadRunning(thread("done", { run: "completed" }))).toBe(false);
    expect(isThreadRunning(thread("never-ran"))).toBe(false);
    expect(
      isThreadRunning(
        thread("dev-server", {
          run: "completed",
          pendingBackgroundTasks: [{ taskId: "dev-server", kind: "command" }],
        }),
      ),
    ).toBe(false);
  });
});
