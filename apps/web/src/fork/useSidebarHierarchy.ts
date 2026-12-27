import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { useNowMinute } from "~/hooks/useNowMinute";

import { isBlockedUnseen } from "./blockedThread.logic";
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
import { useBlockedThreadRules } from "./useBlockedThreadRules";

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
}

/**
 * The sidebar's partition with bots' background lanes nested under the thread that spawned
 * them, or in Inbox mode left to its Running; upstream's when the hierarchy is off. Threads the
 * Space's grid shows leave the list.
 */
export function useForkSidebarHierarchy<
  T extends EnvironmentThreadShell,
  P extends SidebarPartitionLists<T>,
>(
  partition: P & SidebarPartitionLists<T>,
  shownAboveThreadKeys: ReadonlySet<string>,
  input: ForkSidebarHierarchyInput<T> = {},
): P & { readonly forkHierarchy: SidebarHierarchyView<T> } {
  const settings = useForkSettings();
  const { sidebarHierarchyEnabled, threadPlacementOverrides } = settings;
  const lineageThreads = input.lineageThreads ?? NO_THREADS;
  const blockedRules = useBlockedThreadRules(lineageThreads);
  return withoutThreadsShownAbove(
    applyHybridThreads<T, P>(partition, {
      enabled: sidebarHierarchyEnabled,
      inboxMode: isInboxMode(settings),
      lineageThreads,
      unlistedChildren: input.unlistedChildren ?? NO_THREADS,
      tileParentKeys: input.tileParentKeys ?? NO_KEYS,
      ...(input.launcherEdges ? { launcherEdges: input.launcherEdges } : {}),
      shownAboveKeys: shownAboveThreadKeys,
      placementOverrides: threadPlacementOverrides,
      isBlocked: (thread) => isBlockedUnseen(thread, blockedRules),
    }),
    shownAboveThreadKeys,
  );
}

/**
 * Live tasks delegated from a listed thread, which the fork nests under their parent, or lists as
 * any other thread in Inbox mode; none while both are off.
 */
export function useForkUnlistedChildren<T extends EnvironmentThreadShell>(
  threads: readonly T[],
  delegatedUnderParent: ReadonlySet<string>,
): readonly T[] {
  const settings = useForkSettings();
  const nowMinute = useNowMinute();
  if (!settings.sidebarHierarchyEnabled && !isInboxMode(settings)) return NO_THREADS;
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
