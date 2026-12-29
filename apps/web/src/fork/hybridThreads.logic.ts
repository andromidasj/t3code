import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { activeThreadSortKey } from "@t3tools/client-runtime/state/thread-sort";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";

import { resolveAdjacentThreadId } from "~/components/Sidebar.logic";

import { isLiveThread } from "./liveThreads.logic";
import type { ThreadPlacementOverrides } from "./forkSettings";
import {
  disabledSidebarHierarchy,
  isBackgroundBotThread,
  isInboxLane,
  isThreadRunning,
  isWorkstreamLane,
  sidebarThreadKey,
  type ActiveChildStatus,
  type HiddenParentRow,
  type NestedChildThreads,
  type SidebarHierarchyThread,
  type SidebarHierarchyView,
  type SidebarPartitionLists,
} from "./sidebarHierarchy";
import {
  indexLineageThreads,
  isDelegatedTaskThread,
  lineageAncestorKeys,
  type LauncherEdges,
} from "./sidebarLineage";

export type HybridThread = SidebarHierarchyThread;

const STATUS_RANK: Record<ActiveChildStatus, number> = {
  approval: 0,
  input: 1,
  failed: 2,
  working: 3,
};

/**
 * Why a background child stays in sight under its parent: an approval (a subagent's included),
 * a question, plan or other request, a failed run, or a run underway. Null once it finished.
 */
export function activeChildStatus(thread: SidebarHierarchyThread): ActiveChildStatus | null {
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") return "approval";
  if (
    thread.hasPendingUserInput ||
    thread.hasActionableProposedPlan ||
    thread.pendingSubagentRequest != null
  ) {
    return "input";
  }
  if (thread.latestRun?.status === "failed") return "failed";
  return isThreadRunning(thread) ? "working" : null;
}

const NO_KEYS: ReadonlySet<string> = new Set();

/** When the thread last moved: created, or its latest run asked, started or ended. */
export function lastActivityMs(thread: HybridThread): number {
  const run = thread.latestRun;
  let latest = 0;
  for (const value of [thread.createdAt, run?.requestedAt, run?.startedAt, run?.completedAt]) {
    const ms = value == null ? Number.NaN : Date.parse(value);
    if (ms > latest) latest = ms;
  }
  return latest;
}

/** Finished children, newest first. */
const byNewestActivity = (a: HybridThread, b: HybridThread) =>
  lastActivityMs(b) - lastActivityMs(a);

const rowSortKey = (thread: HybridThread) =>
  activeThreadSortKey({
    createdAt: thread.createdAt ?? "",
    unsettledAt: thread.unsettledAt ?? null,
    activeOrderKey: thread.activeOrderKey ?? null,
  });

export interface HybridThreadsOptions<T> {
  readonly enabled: boolean;
  /** Bots' threads leave the list for the Inbox's Running (isInboxLane), nesting nowhere. */
  readonly inboxMode?: boolean;
  /** Every loaded thread, to walk lineage through threads the list does not show. */
  readonly lineageThreads: readonly T[];
  /** Live tasks delegated from a listed thread; upstream lists them nowhere. */
  readonly unlistedChildren: readonly T[];
  /** The shown Space's grid tiles, which children can nest under. */
  readonly tileParentKeys: ReadonlySet<string>;
  /** Threads shown above the list (the Space's grid tiles), which it leaves out. */
  readonly shownAboveKeys: ReadonlySet<string>;
  readonly placementOverrides?: ThreadPlacementOverrides;
  /** Same-environment launched lanes' launchers, a parent where nothing else names one. */
  readonly launcherEdges?: LauncherEdges;
  /** Workstreams: every thread another one started nests, and no other bot's thread lists. */
  readonly workstreams?: boolean;
}

/**
 * Nests bots' background lanes under their nearest ancestor the sidebar shows (a row or a tile),
 * else the nearest one not itself nested, whose dimmed row joins the active list only while a lane
 * runs, waits on the user or failed (snoozed: waits or failed). Parentless lanes keep their rows;
 * settled and snoozed lanes stay on their shelves.
 */
