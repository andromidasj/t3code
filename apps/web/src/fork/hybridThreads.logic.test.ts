import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  activeChildStatus,
  applyHybridThreads,
  findDrawerGroup,
  findNestedParent,
  OTHER_GROUP_KEY,
  resolveBackgroundOwner,
  SCHEDULED_GROUP_KEY,
  type HybridThreadsOptions,
} from "./hybridThreads.logic";
import {
  applySidebarHierarchy,
  sidebarThreadKey,
  type SidebarHierarchyThread,
  type SidebarPartitionLists,
} from "./sidebarHierarchy";
import { indexLineageThreads } from "./sidebarLineage";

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
  const botExpanded = options.botExpanded ?? true;
  const hierarchy = applySidebarHierarchy(base, {
    enabled: true,
    botExpanded,
    routeThreadKey: options.routeThreadKey ?? null,
    ...(options.placementOverrides ? { placementOverrides: options.placementOverrides } : {}),
  });
  return applyHybridThreads(hierarchy, {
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
    botExpanded,
    collapsedGroupKeys: options.collapsedGroupKeys ?? new Set(),
    routeThreadKey: options.routeThreadKey ?? null,
    ...(options.placementOverrides ? { placementOverrides: options.placementOverrides } : {}),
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

  it("is null once a child finished", () => {
    expect(activeChildStatus(thread("done", { run: "completed" }))).toBeNull();
    expect(activeChildStatus(thread("idle"))).toBeNull();
  });
});

