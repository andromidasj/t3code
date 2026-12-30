import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useState } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";

import { withoutThreadsShownAbove } from "./liveThreads.logic";
import { useForkSettings } from "./forkSettings";
import { applyHybridThreads, selectUnlistedChildren } from "./hybridThreads.logic";
import { isInboxMode } from "./inboxView";
import {
  sidebarThreadKey,
  type SidebarHierarchyThread,
  type SidebarHierarchyView,
  type SidebarPartitionLists,
} from "./sidebarHierarchy";
import {
  resolveLineageScopedThreadKeys,
  type LauncherEdges,
  type LineageThread,
} from "./sidebarLineage";
import type { SpaceThreadsInbox } from "./spacesView.logic";
import {
  heldRow,
  threadsInboxLists,
  type HeldRow,
  type ThreadsInboxLists,
} from "./threadsInbox.logic";

const NO_THREADS: readonly never[] = [];
const NO_KEYS: ReadonlySet<string> = new Set();

export interface ForkSidebarHierarchyInput<T> {
  /** Every loaded thread, so a lane finds its parent through threads the list leaves out. */
  readonly lineageThreads?: readonly T[];
  /** Live tasks delegated from a listed thread, which upstream lists nowhere. */
  readonly unlistedChildren?: readonly T[];
  /** The shown Space's grid tiles, which children nest under. */
  readonly tileParentKeys?: ReadonlySet<string>;
  /** Same-environment launched lanes' launchers. */
  readonly launcherEdges?: LauncherEdges;
  /** What needs the user in the shown Space, when its threads are its inbox. */
  readonly inbox?: SpaceThreadsInbox | null;
  /** The open thread, whose row keeps its place there while it stays open. */
  readonly openThreadKey?: string | null;
}

/** The lists of a Space whose threads are its inbox, the open thread's row held where it was. */
function useThreadsInboxLists<T extends SidebarHierarchyThread>(
  inbox: SpaceThreadsInbox | null,
  lists: SidebarPartitionLists<T>,
  lanes: readonly T[],
  openThreadKey: string | null,
): ThreadsInboxLists<T> | null {
  const [held, setHeld] = useState<HeldRow | null>(null);
  if (inbox === null) {
    if (held !== null) setHeld(null);
    return null;
  }
  const waits = (thread: T) => inbox.waitingKeys.has(sidebarThreadKey(thread));
  const listed = [...lists.pinnedThreads, ...lists.activeThreads];
  const arrange = (row: HeldRow | null) =>
    threadsInboxLists({
      listed: listed.filter((thread) => !waits(thread)),
      working: [...lists.workingThreads, ...listed.filter(waits)],
      hidden: lanes.filter((thread) => inbox.laneKeys.has(sidebarThreadKey(thread))),
      needs: inbox.needs,
      held: row,
      keyOf: sidebarThreadKey,
    });
  const current = held?.key === openThreadKey ? held : null;
  const arranged = arrange(current);
  const place =
    openThreadKey === null ? null : heldRow(arranged, inbox.needs, openThreadKey, sidebarThreadKey);
  // Settled, snoozed or not listed: it takes its place anew once it is back.
  if (place === null) {
    if (held !== null) setHeld(null);
  } else if (current === null) setHeld(place);
  return arranged;
}

/**
 * The sidebar's partition with bots' background lanes nested under the thread that spawned
 * them, or in Inbox mode left to its Running; upstream's when the hierarchy is off. Threads the
 * Space's grid shows leave the list.
 */
export function useForkSidebarHierarchy<
  T extends SidebarHierarchyThread,
  P extends SidebarPartitionLists<T>,
>(
  partition: P & SidebarPartitionLists<T>,
  shownAboveThreadKeys: ReadonlySet<string>,
  input: ForkSidebarHierarchyInput<T> = {},
): P & { readonly forkHierarchy: SidebarHierarchyView<T> } {
  const settings = useForkSettings();
  const { sidebarHierarchyEnabled, threadPlacementOverrides } = settings;
  const inbox = input.inbox ?? null;
  const shown = withoutThreadsShownAbove(
    applyHybridThreads<T, P>(partition, {
      enabled: sidebarHierarchyEnabled,
      inboxMode: isInboxMode(settings) || inbox !== null,
      lineageThreads: input.lineageThreads ?? NO_THREADS,
      unlistedChildren: input.unlistedChildren ?? NO_THREADS,
      tileParentKeys: input.tileParentKeys ?? NO_KEYS,
      ...(input.launcherEdges ? { launcherEdges: input.launcherEdges } : {}),
      shownAboveKeys: shownAboveThreadKeys,
      placementOverrides: threadPlacementOverrides,
    }),
    shownAboveThreadKeys,
  );
  const lineageThreads = input.lineageThreads ?? NO_THREADS;
  const listed = new Set(
    [...shown.pinnedThreads, ...shown.activeThreads, ...shown.workingThreads].map(sidebarThreadKey),
  );
  const lists = useThreadsInboxLists<T>(
    inbox,
    shown,
    lineageThreads.filter((thread) => {
      const key = sidebarThreadKey(thread);
      return !listed.has(key) && !shownAboveThreadKeys.has(key);
    }),
    input.openThreadKey ?? null,
  );
  if (lists === null) return shown;
  return {
    ...shown,
    pinnedThreads: [],
    activeThreads: [...lists.needs, ...lists.rest],
    workingThreads: lists.working,
  };
}

/**
 * Live tasks delegated from a listed thread, which the fork nests under their parent, or lists as
 * any other thread in Inbox mode; none while both are off.
 */
export function useForkUnlistedChildren<T extends EnvironmentThreadShell>(
  threads: readonly T[],
  delegatedUnderParent: ReadonlySet<string>,
  /** The shown Space's threads are its inbox. */
  threadsInbox: boolean,
): readonly T[] {
  const settings = useForkSettings();
  const nowMinute = useNowMinute();
  if (!settings.sidebarHierarchyEnabled && !isInboxMode(settings) && !threadsInbox) {
    return NO_THREADS;
  }
  return selectUnlistedChildren(threads, delegatedUnderParent, `${nowMinute}:00.000Z`);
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

/**
 * The threads a project scope lists once delegated lanes and subagents follow their parent's
 * project; null leaves upstream's own project filter in charge.
 */
export function useForkLineageScope(
  threads: ReadonlyArray<LineageThread>,
  scopedProjectKeys: ReadonlySet<string> | null,
  launcherEdges?: LauncherEdges,
): ReadonlySet<string> | null {
  const { sidebarHierarchyEnabled, spacesEnabled } = useForkSettings();
  if (!sidebarHierarchyEnabled && !spacesEnabled) return null;
  return resolveLineageScopedThreadKeys(threads, scopedProjectKeys, launcherEdges);
}