export function applyHybridThreads<T extends HybridThread, P extends SidebarPartitionLists<T>>(
  partition: P & SidebarPartitionLists<T>,
  options: HybridThreadsOptions<T>,
): P & { readonly forkHierarchy: SidebarHierarchyView<T> } {
  if (options.workstreams === true) return nestWorkstreams<T, P>(partition, options);
  if (options.inboxMode === true) return withoutInboxLanes<T, P>(partition, options);
  if (!options.enabled) {
    return { ...partition, forkHierarchy: disabledSidebarHierarchy<T>() };
  }
  return nestThreads<T, P>(partition, options, (thread) =>
    isBackgroundBotThread(thread, options.placementOverrides, options.launcherEdges),
  );
}

/** applyHybridThreads' nesting, for the threads `isLane` picks and every unlisted child. */
function nestThreads<T extends HybridThread, P extends SidebarPartitionLists<T>>(
  partition: P & SidebarPartitionLists<T>,
  options: HybridThreadsOptions<T>,
  isLane: (thread: T) => boolean,
): P & { readonly forkHierarchy: SidebarHierarchyView<T> } {
  const { shownAboveKeys } = options;
  const keyOf = sidebarThreadKey;
  const unlistedChildKeys = new Set(options.unlistedChildren.map(keyOf));
  const isBackground = (thread: T) => unlistedChildKeys.has(keyOf(thread)) || isLane(thread);

  const pool: T[] = [];
  const pooled = new Set<string>();
  for (const thread of [
    ...partition.workingThreads.filter(isBackground),
    ...partition.activeThreads.filter(isBackground),
    ...options.unlistedChildren,
  ]) {
    const key = keyOf(thread);
    if (thread.group != null || pooled.has(key) || shownAboveKeys.has(key)) continue;
    pooled.add(key);
    pool.push(thread);
  }

  const index = indexLineageThreads([...options.lineageThreads, ...options.unlistedChildren]);
  const ancestorsByKey = new Map(
    pool.map((thread) => [
      keyOf(thread),
      lineageAncestorKeys(thread, index, options.launcherEdges),
    ]),
  );
  // A lane with no known ancestor keeps its own row.
  const nestedKeys = new Set(
    [...ancestorsByKey].filter(([, ancestors]) => ancestors.length > 0).map(([key]) => key),
  );
  const isNested = (thread: T) => nestedKeys.has(keyOf(thread));
  const activeThreads = [
    ...partition.activeThreads.filter((thread) => !isNested(thread)),
    ...options.unlistedChildren.filter(
      (thread) => !isNested(thread) && !shownAboveKeys.has(keyOf(thread)),
    ),
  ];
  const workingThreads = partition.workingThreads.filter((thread) => !isNested(thread));
  const rowKeys = new Set(
    [...partition.pinnedThreads, ...activeThreads, ...workingThreads]
      .map(keyOf)
      .filter((key) => !shownAboveKeys.has(key)),
  );

  const isVisible = (key: string) => rowKeys.has(key) || options.tileParentKeys.has(key);
  const lists = new Map<
    string,
    { threads: Array<{ thread: T; status: ActiveChildStatus }>; finished: T[] }
  >();
  const nestedThreads: T[] = [];
  for (const thread of pool) {
    const ancestors = ancestorsByKey.get(keyOf(thread))!;
    if (ancestors.length === 0) continue;
    nestedThreads.push(thread);
    const parentKey =
      ancestors.find(isVisible) ?? ancestors.find((key) => !nestedKeys.has(key)) ?? ancestors[0]!;
    const list = lists.get(parentKey) ?? { threads: [], finished: [] };
    const status = activeChildStatus(thread);
    if (status === null) list.finished.push(thread);
    else list.threads.push({ thread, status });
    lists.set(parentKey, list);
  }

  const snoozedKeys = new Set(partition.snoozedThreads.map(keyOf));
  const nestedByParentKey = new Map<string, NestedChildThreads<T>>();
  const hidden: Array<{ key: string; parent: T; sortKey: string }> = [];
  for (const [parentKey, list] of lists) {
    const ranked = list.threads.toSorted((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status]);
    const parent = index.get(parentKey)!;
    nestedByParentKey.set(parentKey, {
      parentKey,
      parentRef: scopeThreadRef(parent.environmentId, parent.id),
      placement: options.tileParentKeys.has(parentKey) && !rowKeys.has(parentKey) ? "tile" : "row",
      threads: ranked.map((entry) => entry.thread),
      finished: list.finished.toSorted(byNewestActivity),
      status: ranked[0]?.status ?? null,
    });
    if (isVisible(parentKey)) continue;
    // Lanes that hold no dimmed row stay with the parent's own row on its shelf.
    const holdsDimmedRow = snoozedKeys.has(parentKey)
      ? ranked.some((entry) => entry.status !== "working")
      : ranked.length > 0;
    if (!holdsDimmedRow) continue;
    const newest = Math.max(
      ...[...list.threads.map((entry) => entry.thread), ...list.finished].map(lastActivityMs),
    );
    hidden.push({
      key: parentKey,
      parent,
      sortKey: activeThreadSortKey({ createdAt: new Date(newest).toISOString() }),
    });
  }

  const activeKeys = activeThreads
    .filter((thread) => !shownAboveKeys.has(keyOf(thread)))
    .map((thread) => ({ key: keyOf(thread), sortKey: rowSortKey(thread) }));
  const hiddenParents: HiddenParentRow<T>[] = hidden
    .toSorted((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0))
    .map((entry) => ({
      key: entry.key,
      parent: entry.parent,
      beforeKey: activeKeys.find((row) => row.sortKey > entry.sortKey)?.key ?? null,
    }));

  return {
    ...partition,
    activeThreads,
    workingThreads,
    forkHierarchy: {
      enabled: true,
      hiddenThreads: nestedThreads,
      nestedByParentKey,
      hiddenParents,
      unlistedChildKeys: unlistedChildKeys.size === 0 ? NO_KEYS : unlistedChildKeys,
    },
  };
}