describe("resolveBackgroundOwner", () => {
  const root = thread("root", { createdBy: "user" });
  const lane = thread("lane", { from: "root" });
  const grandchild = thread("grandchild", { from: "lane" });
  const index = indexLineageThreads([root, lane, grandchild]);
  const isBackground = (entry: Thread) => entry !== root;

  it("picks the nearest ancestor the sidebar shows", () => {
    expect(resolveBackgroundOwner(grandchild, index, (k) => k === key(root), isBackground)).toEqual(
      { visibleKey: key(root), groupKey: key(root) },
    );
    expect(resolveBackgroundOwner(grandchild, index, (k) => k === key(lane), isBackground)).toEqual(
      { visibleKey: key(lane), groupKey: key(lane) },
    );
  });

  it("groups under the nearest ancestor that is not itself a lane when none is shown", () => {
    expect(resolveBackgroundOwner(grandchild, index, () => false, isBackground)).toEqual({
      visibleKey: null,
      groupKey: key(root),
    });
    expect(
      resolveBackgroundOwner(
        grandchild,
        index,
        () => false,
        () => true,
      ),
    ).toEqual({
      visibleKey: null,
      groupKey: key(lane),
    });
  });

  it("ends safely on cycles and missing parents", () => {
    const a = thread("a", { from: "b" });
    const b = thread("b", { from: "a" });
    const cycle = indexLineageThreads([a, b]);
    expect(
      resolveBackgroundOwner(
        a,
        cycle,
        () => false,
        () => true,
      ),
    ).toEqual({
      visibleKey: null,
      groupKey: key(b),
    });
    const orphan = thread("orphan", { from: "gone" });
    expect(
      resolveBackgroundOwner(
        orphan,
        indexLineageThreads([orphan]),
        () => true,
        () => true,
      ),
    ).toEqual({ visibleKey: null, groupKey: null });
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
  const worktree = thread("worktree", { worktreePath: "/worktrees/lane" });

  it("nests running, waiting and failed children under a listed parent, most urgent first", () => {
    const result = hybrid({
      activeThreads: [parent, done, failed, asks, approves],
      workingThreads: [running, forked],
    });
    const nested = result.forkHierarchy.nestedByParentKey.get(key(parent))!;
    expect(nested.placement).toBe("row");
    expect(nested.status).toBe("approval");
    expect(ids(nested.threads)).toEqual(["approves", "asks", "failed", "running", "forked"]);
    // Nested children are no list rows; the finished one is in the drawer under its parent.
    expect(ids(result.activeThreads)).toEqual(["parent", "done"]);
    expect(result.forkHierarchy.drawer?.groups.map((group) => group.key)).toEqual([key(parent)]);
    expect(result.forkHierarchy.drawer?.groups[0]).toMatchObject({ kind: "parent", parent });
    expect(ids(result.forkHierarchy.hiddenThreads)).toEqual([
      "running",
      "forked",
      "failed",
      "asks",
      "approves",
    ]);
    expect(findNestedParent(result.forkHierarchy, key(asks))?.parentKey).toBe(key(parent));
    expect(findNestedParent(result.forkHierarchy, key(done))).toBeNull();
  });

  it("puts no pill on a parent whose children all finished", () => {
    const result = hybrid({ activeThreads: [parent, done] });
    expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
    expect(ids(result.forkHierarchy.drawer!.listed)).toEqual(["done"]);
  });

  it("nests children under a pinned or working parent, and a grid tile", () => {
    const pinned = partition({ pinnedThreads: [parent], workingThreads: [running] });
    expect(hybrid(pinned).forkHierarchy.nestedByParentKey.get(key(parent))?.placement).toBe("row");
    const tile = hybrid(
      { activeThreads: [parent], workingThreads: [running] },
      { tileParentKeys: new Set([key(parent)]), shownAboveKeys: new Set([key(parent)]) },
    );
    expect(tile.forkHierarchy.nestedByParentKey.get(key(parent))?.placement).toBe("tile");
  });

  it("sends active children with no shown parent to the drawer, grouped under it", () => {
    // The parent is snoozed, so the list does not show it.
    const result = hybrid(
      { snoozedThreads: [parent], workingThreads: [running], activeThreads: [asks] },
      { botExpanded: true },
    );
    expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
    const group = findDrawerGroup(result.forkHierarchy, key(asks))!;
    expect(group.key).toBe(key(parent));
    expect(ids(group.threads)).toEqual(["running", "asks"]);
    expect(group.runningCount).toBe(1);
  });

  it("puts parentless scheduled jobs and other lanes in their own groups, last", () => {
    const result = hybrid({ activeThreads: [parent, worktree, jobs, done] });
    expect(result.forkHierarchy.drawer?.groups.map((group) => [group.key, group.kind])).toEqual([
      [key(parent), "parent"],
      [SCHEDULED_GROUP_KEY, "scheduled"],
      [OTHER_GROUP_KEY, "other"],
    ]);
    // Rows follow the groups' order.
    expect(ids(result.forkHierarchy.drawer!.listed)).toEqual(["done", "jobs", "worktree"]);
    expect(ids(result.activeThreads)).toEqual(["parent", "done", "jobs", "worktree"]);
  });

  it("hides a collapsed group's rows but keeps the open thread", () => {
    const other = thread("other-done", { from: "parent", run: "completed" });
    const result = hybrid(
      { activeThreads: [parent, done, other] },
      { collapsedGroupKeys: new Set([key(parent)]), routeThreadKey: key(other) },
    );
    const group = result.forkHierarchy.drawer!.groups[0]!;
    expect(group.collapsed).toBe(true);
    expect(ids(group.listed)).toEqual(["other-done"]);
    expect([...result.forkHierarchy.botRowKeys]).toEqual([key(other)]);
  });

  it("lists only the open thread while the drawer is closed", () => {
    const result = hybrid(
      { activeThreads: [parent, done, worktree] },
      { botExpanded: false, routeThreadKey: key(worktree) },
    );
    expect(ids(result.forkHierarchy.drawer!.listed)).toEqual(["worktree"]);
    expect(ids(result.forkHierarchy.drawer!.threads)).toEqual(["done", "worktree"]);
  });

  it("nests and groups delegated tasks upstream lists nowhere", () => {
    const task = thread("task", { environmentId: remote, from: "parent", run: "running" });
    const finished = thread("finished-task", { environmentId: remote, from: "parent" });
    const result = hybrid(
      { activeThreads: [parent] },
      { unlistedChildren: [task, finished], all: [parent, task, finished] },
    );
    expect(ids(result.forkHierarchy.nestedByParentKey.get(key(parent))!.threads)).toEqual(["task"]);
    expect(ids(result.forkHierarchy.drawer!.threads)).toEqual(["finished-task"]);
    expect([...result.forkHierarchy.unlistedChildKeys]).toEqual([key(task), key(finished)]);
  });

  it("walks through a lane the list does not show to reach the parent", () => {
    const middle = thread("middle", { from: "parent", run: "completed" });
    const deep = thread("deep", { from: "middle", run: "running" });
    const result = hybrid(
      { activeThreads: [parent], workingThreads: [deep] },
      {
        all: [parent, middle, deep],
      },
    );
    expect(ids(result.forkHierarchy.nestedByParentKey.get(key(parent))!.threads)).toEqual(["deep"]);
  });

  it("keeps a lane moved to the main sidebar out of the nesting", () => {
    const result = hybrid(
      { activeThreads: [parent, asks] },
      { placementOverrides: { [key(asks)]: "main" } },
    );
    expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
    expect(ids(result.activeThreads)).toEqual(["parent", "asks"]);
  });

  it("leaves threads shown above the list out of the drawer and the nesting", () => {
    const result = hybrid(
      { activeThreads: [parent, done], workingThreads: [running] },
      { shownAboveKeys: new Set([key(done), key(running)]) },
    );
    expect(result.forkHierarchy.drawer).toBeNull();
    expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
  });

  it("is a no-op with the hierarchy off", () => {
    const base = partition({ activeThreads: [parent, running] });
    const off = applySidebarHierarchy(base, {
      enabled: false,
      botExpanded: true,
      routeThreadKey: null,
    });
    const result = applyHybridThreads(off, {
      lineageThreads: [parent, running],
      unlistedChildren: [],
      tileParentKeys: new Set(),
      shownAboveKeys: new Set(),
      botExpanded: true,
      collapsedGroupKeys: new Set(),
      routeThreadKey: null,
    });
    expect(result).toBe(off);
  });
});
