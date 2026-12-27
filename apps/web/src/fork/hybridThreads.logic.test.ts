import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  presentThreadShell,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";

import { isBlockedUnseen } from "./blockedThread.logic";
import {
  activeChildStatus,
  adjacentRowKey,
  applyHybridThreads,
  findNestedParent,
  resolveListedRouteKey,
  selectUnlistedChildren,
  type HybridThreadsOptions,
} from "./hybridThreads.logic";
import {
  disabledSidebarHierarchy,
  sidebarThreadKey,
  type SidebarHierarchyThread,
  type SidebarPartitionLists,
} from "./sidebarHierarchy";
import { resolveLauncherEdges, type LauncherSenders } from "./launchedLanes";

type Thread = SidebarHierarchyThread;
type RunStatus = NonNullable<Thread["latestRun"]>["status"];

const env = EnvironmentId.make("env");
const remote = EnvironmentId.make("remote");

function thread(
  id: string,
  overrides: Partial<Omit<Thread, "latestRun" | "source">> & {
    readonly createdBy?: "user" | "agent";
    readonly run?: RunStatus;
    /** Delegated from this thread, the usual background lane. */
    readonly from?: string;
    /** A forked child of this thread in its own environment. */
    readonly parent?: string;
  } = {},
): Thread {
  const { createdBy = "agent", run, from, parent, ...rest } = overrides;
  return {
    environmentId: env,
    id: ThreadId.make(id),
    projectId: ProjectId.make("desk"),
    title: id,
    delegatedFrom:
      from === undefined ? null : { environmentId: env, threadId: ThreadId.make(from), title: "" },
    lineage: {
      rootThreadId: ThreadId.make(parent ?? id),
      parentThreadId: parent === undefined ? null : ThreadId.make(parent),
      relationshipToParent: parent === undefined ? null : "fork",
    },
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

const ids = (threads: ReadonlyArray<Thread>) => threads.map((entry) => entry.id as string);
const key = sidebarThreadKey;

function partition(lists: Partial<SidebarPartitionLists<Thread>>): SidebarPartitionLists<Thread> {
  return {
    pinnedThreads: [],
    activeThreads: [],
    workingThreads: [],
    snoozedThreads: [],
    settledThreads: [],
    ...lists,
  };
}

function hybrid(
  lists: Partial<SidebarPartitionLists<Thread>>,
  options: Partial<HybridThreadsOptions<Thread>> & { readonly all?: readonly Thread[] } = {},
) {
  const base = partition(lists);
  return applyHybridThreads(base, {
    enabled: options.enabled ?? true,
    lineageThreads: options.all ?? [
      ...base.pinnedThreads,
      ...base.activeThreads,
      ...base.workingThreads,
      ...base.snoozedThreads,
      ...base.settledThreads,
    ],
    unlistedChildren: options.unlistedChildren ?? [],
    tileParentKeys: options.tileParentKeys ?? new Set(),
    shownAboveKeys: options.shownAboveKeys ?? new Set(),
    ...(options.placementOverrides ? { placementOverrides: options.placementOverrides } : {}),
    ...(options.launcherEdges ? { launcherEdges: options.launcherEdges } : {}),
    ...(options.inboxMode ? { inboxMode: true } : {}),
  });
}

describe("activeChildStatus", () => {
  it("ranks approvals, then questions and plans, then failures, then running", () => {
    expect(activeChildStatus(thread("a", { hasPendingApprovals: true, run: "running" }))).toBe(
      "approval",
    );
    expect(activeChildStatus(thread("s", { pendingSubagentRequest: "approval" }))).toBe("approval");
    expect(activeChildStatus(thread("i", { hasPendingUserInput: true }))).toBe("input");
    expect(activeChildStatus(thread("p", { hasActionableProposedPlan: true }))).toBe("input");
    expect(activeChildStatus(thread("q", { pendingSubagentRequest: "user_input" }))).toBe("input");
    expect(activeChildStatus(thread("f", { run: "failed" }))).toBe("failed");
    expect(activeChildStatus(thread("r", { run: "running" }))).toBe("working");
    expect(activeChildStatus(thread("w", { run: "waiting" }))).toBe("working");
  });

  it("reads a blocked run as input, after an approval", () => {
    const lane = thread("lane", { run: "completed" });
    expect(activeChildStatus(lane, true)).toBe("input");
    expect(activeChildStatus({ ...lane, hasPendingApprovals: true }, true)).toBe("approval");
  });

  it("is null once a child finished", () => {
    expect(activeChildStatus(thread("done", { run: "completed" }))).toBeNull();
    expect(activeChildStatus(thread("idle"))).toBeNull();
  });
});

describe("a lane whose run ended blocked", () => {
  it("keeps its settled parent's dimmed row until the user opens it", () => {
    const settled = makeThreadFixture({
      environmentId: env,
      id: ThreadId.make("parent"),
      settledOverride: "settled",
    });
    const base = makeThreadFixture({ environmentId: env, id: ThreadId.make("lane") });
    const lane = {
      ...base,
      source: { ...base.source, createdBy: "agent" as const, latestRunPermissionDenied: true },
      delegatedFrom: { environmentId: env, threadId: settled.id, title: "" },
      latestRun: {
        runId: RunId.make("run"),
        status: "completed" as const,
        requestedAt: null,
        startedAt: null,
        completedAt: "2026-11-28T11:00:00.000Z",
        assistantMessageId: null,
      },
    };
    const nest = (lastVisitedAt: string) => {
      const child: EnvironmentThreadShell = { ...lane, lastVisitedAt };
      const lists: SidebarPartitionLists<EnvironmentThreadShell> = {
        pinnedThreads: [],
        activeThreads: [child],
        workingThreads: [],
        snoozedThreads: [],
        settledThreads: [settled],
      };
      const { forkHierarchy } = applyHybridThreads(lists, {
        enabled: true,
        lineageThreads: [settled, child],
        unlistedChildren: [],
        tileParentKeys: new Set(),
        shownAboveKeys: new Set(),
        isBlocked: (entry) =>
          isBlockedUnseen(entry, { now: "2026-11-28T12:00:00.000Z", localLastVisitedAt: {} }),
      });
      const nested = forkHierarchy.nestedByParentKey.get(key(settled))!;
      return {
        dimmedRows: forkHierarchy.hiddenParents.length,
        status: nested.status,
        finished: nested.finished.length,
      };
    };
    expect(nest("2026-11-28T10:00:00.000Z")).toEqual({
      dimmedRows: 1,
      status: "input",
      finished: 0,
    });
    expect(nest("2026-11-28T11:30:00.000Z")).toEqual({ dimmedRows: 0, status: null, finished: 1 });
  });
});

describe("applyHybridThreads", () => {
  const parent = thread("parent", { createdBy: "user" });
  const running = thread("running", { from: "parent", run: "running" });
  const asks = thread("asks", { from: "parent", hasPendingUserInput: true });
  const approves = thread("approves", { from: "parent", hasPendingApprovals: true });
  const failed = thread("failed", { from: "parent", run: "failed" });
  const done = thread("done", { from: "parent", run: "completed" });
  const forked = thread("forked", { parent: "parent", run: "running" });
  const jobs = thread("jobs", { title: "Desk · scheduled jobs" });

  it("keeps grouped lanes in their own rows even with an old nesting override", () => {
    const group = { id: "manual", name: "Manual" };
    const grouped = { ...running, group };
    const delegated = { ...asks, group };
    const result = hybrid(
      { activeThreads: [parent, grouped] },
      {
        unlistedChildren: [delegated],
        placementOverrides: { [sidebarThreadKey(grouped)]: "background" },
      },
    );
    expect(ids(result.activeThreads)).toEqual(["parent", "running", "asks"]);
    expect(result.forkHierarchy.hiddenThreads).toHaveLength(0);
  });
  const worktree = thread("worktree", { worktreePath: "/worktrees/lane" });
  const nestedOf = (result: ReturnType<typeof hybrid>, entry: Thread) =>
    result.forkHierarchy.nestedByParentKey.get(key(entry))!;

  it("nests running, waiting and failed children under a listed parent, most urgent first", () => {
    const result = hybrid({
      activeThreads: [parent, done, failed, asks, approves],
      workingThreads: [running, forked],
    });
    const nested = nestedOf(result, parent);
    expect(nested.placement).toBe("row");
    expect(nested.status).toBe("approval");
    expect(ids(nested.threads)).toEqual(["approves", "asks", "failed", "running", "forked"]);
    // Nested children are no list rows; search still finds them.
    expect(ids(result.activeThreads)).toEqual(["parent"]);
    expect(ids(result.workingThreads)).toEqual([]);
    expect(ids(result.forkHierarchy.hiddenThreads)).toEqual([
      "running",
      "forked",
      "done",
      "failed",
      "asks",
      "approves",
    ]);
    expect(findNestedParent(result.forkHierarchy, key(asks))?.parentKey).toBe(key(parent));
  });

  it("names the parent itself, even on an environment whose id has a colon", () => {
    const studio = EnvironmentId.make("mac:studio");
    const studioParent = thread("parent", { environmentId: studio, createdBy: "user" });
    const lane = thread("lane:1", {
      environmentId: remote,
      delegatedFrom: { environmentId: studio, threadId: studioParent.id, title: "" },
      run: "running",
    });
    const result = hybrid({ activeThreads: [studioParent, lane] });
    const nested = findNestedParent(result.forkHierarchy, key(lane));
    expect(nested?.parentKey).toBe(key(studioParent));
    // Split at its first colon, the key would name thread `studio:parent` of environment `mac`.
    expect(nested?.parentRef).toEqual({ environmentId: studio, threadId: studioParent.id });
  });

  it("lists the parent for an open nested lane, so a collapsed shelf keeps its row", () => {
    const result = hybrid({ activeThreads: [parent], workingThreads: [running] });
    expect(resolveListedRouteKey(result.forkHierarchy, key(running))).toBe(key(parent));
    // A listed row, an unrelated thread and no route list themselves.
    expect(resolveListedRouteKey(result.forkHierarchy, key(parent))).toBe(key(parent));
    expect(resolveListedRouteKey(result.forkHierarchy, "env:other")).toBe("env:other");
    expect(resolveListedRouteKey(result.forkHierarchy, null)).toBeNull();
  });

  it("folds finished children behind the toggle under the active ones, newest first", () => {
    const older = thread("older", {
      from: "parent",
      run: "completed",
      createdAt: "2026-12-01T10:00:00.000Z",
    });
    const newer = thread("newer", {
      from: "parent",
      run: "completed",
      createdAt: "2026-12-02T10:00:00.000Z",
    });
    const result = hybrid({ activeThreads: [parent, older, newer, asks] });
    const nested = nestedOf(result, parent);
    expect(ids(nested.threads)).toEqual(["asks"]);
    expect(ids(nested.finished)).toEqual(["newer", "older"]);
    expect(findNestedParent(result.forkHierarchy, key(older))?.parentKey).toBe(key(parent));
    expect(ids(result.activeThreads)).toEqual(["parent"]);
  });

  it("gives a parent whose children all finished a toggle with no status", () => {
    const nested = nestedOf(hybrid({ activeThreads: [parent, done] }), parent);
    expect(nested.status).toBeNull();
    expect(ids(nested.threads)).toEqual([]);
    expect(ids(nested.finished)).toEqual(["done"]);
  });

  it("nests children under a pinned or working parent, and a grid tile", () => {
    const pinned = partition({ pinnedThreads: [parent], workingThreads: [running] });
    expect(nestedOf(hybrid(pinned), parent).placement).toBe("row");
    const tile = hybrid(
      { activeThreads: [parent, done], workingThreads: [running] },
      { tileParentKeys: new Set([key(parent)]), shownAboveKeys: new Set([key(parent)]) },
    );
    expect(nestedOf(tile, parent)).toMatchObject({ placement: "tile", status: "working" });
    expect(ids(nestedOf(tile, parent).finished)).toEqual(["done"]);
    expect(tile.forkHierarchy.hiddenParents).toEqual([]);
  });

  it.each([
    ["settled", { settledThreads: [parent] }],
    ["snoozed", { snoozedThreads: [parent] }],
    ["out of scope or archived", {}],
  ] as const)("holds children of a %s parent under a dimmed row", (_label, lists) => {
    const result = hybrid(
      { ...lists, workingThreads: [running], activeThreads: [asks, done] },
      { all: [parent, running, asks, done] },
    );
    expect(result.forkHierarchy.hiddenParents).toEqual([
      { key: key(parent), parent, beforeKey: null },
    ]);
    const nested = nestedOf(result, parent);
    expect(nested.placement).toBe("row");
    expect(ids(nested.threads)).toEqual(["asks", "running"]);
    expect(ids(nested.finished)).toEqual(["done"]);
    expect(ids(result.activeThreads)).toEqual([]);
  });

  it.each([
    ["settled", { settledThreads: [parent] }],
    ["snoozed", { snoozedThreads: [parent] }],
  ] as const)(
    "keeps a %s parent's finished lanes on its shelf row, with no dimmed row",
    (_label, lists) => {
      const result = hybrid({ ...lists, activeThreads: [done] }, { all: [parent, done] });
      expect(result.forkHierarchy.hiddenParents).toEqual([]);
      expect(nestedOf(result, parent)).toMatchObject({ placement: "row", status: null });
      expect(ids(nestedOf(result, parent).finished)).toEqual(["done"]);
      expect(ids(result.activeThreads)).toEqual([]);
    },
  );

  it("gives a snoozed parent a dimmed row only for lanes waiting on the user or failed", () => {
    const quiet = hybrid(
      { snoozedThreads: [parent], workingThreads: [running], activeThreads: [done] },
      { all: [parent, running, done] },
    );
    expect(quiet.forkHierarchy.hiddenParents).toEqual([]);
    expect(nestedOf(quiet, parent).status).toBe("working");
    for (const lane of [asks, approves, failed]) {
      const loud = hybrid(
        { snoozedThreads: [parent], workingThreads: [running], activeThreads: [lane] },
        { all: [parent, running, lane] },
      );
      expect(loud.forkHierarchy.hiddenParents.map((row) => row.key)).toEqual([key(parent)]);
    }
    // A settled parent still shows its running lanes until they finish.
    const settled = hybrid(
      { settledThreads: [parent], workingThreads: [running] },
      { all: [parent, running] },
    );
    expect(settled.forkHierarchy.hiddenParents.map((row) => row.key)).toEqual([key(parent)]);
  });

  it("drops the dimmed row once its children are settled or snoozed", () => {
    const result = hybrid({ settledThreads: [parent, done], snoozedThreads: [asks] });
    expect(result.forkHierarchy.hiddenParents).toEqual([]);
    expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
  });

  it("ranks a dimmed row among the active rows by its children's newest activity", () => {
    const at = (day: number) => `2026-12-0${day}T10:00:00.000Z`;
    const newest = thread("newest", { createdBy: "user", createdAt: at(4) });
    const oldest = thread("oldest", { createdBy: "user", createdAt: at(1) });
    const child = thread("child", { from: "parent", createdAt: at(1) });
    const ranThen = (day: number) => ({
      ...child,
      latestRun: {
        runId: RunId.make("child-run"),
        status: "running" as const,
        requestedAt: null,
        startedAt: at(day),
        completedAt: at(day),
        assistantMessageId: null,
      },
    });
    const between = hybrid(
      { settledThreads: [parent], activeThreads: [newest, ranThen(3), oldest] },
      { all: [parent, newest, oldest, child] },
    );
    expect(between.forkHierarchy.hiddenParents[0]?.beforeKey).toBe(key(oldest));
    const top = hybrid(
      { settledThreads: [parent], activeThreads: [newest, ranThen(5), oldest] },
      { all: [parent, newest, oldest, child] },
    );
    expect(top.forkHierarchy.hiddenParents[0]?.beforeKey).toBe(key(newest));
  });

  it("keeps parentless scheduled jobs and other lanes as ordinary rows", () => {
    const result = hybrid({
      activeThreads: [parent, worktree, jobs, done],
      workingThreads: [thread("lone", { worktreePath: "/w", run: "running" })],
    });
    expect(ids(result.activeThreads)).toEqual(["parent", "worktree", "jobs"]);
    expect(ids(result.workingThreads)).toEqual(["lone"]);
    expect([...result.forkHierarchy.nestedByParentKey.keys()]).toEqual([key(parent)]);
  });

  it("nests delegated tasks upstream lists nowhere, finished ones in the toggle", () => {
    const task = thread("task", { environmentId: remote, from: "parent", run: "running" });
    const finished = thread("finished-task", { environmentId: remote, from: "parent" });
    const result = hybrid(
      { activeThreads: [parent] },
      { unlistedChildren: [task, finished], all: [parent, task, finished] },
    );
    expect(ids(nestedOf(result, parent).threads)).toEqual(["task"]);
    expect(ids(nestedOf(result, parent).finished)).toEqual(["finished-task"]);
    expect(ids(result.activeThreads)).toEqual(["parent"]);
    expect([...result.forkHierarchy.unlistedChildKeys]).toEqual([key(task), key(finished)]);
  });

  it("walks through a nested lane to reach the shown parent, flattening the chain", () => {
    const middle = thread("middle", { from: "parent", run: "completed" });
    const deep = thread("deep", { from: "middle", run: "running" });
    const result = hybrid(
      { activeThreads: [parent, middle], workingThreads: [deep] },
      { all: [parent, middle, deep] },
    );
    expect(ids(nestedOf(result, parent).threads)).toEqual(["deep"]);
    expect(ids(nestedOf(result, parent).finished)).toEqual(["middle"]);
  });

  it("holds a chain whose root is hidden under one dimmed row for the root", () => {
    const middle = thread("middle", { from: "parent", run: "completed" });
    const deep = thread("deep", { from: "middle", run: "running" });
    const result = hybrid(
      { settledThreads: [parent], activeThreads: [middle], workingThreads: [deep] },
      { all: [parent, middle, deep] },
    );
    expect(result.forkHierarchy.hiddenParents.map((row) => row.key)).toEqual([key(parent)]);
    expect(ids(nestedOf(result, parent).threads)).toEqual(["deep"]);
    expect(ids(nestedOf(result, parent).finished)).toEqual(["middle"]);
  });

  it("keeps a lane moved to the main sidebar out of the nesting", () => {
    const result = hybrid(
      { activeThreads: [parent, asks] },
      { placementOverrides: { [key(asks)]: "main" } },
    );
    expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
    expect(ids(result.activeThreads)).toEqual(["parent", "asks"]);
  });

  it("leaves threads shown above the list out of the nesting", () => {
    const result = hybrid(
      { activeThreads: [parent, done], workingThreads: [running] },
      { shownAboveKeys: new Set([key(done), key(running)]) },
    );
    expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
  });

  it("leaves the partition alone with the hierarchy off", () => {
    const base = partition({ activeThreads: [parent, running] });
    const result = applyHybridThreads(base, {
      enabled: false,
      lineageThreads: [parent, running],
      unlistedChildren: [],
      tileParentKeys: new Set(),
      shownAboveKeys: new Set(),
    });
    expect(result.activeThreads).toBe(base.activeThreads);
    expect(result.forkHierarchy.enabled).toBe(false);
  });

  it("ends safely on cycles and missing parents, as ordinary rows", () => {
    const a = thread("a", { from: "b", run: "running" });
    const b = thread("b", { from: "a", run: "running" });
    const orphan = thread("orphan", { from: "gone" });
    const cycle = hybrid({ activeThreads: [a, b, orphan] });
    expect(ids(cycle.activeThreads)).toEqual(["orphan"]);
    expect(cycle.forkHierarchy.hiddenParents.map((row) => row.key)).toEqual([key(b), key(a)]);
  });
});

// Shells as the server sends them, through upstream's presentThreadShell: a lane waiting on an
// awaited command reports a completed run that its background work holds.
const AT = DateTime.makeUnsafe("2026-11-29T12:00:00.000Z");
const NOW = "2026-11-29T12:05:00.000Z";
const bots = EnvironmentId.make("bots");
const mac = EnvironmentId.make("mac");
const AWAITED_COMMAND = [{ taskId: "bash-1", kind: "command", awaited: true }] as const;

function laneShell(
  environmentId: EnvironmentId,
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): EnvironmentThreadShell {
  const threadId = ThreadId.make(id);
  const instance = ProviderInstanceId.make("claude");
  return presentThreadShell(environmentId, {
    id: threadId,
    projectId: ProjectId.make("desk"),
    title: id,
    providerInstanceId: instance,
    modelSelection: { instanceId: instance, model: "claude-opus" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "agent",
    creationSource: "mcp",
    latestRunId: RunId.make(`${id}-run`),
    latestRunCompletedAt: AT,
    activeRunId: null,
    activityRunStatus: null,
    status: "completed",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: AT,
    latestUserAuthoredMessageAt: null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    itemCount: 2,
    visibleItemCount: 2,
    createdAt: AT,
    updatedAt: AT,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...overrides,
  });
}

const upstreamKey = (thread: EnvironmentThreadShell) =>
  threadKey({ environmentId: thread.environmentId, threadId: thread.id });

describe("applyHybridThreads in Inbox mode", () => {
  const mine = thread("mine", { createdBy: "user" });
  const lane = thread("lane", { from: "mine", run: "running" });
  const orphan = thread("orphan", { run: "completed" });
  const pinned = thread("pinned", { pinnedAt: "2026-12-22T20:00:00.000Z" });
  const snoozed = thread("snoozed");
  const settled = thread("settled");
  const delegated = thread("delegated", { parent: "mine" });
  const joined = thread("joined", {
    parent: "mine",
    latestUserAuthoredMessageAt: "2026-12-22T20:00:00.000Z",
  });
  const lists = {
    pinnedThreads: [pinned],
    activeThreads: [mine, orphan],
    workingThreads: [lane],
    snoozedThreads: [snoozed],
    settledThreads: [settled],
    searchableThreads: [pinned, mine, orphan, lane, snoozed, settled],
  };
  const options = { inboxMode: true, unlistedChildren: [delegated, joined] };

  it.each([true, false])(
    "leaves bots' threads out with nothing nested, nesting on: %s",
    (enabled) => {
      const result = hybrid(lists, { ...options, enabled });
      expect(ids(result.pinnedThreads)).toEqual(["pinned"]);
      expect(ids(result.activeThreads)).toEqual(["mine", "joined"]);
      expect(result.workingThreads).toEqual([]);
      expect(result.snoozedThreads).toEqual([]);
      expect(ids(result.settledThreads)).toEqual(["settled"]);
      expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
      expect(result.forkHierarchy.enabled).toBe(true);
    },
  );

  it("still finds every thread in search, moved or not", () => {
    expect(ids(hybrid(lists, options).searchableThreads ?? [])).toEqual([
      ...ids(lists.searchableThreads),
      "delegated",
      "joined",
    ]);
  });

  it("lists a lane the user moved to the main sidebar", () => {
    const result = hybrid(lists, {
      ...options,
      placementOverrides: { [key(orphan)]: "main", [key(lane)]: "main" },
    });
    expect(ids(result.activeThreads)).toEqual(["mine", "orphan", "joined"]);
    expect(ids(result.workingThreads)).toEqual(["lane"]);
  });
});

describe("real lane shapes", () => {
  // A grid tile that is also upstream-pinned and itself running.
  const tile = laneShell(bots, "tile-parent", {
    createdBy: "user",
    creationSource: "web",
    pinnedAt: AT,
    status: "running",
    activityRunStatus: "running",
    activeRunId: RunId.make("tile-parent-run"),
    latestRunCompletedAt: null,
  });
  // t3_thread_launch with delegatedFrom: listed lineage, held by an awaited command.
  const launched = laneShell(bots, "mcp:launched-lane", {
    delegatedFrom: { environmentId: bots, threadId: tile.id, title: tile.title },
    pendingBackgroundTasks: [...AWAITED_COMMAND],
  });
  // delegate_task: subagent lineage, no delegatedFrom, created over MCP.
  const delegated = laneShell(bots, "thread:delegated-task:cmd-1", {
    lineage: {
      rootThreadId: tile.id,
      parentThreadId: tile.id,
      relationshipToParent: "subagent",
    },
    pendingBackgroundTasks: [...AWAITED_COMMAND],
  });
  // A provider's own Agent tool: the same lineage, created by the provider.
  const native = laneShell(bots, "subagent:explore-1", {
    lineage: {
      rootThreadId: tile.id,
      parentThreadId: tile.id,
      relationshipToParent: "subagent",
    },
    creationSource: "provider",
    status: "running",
    activityRunStatus: "running",
    latestRunCompletedAt: null,
  });
  const sideChat = laneShell(bots, "side-chat", {
    lineage: {
      rootThreadId: tile.id,
      parentThreadId: tile.id,
      relationshipToParent: "subagent",
      sideChat: true,
    },
    status: "running",
    activityRunStatus: "running",
  });
  const workflowStep = laneShell(bots, "workflow-step", {
    lineage: {
      rootThreadId: tile.id,
      parentThreadId: tile.id,
      relationshipToParent: "subagent",
      workflowStep: true,
    },
    status: "running",
    activityRunStatus: "running",
  });
  const all = [tile, launched, delegated, native, sideChat, workflowStep];
  const delegatedUnderParent = new Set([upstreamKey(launched)]);

  it("counts a lane its background work holds as working, and a waiting run whose turn ended", () => {
    expect(launched.latestRun?.status).toBe("completed");
    expect(activeChildStatus(launched)).toBe("working");
    const ended = {
      ...launched,
      latestRun: { ...launched.latestRun!, status: "waiting" as const, turnEnded: true },
      pendingBackgroundTasks: [],
    };
    expect(activeChildStatus(ended)).toBe("working");
    // A failed run stays failed, held or not; a lane with nothing left finished.
    expect(
      activeChildStatus({ ...launched, latestRun: { ...launched.latestRun!, status: "failed" } }),
    ).toBe("failed");
    expect(activeChildStatus({ ...launched, pendingBackgroundTasks: [] })).toBeNull();
    // Unawaited commands, like a dev server, hold nothing.
    expect(
      activeChildStatus({
        ...launched,
        pendingBackgroundTasks: [{ taskId: "dev-server", kind: "command" }],
      }),
    ).toBeNull();
  });

  it("selects delegated and delegate_task lanes, not provider subagents, side chats or steps", () => {
    const selected = selectUnlistedChildren(all, delegatedUnderParent, NOW);
    expect(ids(selected)).toEqual(["mcp:launched-lane", "thread:delegated-task:cmd-1"]);
    // delegate_task lanes need no delegatedFrom set at all.
    expect(ids(selectUnlistedChildren(all, new Set(), NOW))).toEqual([
      "thread:delegated-task:cmd-1",
    ]);
    // Upstream keys the set with threadKey; the sidebar's row key never matches it.
    expect(ids(selectUnlistedChildren(all, new Set([key(launched)]), NOW))).toEqual([
      "thread:delegated-task:cmd-1",
    ]);
  });

  it("drops settled, archived and deleted lanes", () => {
    const gone = [
      { ...delegated, settledOverride: "settled" as const },
      { ...delegated, archivedAt: NOW },
      { ...delegated, deletedAt: NOW },
    ];
    expect(selectUnlistedChildren(gone, new Set(), NOW)).toEqual([]);
  });

  it("badges a pinned, running grid tile with both waiting lanes", () => {
    const unlistedChildren = selectUnlistedChildren(all, delegatedUnderParent, NOW);
    const result = hybrid(
      { pinnedThreads: [tile] },
      {
        all,
        unlistedChildren,
        tileParentKeys: new Set([key(tile)]),
        shownAboveKeys: new Set([key(tile)]),
      },
    );
    const nested = result.forkHierarchy.nestedByParentKey.get(key(tile))!;
    expect(nested.placement).toBe("tile");
    expect(nested.status).toBe("working");
    expect(ids(nested.threads)).toEqual(["mcp:launched-lane", "thread:delegated-task:cmd-1"]);
    expect(result.forkHierarchy.hiddenParents).toEqual([]);
  });

  it("puts the same lanes behind the pinned row's pill when the parent is a list row", () => {
    const unlistedChildren = selectUnlistedChildren(all, delegatedUnderParent, NOW);
    const result = hybrid({ pinnedThreads: [tile] }, { all, unlistedChildren });
    const nested = result.forkHierarchy.nestedByParentKey.get(key(tile))!;
    expect(nested.placement).toBe("row");
    expect(nested.threads).toHaveLength(2);
  });

  it("folds a finished delegate_task lane under its parent", () => {
    const finished = { ...delegated, pendingBackgroundTasks: [] };
    const result = hybrid(
      { pinnedThreads: [tile] },
      {
        all: [tile, finished],
        unlistedChildren: selectUnlistedChildren([finished], new Set(), NOW),
      },
    );
    expect(ids(result.forkHierarchy.nestedByParentKey.get(key(tile))!.finished)).toEqual([
      finished.id,
    ]);
  });

  it("nests a lane on another environment under the parent that delegated it", () => {
    const remoteLane = laneShell(mac, "mcp:coding-lane", {
      delegatedFrom: { environmentId: bots, threadId: tile.id, title: tile.title },
      status: "running",
      activityRunStatus: "running",
      latestRunCompletedAt: null,
    });
    const threads = [tile, remoteLane];
    const unlistedChildren = selectUnlistedChildren(
      threads,
      new Set([upstreamKey(remoteLane)]),
      NOW,
    );
    expect(ids(unlistedChildren)).toEqual(["mcp:coding-lane"]);
    const result = hybrid(
      { pinnedThreads: [tile] },
      {
        all: threads,
        unlistedChildren,
        tileParentKeys: new Set([key(tile)]),
        shownAboveKeys: new Set([key(tile)]),
      },
    );
    expect(ids(result.forkHierarchy.nestedByParentKey.get(key(tile))!.threads)).toEqual([
      "mcp:coding-lane",
    ]);
  });

  it("keeps a provider-native subagent out of the nesting", () => {
    const result = hybrid(
      { pinnedThreads: [tile] },
      { all, unlistedChildren: selectUnlistedChildren([native], new Set(), NOW) },
    );
    expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
    expect(result.forkHierarchy.hiddenParents).toEqual([]);
  });
});

// Same-environment t3_thread_launch lanes: no lineage parent, no delegatedFrom. Only their first
// message's senderThreadId names the launcher; the tests inject that lookup's answers.
describe("same-environment launched lanes", () => {
  const RUNNING = {
    status: "running",
    activityRunStatus: "running",
    activeRunId: null,
    latestRunCompletedAt: null,
  } as const;
  // A bot's main thread the user pinned, itself running.
  const bot = laneShell(bots, "bot-main", {
    createdBy: "user",
    creationSource: "web",
    pinnedAt: AT,
    ...RUNNING,
  });
  // A coding lane in another project and its own worktree, launched by the bot.
  const lane = (id: string, overrides: Partial<OrchestrationV2ThreadShell> = {}) =>
    laneShell(bots, id, {
      projectId: ProjectId.make("repo"),
      worktreePath: `/worktrees/${id}`,
      ...RUNNING,
      ...overrides,
    });
  const laneA = lane("mcp:launch:aaa");
  const laneB = lane("mcp:launch:bbb", { pendingBackgroundTasks: [...AWAITED_COMMAND] });
  const senders = (entries: ReadonlyArray<[EnvironmentThreadShell, EnvironmentThreadShell]>) =>
    new Map(entries.map(([child, launcher]) => [key(child), launcher.id])) as LauncherSenders;
  const edgesFor = (all: readonly EnvironmentThreadShell[], answers: LauncherSenders) =>
    resolveLauncherEdges(all, answers);

  it("stays an ordinary row with nothing naming a parent", () => {
    expect(laneA.lineage.parentThreadId).toBeNull();
    expect(laneA.delegatedFrom ?? null).toBeNull();
    const result = hybrid({ pinnedThreads: [bot], workingThreads: [laneA, laneB] });
    expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
    expect(ids(result.workingThreads)).toEqual([laneA.id, laneB.id]);
  });

  it("(a) nests under the launcher's row, and the pill counts it", () => {
    const all = [bot, laneA, laneB];
    const result = hybrid(
      { pinnedThreads: [bot], workingThreads: [laneA, laneB] },
      {
        all,
        launcherEdges: edgesFor(
          all,
          senders([
            [laneA, bot],
            [laneB, bot],
          ]),
        ),
      },
    );
    const nested = result.forkHierarchy.nestedByParentKey.get(key(bot))!;
    expect(nested.placement).toBe("row");
    expect(nested.status).toBe("working");
    expect(ids(nested.threads).toSorted()).toEqual([laneA.id, laneB.id].toSorted());
    expect(ids(result.workingThreads)).toEqual([]);
  });

  it("(b) nests under a launcher shown as a pinned grid tile, and the badge counts it", () => {
    const all = [bot, laneA, laneB];
    const result = hybrid(
      { pinnedThreads: [bot], workingThreads: [laneA, laneB] },
      {
        all,
        tileParentKeys: new Set([key(bot)]),
        shownAboveKeys: new Set([key(bot)]),
        launcherEdges: edgesFor(
          all,
          senders([
            [laneA, bot],
            [laneB, bot],
          ]),
        ),
      },
    );
    const nested = result.forkHierarchy.nestedByParentKey.get(key(bot))!;
    expect(nested.placement).toBe("tile");
    expect(nested.threads).toHaveLength(2);
  });

  it("folds a finished launched lane under its launcher", () => {
    const done = lane("mcp:launch:done", {
      status: "completed",
      activityRunStatus: null,
      latestRunCompletedAt: AT,
    });
    const all = [bot, done];
    const result = hybrid(
      { pinnedThreads: [bot], activeThreads: [done] },
      { all, launcherEdges: edgesFor(all, senders([[done, bot]])) },
    );
    const nested = result.forkHierarchy.nestedByParentKey.get(key(bot))!;
    expect(nested.status).toBeNull();
    expect(ids(nested.finished)).toEqual([done.id]);
    expect(ids(result.activeThreads)).toEqual([]);
  });

  describe("(c) a two-hop chain", () => {
    // The bot launched a backlog thread, which launched the coding lane.
    const backlog = laneShell(bots, "mcp:launch:backlog", { title: "Backlog" });
    const eng = lane("mcp:launch:eng");
    const all = [bot, backlog, eng];
    const answers = senders([
      [eng, backlog],
      [backlog, bot],
    ]);

    it("nests both under the bot: the middle thread is a lane too", () => {
      const result = hybrid(
        { pinnedThreads: [bot], activeThreads: [backlog], workingThreads: [eng] },
        { all, launcherEdges: edgesFor(all, answers) },
      );
      const nested = result.forkHierarchy.nestedByParentKey.get(key(bot))!;
      expect(ids([...nested.threads, ...nested.finished]).toSorted()).toEqual(
        [backlog.id, eng.id].toSorted(),
      );
      expect(ids(result.activeThreads)).toEqual([]);
    });

    it("nests under the middle thread while the list shows it", () => {
      const result = hybrid(
        { pinnedThreads: [bot], activeThreads: [backlog], workingThreads: [eng] },
        {
          all,
          launcherEdges: edgesFor(all, answers),
          placementOverrides: { [key(backlog)]: "main" },
        },
      );
      expect(ids(result.forkHierarchy.nestedByParentKey.get(key(backlog))!.threads)).toEqual([
        eng.id,
      ]);
      expect(result.forkHierarchy.nestedByParentKey.has(key(bot))).toBe(false);
    });

    it("walks up to the visible grand-launcher when the middle one is settled", () => {
      const result = hybrid(
        { pinnedThreads: [bot], settledThreads: [backlog], workingThreads: [eng] },
        { all, launcherEdges: edgesFor(all, answers) },
      );
      expect(ids(result.forkHierarchy.nestedByParentKey.get(key(bot))!.threads)).toEqual([eng.id]);
    });
  });

  it("(d) stays where it lands today until the lookup answers, or when it misses", () => {
    const all = [bot, laneA];
    for (const answers of [new Map(), new Map([[key(laneA), null]])] as LauncherSenders[]) {
      const result = hybrid(
        { pinnedThreads: [bot], workingThreads: [laneA] },
        { all, launcherEdges: edgesFor(all, answers) },
      );
      expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
      expect(ids(result.workingThreads)).toEqual([laneA.id]);
    }
  });

  it("(e) ignores a self-reference and a launch loop", () => {
    const loopA = lane("mcp:launch:loop-a");
    const loopB = lane("mcp:launch:loop-b");
    const all = [bot, laneA, loopA, loopB];
    const result = hybrid(
      { pinnedThreads: [bot], workingThreads: [laneA, loopA, loopB] },
      {
        all,
        launcherEdges: edgesFor(
          all,
          senders([
            [laneA, laneA],
            [loopA, loopB],
            [loopB, loopA],
          ]),
        ),
      },
    );
    expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
    expect(ids(result.workingThreads)).toEqual([laneA.id, loopA.id, loopB.id]);
    // A raw loop edge still ends the walk instead of spinning.
    const raw = new Map([
      [key(loopA), key(loopB)],
      [key(loopB), key(loopA)],
    ]);
    const looped = hybrid(
      { pinnedThreads: [bot], workingThreads: [loopA, loopB] },
      { all, launcherEdges: raw },
    );
    expect(looped.forkHierarchy.hiddenParents.map((row) => row.key)).toEqual([
      key(loopB),
      key(loopA),
    ]);
  });

  describe("(h) a lane launched into the project root", () => {
    // No worktree, parent, delegation or workflow: only the launch message names the bot.
    const root = (id: string, overrides: Partial<OrchestrationV2ThreadShell> = {}) =>
      lane(id, { projectId: ProjectId.make("hub"), worktreePath: null, ...overrides });
    const options = (all: readonly EnvironmentThreadShell[]) => ({
      all,
      launcherEdges: edgesFor(
        all,
        senders(all.filter((thread) => thread !== bot).map((thread) => [thread, bot])),
      ),
    });

    it("nests under its launcher", () => {
      const plain = root("mcp:launch:root");
      const result = hybrid(
        { pinnedThreads: [bot], workingThreads: [plain] },
        options([bot, plain]),
      );
      expect(ids(result.forkHierarchy.nestedByParentKey.get(key(bot))!.threads)).toEqual([
        plain.id,
      ]);
      expect(ids(result.workingThreads)).toEqual([]);
    });

    it("keeps its row until the lookup answers, or when nothing names a launcher", () => {
      const plain = root("mcp:launch:root");
      for (const launcherEdges of [new Map(), edgesFor([bot, plain], senders([]))]) {
        const result = hybrid(
          { pinnedThreads: [bot], workingThreads: [plain] },
          { all: [bot, plain], launcherEdges },
        );
        expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
        expect(ids(result.workingThreads)).toEqual([plain.id]);
      }
    });

    it("keeps a lane waiting on the user nested, with the parent showing it waits", () => {
      const asking = { ...root("mcp:launch:waiting"), hasPendingUserInput: true };
      const result = hybrid(
        { pinnedThreads: [bot], workingThreads: [asking] },
        options([bot, asking]),
      );
      expect(result.forkHierarchy.nestedByParentKey.get(key(bot))!.status).toBe("input");
    });
  });

  it("(f) leaves a launched thread the user pinned or wrote in alone", () => {
    const touched = lane("mcp:launch:touched", { latestUserAuthoredMessageAt: AT });
    const pinned = lane("mcp:launch:pinned", { pinnedAt: AT });
    const all = [bot, touched, pinned];
    const answers = senders([
      [touched, bot],
      [pinned, bot],
    ]);
    expect(edgesFor(all, answers).size).toBe(0);
    const result = hybrid(
      { pinnedThreads: [bot, pinned], activeThreads: [touched] },
      { all, launcherEdges: edgesFor(all, answers) },
    );
    expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
    expect(ids(result.activeThreads)).toEqual([touched.id]);
    expect(ids(result.pinnedThreads)).toEqual([bot.id, pinned.id]);
  });

  describe("(g) other lanes keep their parents", () => {
    const tile = laneShell(bots, "tile-parent", {
      createdBy: "user",
      creationSource: "web",
      pinnedAt: AT,
      ...RUNNING,
    });
    const delegated = laneShell(bots, "thread:delegated-task:cmd-1", {
      lineage: { rootThreadId: tile.id, parentThreadId: tile.id, relationshipToParent: "subagent" },
      pendingBackgroundTasks: [...AWAITED_COMMAND],
    });
    const fromRemote = laneShell(mac, "mcp:coding-lane", {
      delegatedFrom: { environmentId: bots, threadId: tile.id, title: tile.title },
      ...RUNNING,
    });
    const native = laneShell(bots, "subagent:explore-1", {
      lineage: { rootThreadId: tile.id, parentThreadId: tile.id, relationshipToParent: "subagent" },
      creationSource: "provider",
      ...RUNNING,
    });
    const all = [bot, tile, delegated, fromRemote, native];
    // Answers naming the wrong thread for every one of them change nothing.
    const answers = senders([
      [delegated, bot],
      [fromRemote, bot],
      [native, bot],
    ]);

    it("ignores the launcher answers for them", () => {
      expect(edgesFor(all, answers).size).toBe(0);
    });

    it("nests delegate_task and delegatedFrom lanes under their parent, not native subagents", () => {
      const unlistedChildren = selectUnlistedChildren(all, new Set([upstreamKey(fromRemote)]), NOW);
      const options = {
        all,
        unlistedChildren,
        tileParentKeys: new Set([key(tile)]),
        shownAboveKeys: new Set([key(tile)]),
      };
      const without = hybrid({ pinnedThreads: [bot, tile] }, options);
      const withAnswers = hybrid(
        { pinnedThreads: [bot, tile] },
        { ...options, launcherEdges: edgesFor(all, answers) },
      );
      expect(withAnswers.forkHierarchy.nestedByParentKey).toEqual(
        without.forkHierarchy.nestedByParentKey,
      );
      expect(ids(withAnswers.forkHierarchy.nestedByParentKey.get(key(tile))!.threads)).toEqual([
        delegated.id,
        fromRemote.id,
      ]);
      expect(withAnswers.forkHierarchy.nestedByParentKey.has(key(bot))).toBe(false);
    });
  });
});

describe("adjacentRowKey", () => {
  const root = thread("root", { createdBy: "user" });
  const lane = thread("lane", { from: "root" });
  const a = thread("a", { createdBy: "user" });
  const b = thread("b", { createdBy: "user" });
  const working = thread("working", { createdBy: "user" });
  const hierarchy = (dimmedBeforeKey?: string | null) => ({
    ...disabledSidebarHierarchy<Thread>(),
    enabled: true,
    nestedByParentKey: new Map([
      [
        key(root),
        {
          parentKey: key(root),
          parentRef: { environmentId: root.environmentId, threadId: root.id },
          placement: "row" as const,
          threads: [lane],
          finished: [],
          status: "working" as const,
        },
      ],
    ]),
    hiddenParents:
      dimmedBeforeKey === undefined
        ? []
        : [{ key: key(root), parent: root, beforeKey: dimmedBeforeKey }],
  });

  it.each([
    {
      name: "lane under a visible parent row",
      rowKeys: [key(root), key(b)],
      dimmedBeforeKey: undefined,
      rowsAfterActive: 0,
      previous: key(root),
      next: key(b),
    },
    {
      name: "lane under a dimmed parent before its row",
      rowKeys: [key(a), key(b), key(working)],
      dimmedBeforeKey: key(b),
      rowsAfterActive: 1,
      previous: key(a),
      next: key(b),
    },
    {
      name: "lane under a dimmed parent after the active rows",
      rowKeys: [key(a), key(b), key(working)],
      dimmedBeforeKey: null,
      rowsAfterActive: 1,
      previous: key(b),
      next: key(working),
    },
    {
      name: "lane under a dimmed parent at the top",
      rowKeys: [key(a), key(b), key(working)],
      dimmedBeforeKey: key(a),
      rowsAfterActive: 1,
      previous: null,
      next: key(a),
    },
    {
      name: "lane under a dimmed parent whose Settled shelf copy is also listed",
      rowKeys: [key(a), key(b), key(root)],
      dimmedBeforeKey: key(b),
      rowsAfterActive: 1,
      previous: key(a),
      next: key(b),
    },
    {
      name: "lane under a dimmed parent whose beforeKey is in a collapsed folder",
      rowKeys: [key(a), key(working)],
      dimmedBeforeKey: key(b),
      rowsAfterActive: 1,
      previous: key(a),
      next: key(working),
    },
  ])(
    "steps from an open $name",
    ({ rowKeys, dimmedBeforeKey, rowsAfterActive, previous, next }) => {
      const step = (direction: "previous" | "next") =>
        adjacentRowKey({
          rowKeys,
          hierarchy: hierarchy(dimmedBeforeKey),
          currentKey: key(lane),
          direction,
          rowsAfterActive,
        });
      expect({ previous: step("previous"), next: step("next") }).toEqual({ previous, next });
    },
  );

  it("steps between ordinary rows past a nested lane's parent", () => {
    expect(
      adjacentRowKey({
        rowKeys: [key(root), key(b)],
        hierarchy: hierarchy(),
        currentKey: key(b),
        direction: "previous",
        rowsAfterActive: 0,
      }),
    ).toBe(key(root));
  });
});
