import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";

import {
  sidebarThreadKey,
  type SidebarHierarchyThread,
  type SidebarHierarchyView,
  type SidebarPartitionLists,
} from "./sidebarHierarchy";
import { isForkListedLineage } from "./sidebarLineage";

/**
 * Listed in the sidebar's Pinned, Active or Working, or as a `delegate_task` lane: not archived,
 * settled or snoozed.
 */
export function isLiveThread(thread: EnvironmentThreadShell, now: string): boolean {
  return isForkListedLineage(thread) && isUnparked(thread, now);
}

const isUnparked = (thread: EnvironmentThreadShell, now: string) =>
  thread.archivedAt === null &&
  thread.settledOverride !== "settled" &&
  !effectiveSnoozed(thread, { now });

/**
 * A live thread whose conversation can hold an ask: also a workflow's agent, which the sidebar
 * lists only while it needs the user.
 */
export const canHoldAsk = (thread: EnvironmentThreadShell, now: string): boolean =>
  isUnparked(thread, now) &&
  (isForkListedLineage(thread) ||
    (thread.lineage.workflowStep === true && thread.lineage.sideChat !== true));

/**
 * The list without the threads a Space's grid already shows, from every section; search still
 * finds them.
 */
export function withoutThreadsShownAbove<
  T extends SidebarHierarchyThread,
  P extends SidebarPartitionLists<T>,
  V extends SidebarHierarchyView<T>,
>(partition: P & { readonly forkHierarchy: V }, shownKeys: ReadonlySet<string>) {
  if (shownKeys.size === 0) return partition;
  const shown = (thread: T) => shownKeys.has(sidebarThreadKey(thread));
  const hidden: T[] = [];
  const strip = (threads: readonly T[]): readonly T[] => {
    if (!threads.some(shown)) return threads;
    hidden.push(...threads.filter(shown));
    return threads.filter((thread) => !shown(thread));
  };
  const view = partition.forkHierarchy;
  return {
    ...partition,
    pinnedThreads: strip(partition.pinnedThreads),
    activeThreads: strip(partition.activeThreads),
    workingThreads: strip(partition.workingThreads),
    snoozedThreads: strip(partition.snoozedThreads),
    settledThreads: strip(partition.settledThreads),
    forkHierarchy: {
      ...view,
      hiddenThreads: [...view.hiddenThreads, ...hidden],
    },
  };
}
