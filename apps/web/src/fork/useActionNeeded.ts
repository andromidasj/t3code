import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { useNowMinute } from "~/hooks/useNowMinute";

import {
  buildActionNeeded,
  type ActionNeededRow,
  type ActionNeededThread,
} from "./actionNeeded.logic";
import { useForkSettings } from "./forkSettings";
import { isInboxMode } from "./inboxView";
import { findNestedParent } from "./hybridThreads.logic";
import { sidebarThreadKey, type SidebarHierarchyView } from "./sidebarHierarchy";
import type { LauncherEdges } from "./sidebarLineage";
import type { SidebarSpace } from "./spaces.logic";
import type { ForkNestedThreads } from "./useNestedThreads";
import type { ForkSidebarSpaces } from "./useSidebarSpaces";

export interface ForkActionNeeded<T extends ActionNeededThread> {
  readonly rows: ReadonlyArray<ActionNeededRow<T>>;
  readonly spaceById: ReadonlyMap<string, SidebarSpace>;
  readonly open: (row: ActionNeededRow<T>) => void;
}

/**
 * The Action needed strip's rows, and its click: switch to the thread's Space if it is in
 * another one, open its parent row or tile drawer, and open the thread.
 */
export function useForkActionNeeded<T extends ActionNeededThread>(input: {
  readonly threads: readonly T[];
  readonly unlistedChildKeys: ReadonlySet<string>;
  readonly hierarchy: SidebarHierarchyView<T>;
  readonly nested: ForkNestedThreads;
  /** Thread rows the list renders. */
  readonly renderedRowKeys: readonly string[];
  readonly spaces: ForkSidebarSpaces;
  /** The open thread itself. */
  readonly routeThreadKey: string | null;
  readonly launcherEdges?: LauncherEdges;
  readonly onNavigate: (ref: ScopedThreadRef) => void;
}): ForkActionNeeded<T> {
  const settings = useForkSettings();
  const { threadPlacementOverrides } = settings;
  const nowMinute = useNowMinute();
  const { hierarchy, nested, spaces, routeThreadKey } = input;
  const view = spaces.view;

  // Where threads are the inbox, a waiting lane is in the list and another Space has its dot.
  if (!hierarchy.enabled || view?.shownSpace.threadsInbox === true) {
    return { rows: [], spaceById: new Map(), open: () => undefined };
  }
  const visibleKeys = new Set([
    ...input.renderedRowKeys,
    ...nested.visibleChildKeys,
    ...spaces.gridThreadKeys,
  ]);
  const rows = buildActionNeeded({
    threads: input.threads,
    unlistedChildKeys: input.unlistedChildKeys,
    visibleKeys,
    routeThreadKey,
    now: `${nowMinute}:00.000Z`,
    placementOverrides: threadPlacementOverrides,
    ...(input.launcherEdges ? { launcherEdges: input.launcherEdges } : {}),
    spaces:
      view === null
        ? null
        : { shownSpaceId: view.shownSpace.id, spaceIdsByThreadKey: view.spaceIdsByThreadKey },
  });
  return {
    // Inbox mode lists the shown Space's under Needs you.
    rows: isInboxMode(settings) ? rows.filter((row) => row.spaceId !== null) : rows,
    spaceById: new Map(view?.resolved.spaces.map((space) => [space.id, space]) ?? []),
    open: (row) => {
      const ref = scopeThreadRef(row.thread.environmentId, row.thread.id);
      if (row.spaceId !== null) {
        // The other Space's nesting is not known yet: open the parent's row there, and the
        // open thread opens its tile drawer by itself.
        if (row.parent !== null) nested.reveal(sidebarThreadKey(row.parent));
        spaces.openThreadInSpace(ref, row.spaceId);
        return;
      }
      const parent = findNestedParent(hierarchy, row.key);
      if (parent !== null) nested.reveal(parent.parentKey);
      input.onNavigate(ref);
    },
  };
}
