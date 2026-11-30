import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  presentThreadShell,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  activeChildStatus,
  applyHybridThreads,
  findDrawerGroup,
  findNestedParent,
  OTHER_GROUP_KEY,
  resolveBackgroundOwner,
  SCHEDULED_GROUP_KEY,
  selectUnlistedChildren,
  type HybridThreadsOptions,
} from "./hybridThreads.logic";
import {
  applySidebarHierarchy,
  sidebarThreadKey,
  type SidebarHierarchyThread,
  type SidebarPartitionLists,
} from "./sidebarHierarchy";
import { resolveLauncherEdges, type LauncherSenders } from "./launchedLanes";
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
    ...(options.launcherEdges ? { launcherEdges: options.launcherEdges } : {}),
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
    expect(result.forkHierarchy.drawer).toBeNull();
  });

  it("puts the same lanes behind the pinned row's pill when the parent is a list row", () => {
    const unlistedChildren = selectUnlistedChildren(all, delegatedUnderParent, NOW);
    const result = hybrid({ pinnedThreads: [tile] }, { all, unlistedChildren });
    const nested = result.forkHierarchy.nestedByParentKey.get(key(tile))!;
    expect(nested.placement).toBe("row");
    expect(nested.threads).toHaveLength(2);
  });

  it("groups a finished delegate_task lane in the drawer under its parent", () => {
    const finished = { ...delegated, pendingBackgroundTasks: [] };
    const result = hybrid(
      { pinnedThreads: [tile] },
      {
        all: [tile, finished],
        unlistedChildren: selectUnlistedChildren([finished], new Set(), NOW),
      },
    );
    expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
    expect(findDrawerGroup(result.forkHierarchy, key(finished))?.key).toBe(key(tile));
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

  it("keeps a provider-native subagent out of the nesting and the drawer", () => {
    const result = hybrid(
      { pinnedThreads: [tile] },
      { all, unlistedChildren: selectUnlistedChildren([native], new Set(), NOW) },
    );
    expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
    expect(result.forkHierarchy.drawer).toBeNull();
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

  it("starts in Other background with nothing naming a parent", () => {
    expect(laneA.lineage.parentThreadId).toBeNull();
    expect(laneA.delegatedFrom ?? null).toBeNull();
    const result = hybrid({ pinnedThreads: [bot], workingThreads: [laneA, laneB] });
    expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
    expect(findDrawerGroup(result.forkHierarchy, key(laneA))?.key).toBe(OTHER_GROUP_KEY);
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
    expect(result.forkHierarchy.drawer).toBeNull();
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
    expect(result.forkHierarchy.drawer).toBeNull();
  });

  it("groups a finished launched lane under its launcher in the drawer", () => {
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
    expect(result.forkHierarchy.nestedByParentKey.size).toBe(0);
    const group = findDrawerGroup(result.forkHierarchy, key(done))!;
    expect(group.key).toBe(key(bot));
    expect(group.parent?.id).toBe(bot.id);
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

    it("nests under the middle thread while the list shows it", () => {
      const result = hybrid(
        { pinnedThreads: [bot], activeThreads: [backlog], workingThreads: [eng] },
        { all, launcherEdges: edgesFor(all, answers) },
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
      expect(findDrawerGroup(result.forkHierarchy, key(laneA))?.key).toBe(OTHER_GROUP_KEY);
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
    for (const thread of [laneA, loopA, loopB]) {
      expect(findDrawerGroup(result.forkHierarchy, key(thread))?.key).toBe(OTHER_GROUP_KEY);
    }
    // A raw loop edge still ends the walk instead of spinning.
    const index = indexLineageThreads(all);
    const raw = new Map([
      [key(loopA), key(loopB)],
      [key(loopB), key(loopA)],
    ]);
    expect(
      resolveBackgroundOwner(
        loopA,
        index,
        () => false,
        () => true,
        raw,
      ),
    ).toEqual({
      visibleKey: null,
      groupKey: key(loopB),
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
    expect(result.forkHierarchy.drawer).toBeNull();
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
      expect(withAnswers.forkHierarchy.drawer).toBeNull();
    });
  });
});