/**
 * Inbox mode's list: the threads isInboxLane keeps out are gone from Active, Working and Snoozed,
 * for Running to list. Settled keeps them, and search still finds them.
 */
function withoutInboxLanes<T extends HybridThread, P extends SidebarPartitionLists<T>>(
  partition: P & SidebarPartitionLists<T>,
  options: HybridThreadsOptions<T>,
): P & { readonly forkHierarchy: SidebarHierarchyView<T> } {
  const isLane = (thread: T) => isInboxLane(thread, options.placementOverrides);
  const isListed = (thread: T) => !isLane(thread);
  const lanes = [
    ...partition.activeThreads,
    ...partition.workingThreads,
    ...partition.snoozedThreads,
    ...options.unlistedChildren,
  ].filter(isLane);
  return {
    ...partition,
    activeThreads: [...partition.activeThreads, ...options.unlistedChildren].filter(isListed),
    workingThreads: partition.workingThreads.filter(isListed),
    snoozedThreads: partition.snoozedThreads.filter(isListed),
    searchableThreads: [...(partition.searchableThreads ?? []), ...options.unlistedChildren],
    forkHierarchy: { ...disabledSidebarHierarchy<T>(), enabled: true, hiddenThreads: lanes },
  };
}

/**
 * Workstreams' list: each effort's threads nest under its row, and a bot's thread that nothing
 * lists as its parent leaves the list, as the overview has it under Unlinked. Search finds both.
 */
function nestWorkstreams<T extends HybridThread, P extends SidebarPartitionLists<T>>(
  partition: P & SidebarPartitionLists<T>,
  options: HybridThreadsOptions<T>,
): P & { readonly forkHierarchy: SidebarHierarchyView<T> } {
  const isLane = (thread: T) =>
    isWorkstreamLane(thread, options.placementOverrides, options.launcherEdges);
  const nested = nestThreads<T, P>(partition, options, isLane);
  const isListed = (thread: T) => !isLane(thread);
  return {
    ...nested,
    activeThreads: nested.activeThreads.filter(isListed),
    workingThreads: nested.workingThreads.filter(isListed),
    snoozedThreads: nested.snoozedThreads.filter(isListed),
    searchableThreads: [...(partition.searchableThreads ?? []), ...options.unlistedChildren],
    forkHierarchy: {
      ...nested.forkHierarchy,
      hiddenThreads: [
        ...nested.forkHierarchy.hiddenThreads,
        ...[...nested.activeThreads, ...nested.workingThreads, ...nested.snoozedThreads].filter(
          isLane,
        ),
      ],
    },
  };
}

