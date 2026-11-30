import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useNowMinute } from "~/hooks/useNowMinute";

import { withoutThreadsShownAbove } from "./botDock.logic";
import { useForkSettings } from "./forkSettings";
import { applyHybridThreads, findDrawerGroup, selectUnlistedChildren } from "./hybridThreads.logic";
import {
  applySidebarHierarchy,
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

const SIDEBAR_BOT_EXPANDED_KEY = "t3code:fork:sidebar-bot-expanded";
const SIDEBAR_BOT_COLLAPSED_GROUPS_KEY = "t3code:fork:sidebar-bot-collapsed-groups";
const CollapsedGroupKeys = Schema.Array(Schema.String);

const NO_THREADS: readonly never[] = [];
const NO_KEYS: ReadonlySet<string> = new Set();
const NO_GROUP_KEYS: readonly string[] = [];

export type ForkSidebarHierarchy<T> = SidebarHierarchyView<T> & {
  readonly toggleBotDrawer: () => void;
  readonly toggleBotGroup: (groupKey: string) => void;
  /** Opens the drawer and the thread's group, if the thread is in the drawer. */
  readonly revealInDrawer: (threadKey: string) => void;
};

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
 * The sidebar's partition with bots' background lanes nested under their parent while active,
 * the rest in the Bot / Background drawer; upstream's when the hierarchy is off.
 * Threads the Bot Dock or the Space's grid shows leave the list.
 */
export function useForkSidebarHierarchy<
  T extends SidebarHierarchyThread,
  P extends SidebarPartitionLists<T>,
>(
  partition: P & SidebarPartitionLists<T>,
  routeThreadKey: string | null,
  shownAboveThreadKeys: ReadonlySet<string>,
  input: ForkSidebarHierarchyInput<T> = {},
): P & { readonly forkHierarchy: ForkSidebarHierarchy<T> } {
  const { sidebarHierarchyEnabled, threadPlacementOverrides } = useForkSettings();
  const [botExpanded, setBotExpanded] = useLocalStorage(
    SIDEBAR_BOT_EXPANDED_KEY,
    false,
    Schema.Boolean,
  );
  const [collapsedGroups, setCollapsedGroups] = useLocalStorage(
    SIDEBAR_BOT_COLLAPSED_GROUPS_KEY,
    NO_GROUP_KEYS,
    CollapsedGroupKeys,
  );
  const hierarchy = applySidebarHierarchy<T, P>(partition, {
    enabled: sidebarHierarchyEnabled,
    botExpanded,
    routeThreadKey,
    placementOverrides: threadPlacementOverrides,
  });
  const result = withoutThreadsShownAbove(
    applyHybridThreads<T, P>(hierarchy, {
      lineageThreads: input.lineageThreads ?? NO_THREADS,
      unlistedChildren: input.unlistedChildren ?? NO_THREADS,
      tileParentKeys: input.tileParentKeys ?? NO_KEYS,
      ...(input.launcherEdges ? { launcherEdges: input.launcherEdges } : {}),
      shownAboveKeys: shownAboveThreadKeys,
      botExpanded,
      collapsedGroupKeys: new Set(collapsedGroups),
      routeThreadKey,
      placementOverrides: threadPlacementOverrides,
    }),
    shownAboveThreadKeys,
  );
  const view = result.forkHierarchy;
  return {
    ...result,
    forkHierarchy: {
      ...view,
      toggleBotDrawer: () => setBotExpanded((value) => !value),
      toggleBotGroup: (groupKey) => {
        // Keeps only groups the drawer still has, so finished parents do not pile up in storage.
        const live = new Set(view.drawer?.groups.map((group) => group.key) ?? []);
        setCollapsedGroups((keys) => {
          const kept = keys.filter((key) => key !== groupKey && live.has(key));
          return keys.includes(groupKey) ? kept : [...kept, groupKey];
        });
      },
      revealInDrawer: (threadKey) => {
        const group = findDrawerGroup(view, threadKey);
        if (group === null) return;
        setBotExpanded(true);
        if (group.collapsed) {
          setCollapsedGroups((keys) => keys.filter((key) => key !== group.key));
        }
      },
    },
  };
}

/**
 * Live tasks delegated from a listed thread, which the fork nests or groups under their parent;
 * none while the hierarchy is off.
 */
export function useForkUnlistedChildren<T extends EnvironmentThreadShell>(
  threads: readonly T[],
  delegatedUnderParent: ReadonlySet<string>,
): readonly T[] {
  const { sidebarHierarchyEnabled } = useForkSettings();
  const nowMinute = useNowMinute();
  if (!sidebarHierarchyEnabled) return NO_THREADS;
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
  const { sidebarHierarchyEnabled, botDockEnabled, spacesEnabled } = useForkSettings();
  if (!sidebarHierarchyEnabled && !botDockEnabled && !spacesEnabled) return null;
  return resolveLineageScopedThreadKeys(threads, scopedProjectKeys, launcherEdges);
}
