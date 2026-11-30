import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { isListedThreadLineage } from "@t3tools/contracts";

import { isLiveThread } from "./botDock.logic";
import type { ThreadPlacementOverrides } from "./forkSettings";
import {
  isBackgroundBotThread,
  isScheduledJobsThread,
  isThreadRunning,
  sidebarThreadKey,
  type ActiveChildStatus,
  type NestedChildThreads,
  type SidebarBotDrawerGroup,
  type SidebarHierarchyThread,
  type SidebarHierarchyView,
  type SidebarPartitionLists,
} from "./sidebarHierarchy";
import {
  indexLineageThreads,
  isDelegatedTaskThread,
  lineageAncestorKeys,
  type LauncherEdges,
  type LineageIndex,
} from "./sidebarLineage";

export type HybridThread = SidebarHierarchyThread;

export const SCHEDULED_GROUP_KEY = "fork:bot-group:scheduled";
export const OTHER_GROUP_KEY = "fork:bot-group:other";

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

export interface BackgroundOwner {
  /** The nearest ancestor the sidebar shows as a row or a grid tile. */
  readonly visibleKey: string | null;
  /**
   * What the drawer groups the thread under: the visible ancestor, else the nearest one that is
   * not itself a background lane, else the nearest one known.
   */
  readonly groupKey: string | null;
}

/** Walks the thread's known ancestors nearest first; cycles and missing parents end the walk. */
export function resolveBackgroundOwner<T extends HybridThread>(
  thread: T,
  index: LineageIndex<T>,
  isVisibleParent: (key: string) => boolean,
  isBackground: (thread: T) => boolean,
  launchers?: LauncherEdges,
): BackgroundOwner {
  const ancestors = lineageAncestorKeys(thread, index, launchers);
  const visibleKey = ancestors.find(isVisibleParent) ?? null;
  const groupKey =
    visibleKey ?? ancestors.find((key) => !isBackground(index.get(key)!)) ?? ancestors[0] ?? null;
  return { visibleKey, groupKey };
}

export interface HybridThreadsOptions<T> {
  /** Every loaded thread, to walk lineage through threads the list does not show. */
  readonly lineageThreads: readonly T[];
  /** Live tasks delegated from a listed thread; upstream lists them nowhere. */
  readonly unlistedChildren: readonly T[];
  /** The shown Space's grid tiles, which children can nest under. */
  readonly tileParentKeys: ReadonlySet<string>;
  /** Threads shown above the list (grid tiles, dock main threads), which it leaves out. */
  readonly shownAboveKeys: ReadonlySet<string>;
  readonly botExpanded: boolean;
  readonly collapsedGroupKeys: ReadonlySet<string>;
  readonly routeThreadKey: string | null;
  readonly placementOverrides?: ThreadPlacementOverrides;
  /** Same-environment launched lanes' launchers, a parent where nothing else names one. */
  readonly launcherEdges?: LauncherEdges;
}

/**
 * Splits the background lanes `applySidebarHierarchy` set aside: those running, waiting on the
 * user or failed nest under the nearest ancestor the sidebar shows (a row or a grid tile); the
 * rest, and every lane with no shown ancestor, fill the drawer grouped by the thread they came
 * from, with Scheduled and Other background last. The open thread always stays listed.
 */
