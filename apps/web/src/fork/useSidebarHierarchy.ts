import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  sortInboxThreadsByReturn,
  sortWorkingThreadsBySend,
} from "@t3tools/client-runtime/state/thread-inbox";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import { useState } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";

import { isLiveThread } from "./liveThreads.logic";
import {
  isInboxLane,
  sidebarThreadKey,
  type SidebarHierarchyThread,
  type SidebarPartitionLists,
} from "./sidebarHierarchy";
import { isDelegatedTaskThread } from "./sidebarLineage";
import type { SpaceThreadsInbox } from "./spacesView.logic";
import { useAsksKnown } from "./threadAskStore";
import { byCheckDay, onlyWatches } from "./threadWaits.logic";
import { threadsInboxLists, type HeldRow, type ThreadsInboxLists } from "./threadsInbox.logic";

export interface ForkSidebarHierarchyInput<T> {
  /** Every loaded thread. */
  readonly lineageThreads: readonly T[];
  /** Live tasks delegated from a listed thread, which upstream lists nowhere. */
  readonly unlistedChildren: readonly T[];
  /** What needs the user in the shown Space. */
  readonly inbox: SpaceThreadsInbox;
  /** The open thread, whose row keeps its place there while it stays open. */
  readonly openThreadKey: string | null;
}

/**
 * Upstream's lists as a Space takes them: what works is under Working,
 * whatever its group or pin, and no group lists before the ungrouped threads. A pinned thread at
 * work stays among the pins too, for its group's place.
 */
export function threadsInboxPartition<
  T extends EnvironmentThreadShell,
  P extends SidebarPartitionLists<T> & {
    readonly visibleThreads: readonly T[];
    readonly inboxReturnAt: (thread: T) => number | undefined;
    readonly isWorking: (thread: T) => boolean;
  },
>(partition: P): P {
  const { pinnedThreads, activeThreads, workingThreads } = partition;
  // Checks it watches are something to wait for (threadWaits), not work.
  const isWorking = (thread: T) => partition.isWorking(thread) && !onlyWatches(thread);
  return {
    ...partition,
    activeThreads: sortInboxThreadsByReturn(
      [
        ...activeThreads.filter((thread) => !isWorking(thread)),
        ...workingThreads.filter(onlyWatches),
      ],
      partition.inboxReturnAt,
      partition.visibleThreads,
    ),
    workingThreads: sortWorkingThreadsBySend([
      ...workingThreads.filter((thread) => !onlyWatches(thread)),
      ...pinnedThreads.filter(isWorking),
      ...activeThreads.filter(isWorking),
    ]),
  };
}

/** The shown Space's lists, the open thread's row held where it was. */
function useThreadsInboxLists<T extends SidebarHierarchyThread>(
  inbox: SpaceThreadsInbox,
  lists: SidebarPartitionLists<T>,
  lanes: readonly T[],
  openThreadKey: string | null,
): ThreadsInboxLists<T> {
  const [held, setHeld] = useState<HeldRow | null>(null);
  // Until its asks are read it has no place to keep: they may lift it.
  const asksKnown = useAsksKnown(openThreadKey);
  const listed = [...lists.pinnedThreads, ...lists.activeThreads];
  const waitsOf = (thread: T) => inbox.waits.get(sidebarThreadKey(thread));
  const arranged = threadsInboxLists({
    pinned: lists.pinnedThreads,
    active: lists.activeThreads,
    waiting: listed
      .flatMap((thread) => {
        const found = waitsOf(thread);
        return found?.past === false && !lists.workingThreads.includes(thread)
          ? [{ thread, first: found.waits[0] }]
          : [];
      })
      .toSorted((a, b) => byCheckDay(a.first, b.first))
      .map(({ thread }) => thread),
    working: [
      ...new Set([
        ...lists.workingThreads,
        ...listed.filter((thread) => inbox.waitingKeys.has(sidebarThreadKey(thread))),
      ]),
    ],
    hidden: lanes.filter((thread) => inbox.laneKeys.has(sidebarThreadKey(thread))),
    needs: inbox.needs,
    openKey: openThreadKey,
    held,
  });
  // Settled, snoozed or not listed: it takes its place anew once it is back.
  const keeps = asksKnown ? arranged.held : null;
  if (keeps !== held) setHeld(keeps);
  return arranged;
}

/**
 * The sidebar's partition without the threads isInboxLane keeps out, except those that need the
 * user or are open. Settled keeps them, and search still finds them.
 */
export function useForkSidebarHierarchy<
  T extends SidebarHierarchyThread,
  P extends SidebarPartitionLists<T>,
>(
  partition: P & SidebarPartitionLists<T>,
  input: ForkSidebarHierarchyInput<T>,
): P & {
  readonly forkHiddenThreads: readonly T[];
  /** Those that wait for someone else, until the day to check on it. */
  readonly forkWaitingThreads: readonly T[];
} {
  const { inbox, lineageThreads, unlistedChildren } = input;
  const isListed = (thread: T) => !isInboxLane(thread, inbox.readByUser);
  const shown = {
    ...partition,
    // A pin lifts its whole group, whose bots' own threads stay out of the list all the same.
    pinnedThreads: partition.pinnedThreads.filter(isListed),
    activeThreads: [...partition.activeThreads, ...unlistedChildren].filter(isListed),
    workingThreads: partition.workingThreads.filter(isListed),
    snoozedThreads: partition.snoozedThreads.filter(isListed),
    searchableThreads: [...(partition.searchableThreads ?? []), ...unlistedChildren],
  };
  const listed = new Set(
    [...shown.pinnedThreads, ...shown.activeThreads, ...shown.workingThreads].map(sidebarThreadKey),
  );
  const lists = useThreadsInboxLists<T>(
    inbox,
    shown,
    lineageThreads.filter((thread) => !listed.has(sidebarThreadKey(thread))),
    input.openThreadKey,
  );
  return {
    ...shown,
    pinnedThreads: lists.pinned,
    activeThreads: lists.listed,
    workingThreads: lists.working,
    forkWaitingThreads: lists.waiting,
    forkHiddenThreads: [
      ...partition.activeThreads,
      ...partition.workingThreads,
      ...partition.snoozedThreads,
      ...unlistedChildren,
    ].filter((thread) => !isListed(thread)),
  };
}

/**
 * Live tasks delegated from a thread the sidebar lists: from a linked environment's thread
 * (`delegatedFrom`), or with `delegate_task`. Upstream shows them only inside their parent; here
 * one is a thread like any other. `delegatedUnderParent` holds upstream's `threadKey`s, not the
 * sidebar's row keys.
 */
function selectUnlistedChildren<T extends EnvironmentThreadShell>(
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

export function useForkUnlistedChildren<T extends EnvironmentThreadShell>(
  threads: readonly T[],
  delegatedUnderParent: ReadonlySet<string>,
): readonly T[] {
  return selectUnlistedChildren(threads, delegatedUnderParent, `${useNowMinute()}:00.000Z`);
}

/**
 * The open thread's own row when the fork lists it (a delegated task upstream shows only inside
 * its parent); null leaves upstream's listed ancestor in charge.
 */
export function forkRouteRowThreadKey(
  routeThreadKey: string | null,
  unlistedChildren: readonly SidebarHierarchyThread[],
): string | null {
  if (routeThreadKey === null) return null;
  return unlistedChildren.some((thread) => sidebarThreadKey(thread) === routeThreadKey)
    ? routeThreadKey
    : null;
}