/** The parent a nested child sits under, and how; null when it is not nested. */
export function findNestedParent<T extends HybridThread>(
  view: SidebarHierarchyView<T>,
  childKey: string | null,
): NestedChildThreads<T> | null {
  if (childKey === null) return null;
  const isChild = (thread: T) => sidebarThreadKey(thread) === childKey;
  for (const nested of view.nestedByParentKey.values()) {
    if (nested.threads.some(isChild) || nested.finished.some(isChild)) return nested;
  }
  return null;
}

/**
 * The key the sidebar lists for the open thread: an open nested lane has no row, so its parent
 * stands in, which keeps that parent's row visible in a collapsed shelf or folder preview.
 */
export function resolveListedRouteKey<T extends HybridThread>(
  view: SidebarHierarchyView<T>,
  routeRowThreadKey: string | null,
): string | null {
  const nested = findNestedParent(view, routeRowThreadKey);
  return nested?.placement === "row" ? nested.parentKey : routeRowThreadKey;
}

/**
 * Prev/next from `currentKey` through `rowKeys`. An open nested lane has no row, so it steps as if
 * it sat right under its parent's row, or where its hidden parent's dimmed row sits even when a
 * shelf also lists the parent (before `beforeKey`, or, when that is null or in a collapsed folder,
 * after the active rows, the last `rowsAfterActive` keys being past them).
 */
export function adjacentRowKey<T extends HybridThread>(input: {
  readonly rowKeys: readonly string[];
  readonly hierarchy: SidebarHierarchyView<T>;
  readonly currentKey: string | null;
  readonly direction: "previous" | "next";
  readonly rowsAfterActive: number;
}): string | null {
  const { rowKeys, currentKey, direction } = input;
  const parentKey =
    currentKey === null || rowKeys.includes(currentKey)
      ? null
      : (findNestedParent(input.hierarchy, currentKey)?.parentKey ?? null);
  if (parentKey === null) {
    return resolveAdjacentThreadId({ threadIds: rowKeys, currentThreadId: currentKey, direction });
  }
  const dimmed = input.hierarchy.hiddenParents.find((row) => row.key === parentKey);
  const beforeIndex = dimmed?.beforeKey ? rowKeys.indexOf(dimmed.beforeKey) : -1;
  const slot =
    dimmed === undefined
      ? rowKeys.indexOf(parentKey) + 1 || -1
      : beforeIndex >= 0
        ? beforeIndex
        : rowKeys.length - input.rowsAfterActive;
  if (slot < 0) return null;
  return (direction === "next" ? rowKeys[slot] : rowKeys[slot - 1]) ?? null;
}

/**
 * Live tasks delegated from a thread the sidebar lists: from a linked environment's thread
 * (`delegatedFrom`), or with `delegate_task`. Upstream shows them only inside their parent; the
 * fork nests them under it in the list.
 * `delegatedUnderParent` holds upstream's `threadKey`s, not the sidebar's row keys.
 */
export function selectUnlistedChildren<T extends EnvironmentThreadShell>(
  threads: readonly T[],
  delegatedUnderParent: ReadonlySet<string>,
  now: string,
): readonly T[] {
  const isUnderParent = (thread: T) =>
    delegatedUnderParent.has(
      threadKey({ environmentId: thread.environmentId, threadId: thread.id }),
    );
  return threads.filter(
    (thread) =>
      thread.deletedAt === null &&
      (isDelegatedTaskThread(thread) ||
        (isListedThreadLineage(thread.lineage) && isUnderParent(thread))) &&
      isLiveThread(thread, now),
  );
}
