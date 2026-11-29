import { useEffect, useSyncExternalStore } from "react";

import { findNestedParent } from "./hybridThreads.logic";
import {
  sidebarThreadKey,
  type NestedChildThreads,
  type SidebarHierarchyThread,
  type SidebarHierarchyView,
} from "./sidebarHierarchy";

/**
 * Which parents show their active children. Kept for the app session, outside React, so a
 * Settings round trip that remounts the sidebar keeps what the user opened.
 */
export interface NestedThreadsState {
  /** Rows the user opened. */
  readonly expandedRows: ReadonlySet<string>;
  /** The open thread whose parent row the user closed; it does not reopen for that thread. */
  readonly rowClosedForRoute: string | null;
  /** The grid tile whose drawer the user opened (null: closed), and the open thread then. */
  readonly tile: { readonly key: string | null; readonly routeKey: string | null } | null;
}

const INITIAL_STATE: NestedThreadsState = {
  expandedRows: new Set(),
  rowClosedForRoute: null,
  tile: null,
};

let state = INITIAL_STATE;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const setState = (next: NestedThreadsState) => {
  if (next === state) return;
  state = next;
  for (const listener of listeners) listener();
};
const getState = () => state;

/** Test seam: forgets every opened row and tile. */
export function resetNestedThreadsState(): void {
  setState(INITIAL_STATE);
}

/** Whether a row parent shows its children: opened by the user, or holding the open thread. */
function isRowExpanded(
  current: NestedThreadsState,
  parentKey: string,
  routeParentKey: string | null,
  routeThreadKey: string | null,
): boolean {
  return (
    current.expandedRows.has(parentKey) ||
    (routeParentKey === parentKey && current.rowClosedForRoute !== routeThreadKey)
  );
}

/**
 * The grid tile whose drawer is open. Opening a child of a tile opens that tile's drawer until
 * the user picks another tile or closes it; a tile with no active children shows none.
 */
function resolveOpenTile(
  current: NestedThreadsState,
  nestedByParentKey: ReadonlyMap<string, NestedChildThreads<unknown>>,
  routeTileKey: string | null,
  routeThreadKey: string | null,
): string | null {
  const hasChildren = (key: string | null) =>
    key !== null && nestedByParentKey.get(key)?.placement === "tile";
  if (routeTileKey !== null && (current.tile === null || current.tile.routeKey !== routeThreadKey))
    return routeTileKey;
  const key = current.tile?.key ?? null;
  return hasChildren(key) ? key : null;
}

export interface ForkNestedThreads {
  readonly isRowExpanded: (parentKey: string) => boolean;
  readonly toggleRow: (parentKey: string) => void;
  /** The grid tile whose children show in the drawer under the grid. */
  readonly openTileKey: string | null;
  readonly toggleTile: (parentKey: string) => void;
  /** Opens the parent row or tile a child nests under, so it shows. */
  readonly reveal: (parentKey: string) => void;
  /** Children the sidebar shows right now: under an open, listed row or in the tile drawer. */
  readonly visibleChildKeys: ReadonlySet<string>;
}

export function useForkNestedThreads<T extends SidebarHierarchyThread>(input: {
  readonly hierarchy: SidebarHierarchyView<T>;
  /** The open thread itself, not the row standing in for it. */
  readonly routeThreadKey: string | null;
  /** The thread rows the list renders, so children of a row hidden in a closed shelf do not count. */
  readonly renderedRowKeys: readonly string[];
}): ForkNestedThreads {
  const current = useSyncExternalStore(subscribe, getState, getState);
  const { hierarchy, routeThreadKey } = input;
  const nestedByParentKey = hierarchy.nestedByParentKey;
  const routeParent = findNestedParent(hierarchy, routeThreadKey);
  const routeRowParent = routeParent?.placement === "row" ? routeParent.parentKey : null;
  const routeTileParent = routeParent?.placement === "tile" ? routeParent.parentKey : null;
  const expanded = (parentKey: string) =>
    isRowExpanded(current, parentKey, routeRowParent, routeThreadKey);
  const openTileKey = resolveOpenTile(current, nestedByParentKey, routeTileParent, routeThreadKey);

  const staleTile = current.tile?.key != null && !nestedByParentKey.has(current.tile.key);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the tile drawer for good once every child of its tile finished, so a later run does not reopen it unasked
  useEffect(() => {
    if (!staleTile) return;
    const latest = getState();
    setState({ ...latest, tile: { key: null, routeKey: latest.tile?.routeKey ?? null } });
  }, [staleTile]);

  const rendered = new Set(input.renderedRowKeys);
  const visibleChildKeys = new Set<string>();
  for (const nested of nestedByParentKey.values()) {
    const shown =
      nested.placement === "row"
        ? rendered.has(nested.parentKey) && expanded(nested.parentKey)
        : openTileKey === nested.parentKey;
    if (!shown) continue;
    for (const thread of nested.threads) visibleChildKeys.add(sidebarThreadKey(thread));
  }

  return {
    isRowExpanded: expanded,
    toggleRow: (parentKey) => {
      const next = new Set(current.expandedRows);
      if (expanded(parentKey)) {
        next.delete(parentKey);
        setState({
          ...current,
          expandedRows: next,
          rowClosedForRoute: routeRowParent === parentKey ? routeThreadKey : null,
        });
      } else {
        next.add(parentKey);
        setState({ ...current, expandedRows: next, rowClosedForRoute: null });
      }
    },
    openTileKey,
    toggleTile: (parentKey) =>
      setState({
        ...current,
        tile: { key: openTileKey === parentKey ? null : parentKey, routeKey: routeThreadKey },
      }),
    reveal: (parentKey) => {
      const placement = nestedByParentKey.get(parentKey)?.placement;
      if (placement === "tile") {
        // Stamped with no route, so the tile wins over whatever thread opens next.
        setState({ ...current, tile: { key: parentKey, routeKey: null } });
        return;
      }
      if (current.expandedRows.has(parentKey)) return;
      setState({
        ...current,
        expandedRows: new Set([...current.expandedRows, parentKey]),
        rowClosedForRoute: null,
      });
    },
    visibleChildKeys,
  };
}