export function applyHybridThreads<T extends HybridThread, P extends SidebarPartitionLists<T>>(
  partition: P & { readonly forkHierarchy: SidebarHierarchyView<T> },
  options: HybridThreadsOptions<T>,
): P & { readonly forkHierarchy: SidebarHierarchyView<T> } {
  const view = partition.forkHierarchy;
  if (!view.enabled) return partition;
  const { shownAboveKeys, routeThreadKey } = options;
  const keyOf = sidebarThreadKey;

  const unlistedChildKeys = new Set(options.unlistedChildren.map(keyOf));
  const pool: T[] = [...(view.drawer?.threads ?? [])];
  const pooled = new Set(pool.map(keyOf));
  for (const thread of options.unlistedChildren) {
    if (!pooled.has(keyOf(thread))) pool.push(thread);
  }
  // Running first, as the drawer always listed them; otherwise the list's own order.
  const bots = [...pool.filter(isThreadRunning), ...pool.filter((t) => !isThreadRunning(t))];

  const humanActive = partition.activeThreads.filter((t) => !view.botRowKeys.has(keyOf(t)));
  const rowParentKeys = new Set(
    [...partition.pinnedThreads, ...humanActive, ...partition.workingThreads]
      .map(keyOf)
      .filter((key) => !shownAboveKeys.has(key)),
  );
  const isVisibleParent = (key: string) =>
    rowParentKeys.has(key) || options.tileParentKeys.has(key);
  const index = indexLineageThreads([...options.lineageThreads, ...options.unlistedChildren]);
  const isBackground = (thread: T) =>
    unlistedChildKeys.has(keyOf(thread)) ||
    isBackgroundBotThread(thread, options.placementOverrides);

  const nestedLists = new Map<string, Array<{ thread: T; status: ActiveChildStatus }>>();
  const groupLists = new Map<string, { parent: T | null; threads: T[] }>();
  const scheduled: T[] = [];
  const other: T[] = [];
  for (const thread of bots) {
    if (shownAboveKeys.has(keyOf(thread))) continue;
    const owner = resolveBackgroundOwner(
      thread,
      index,
      isVisibleParent,
      isBackground,
      options.launcherEdges,
    );
    const status = activeChildStatus(thread);
    if (status !== null && owner.visibleKey !== null) {
      const list = nestedLists.get(owner.visibleKey) ?? [];
      list.push({ thread, status });
      nestedLists.set(owner.visibleKey, list);
      continue;
    }
    if (owner.groupKey !== null) {
      const group = groupLists.get(owner.groupKey) ?? {
        parent: index.get(owner.groupKey) ?? null,
        threads: [],
      };
      group.threads.push(thread);
      groupLists.set(owner.groupKey, group);
    } else {
      (isScheduledJobsThread(thread) ? scheduled : other).push(thread);
    }
  }

  const nestedByParentKey = new Map<string, NestedChildThreads<T>>();
  for (const [parentKey, list] of nestedLists) {
    const sorted = list.toSorted((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status]);
    nestedByParentKey.set(parentKey, {
      parentKey,
      placement: rowParentKeys.has(parentKey) ? "row" : "tile",
      threads: sorted.map((entry) => entry.thread),
      status: sorted[0]!.status,
    });
  }

  const isRoute = (thread: T) => routeThreadKey !== null && keyOf(thread) === routeThreadKey;
  const makeGroup = (
    key: string,
    kind: SidebarBotDrawerGroup<T>["kind"],
    parent: T | null,
    threads: readonly T[],
  ): SidebarBotDrawerGroup<T> => {
    const collapsed = options.collapsedGroupKeys.has(key);
    return {
      key,
      kind,
      parent,
      threads,
      listed: threads.filter((thread) => (options.botExpanded && !collapsed) || isRoute(thread)),
      collapsed,
      runningCount: threads.filter(isThreadRunning).length,
    };
  };
  const groups = [
    ...[...groupLists].map(([key, group]) => makeGroup(key, "parent", group.parent, group.threads)),
    ...(scheduled.length > 0 ? [makeGroup(SCHEDULED_GROUP_KEY, "scheduled", null, scheduled)] : []),
    ...(other.length > 0 ? [makeGroup(OTHER_GROUP_KEY, "other", null, other)] : []),
  ];
  const drawerThreads = groups.flatMap((group) => group.threads);
  const listed = groups.flatMap((group) => group.listed);
  const listedKeys = new Set(listed.map(keyOf));

  return {
    ...partition,
    activeThreads: [...humanActive, ...listed],
    forkHierarchy: {
      ...view,
      drawer:
        drawerThreads.length === 0
          ? null
          : {
              threads: drawerThreads,
              listed,
              expanded: options.botExpanded,
              runningCount: drawerThreads.filter(isThreadRunning).length,
              groups,
            },
      botRowKeys: listedKeys,
      // Nested children and closed groups have no list row; search still finds them.
      hiddenThreads: bots.filter((thread) => !listedKeys.has(keyOf(thread))),
      nestedByParentKey,
      unlistedChildKeys,
    },
  };
}

/** The parent a nested child sits under, and how; null when it is not nested. */
export function findNestedParent<T extends HybridThread>(
  view: SidebarHierarchyView<T>,
  childKey: string | null,
): NestedChildThreads<T> | null {
  if (childKey === null) return null;
  for (const nested of view.nestedByParentKey.values()) {
    if (nested.threads.some((thread) => sidebarThreadKey(thread) === childKey)) return nested;
  }
  return null;
}

/** The drawer group holding the thread; null when it is not in the drawer. */
export function findDrawerGroup<T extends HybridThread>(
  view: SidebarHierarchyView<T>,
  threadKey: string,
): SidebarBotDrawerGroup<T> | null {
  return (
    view.drawer?.groups.find((group) =>
      group.threads.some((thread) => sidebarThreadKey(thread) === threadKey),
    ) ?? null
  );
}

/**
 * Live tasks delegated from a thread the sidebar lists: from a linked environment's thread
 * (`delegatedFrom`), or with `delegate_task`. Upstream shows them only inside their parent; the
 * fork nests them under it while active and groups them in the drawer after.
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
