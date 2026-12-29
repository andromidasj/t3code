import * as Schema from "effect/Schema";
import { useEffect, useSyncExternalStore } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";

import { findNestedParent } from "./hybridThreads.logic";
import {
  sidebarThreadKey,
  type NestedChildThreads,
  type SidebarHierarchyThread,
  type SidebarHierarchyView,
} from "./sidebarHierarchy";
import { useWorkstreamsMode } from "./workstreamsMode";

const COLLAPSED_PARENTS_KEY = "t3code:fork:sidebar-collapsed-parents";
const OPEN_FINISHED_KEY = "t3code:fork:sidebar-open-finished";
/** Workstreams folds every effort until it is opened, so it keeps the open ones instead. */
const OPEN_WORKSTREAMS_KEY = "t3code:fork:r2:open-streams";
const ParentKeys = Schema.Array(Schema.String);
const NO_KEYS: readonly string[] = [];

// Other Spaces' and scopes' parents are not in view, so saved keys are capped, not pruned.
const MAX_SAVED_PARENT_KEYS = 200;

/** Saves (newest last) or forgets one parent's key, keeping only the newest keys. */
export function savedParentKeys(
  keys: readonly string[],
  parentKey: string,
  saved: boolean,
): string[] {
  const rest = keys.filter((key) => key !== parentKey);
  return saved ? [...rest, parentKey].slice(-MAX_SAVED_PARENT_KEYS) : rest;
}

/**
 * What follows the open thread, kept for the app session outside React so a Settings round trip
 * that remounts the sidebar keeps it.
 */
export interface NestedThreadsState {
  /** The open thread whose parent row the user collapsed; it does not reopen for that thread. */
  readonly rowClosedForRoute: string | null;
  /** The open thread whose finished toggle the user closed; likewise. */
  readonly finishedClosedForRoute: string | null;
  /** The grid tile whose drawer the user opened (null: closed), and the open thread then. */
  readonly tile: { readonly key: string | null; readonly routeKey: string | null } | null;
}

const INITIAL_STATE: NestedThreadsState = {
  rowClosedForRoute: null,
  finishedClosedForRoute: null,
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

/** Test seam: forgets the session's route and tile state. */
export function resetNestedThreadsState(): void {
  setState(INITIAL_STATE);
}

/**
 * The grid tile whose drawer is open. Opening a child of a tile opens that tile's drawer until
 * the user picks another tile or closes it; a tile with no children shows none.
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
  /** Whether a row parent shows its children: unless collapsed, or holding the open thread. */
  readonly isRowExpanded: (parentKey: string) => boolean;
  readonly toggleRow: (parentKey: string) => void;
  /** Whether a parent's "N finished" toggle is open: opened, or holding the open thread. */
  readonly isFinishedExpanded: (parentKey: string) => boolean;
  readonly toggleFinished: (parentKey: string) => void;
  /** The grid tile whose children show in the drawer under the grid. */
  readonly openTileKey: string | null;
  readonly toggleTile: (parentKey: string) => void;
  /** Opens the parent row or tile a child nests under, so it shows. */
  readonly reveal: (parentKey: string) => void;
  /** Children the sidebar shows right now: under an open, listed row or in the tile drawer. */
  readonly visibleChildKeys: ReadonlySet<string>;
}

/**
 * Whether a row parent shows its children. With the row's toggle hidden by the layout, a regular
 * row parent has no way to reopen, so it stays expanded; hidden parents and tiles keep theirs.
 */
export function resolveRowExpanded<T>(input: {
  readonly parentKey: string;
  readonly collapsed: Pick<ReadonlySet<string>, "has">;
  readonly routeRowParent: string | null;
  readonly routeClosedByUser: boolean;
  readonly rowToggleHidden: boolean;
  readonly hierarchy: Pick<SidebarHierarchyView<T>, "nestedByParentKey" | "hiddenParents">;
}): boolean {
  const { parentKey, hierarchy } = input;
  if (
    input.rowToggleHidden &&
    hierarchy.nestedByParentKey.get(parentKey)?.placement === "row" &&
    !hierarchy.hiddenParents.some((row) => row.key === parentKey)
  ) {
    return true;
  }
  return (
    !input.collapsed.has(parentKey) ||
    (input.routeRowParent === parentKey && !input.routeClosedByUser)
  );
}

/** The children the sidebar shows: under rendered, expanded row parents and the open tile. */
export function collectVisibleChildKeys<T extends SidebarHierarchyThread>(input: {
  readonly nestedByParentKey: ReadonlyMap<string, NestedChildThreads<T>>;
  readonly renderedRowKeys: readonly string[];
  readonly expanded: (parentKey: string) => boolean;
  readonly finishedExpanded: (parentKey: string) => boolean;
  readonly openTileKey: string | null;
}): Set<string> {
  const rendered = new Set(input.renderedRowKeys);
  const visibleChildKeys = new Set<string>();
  for (const nested of input.nestedByParentKey.values()) {
    const shown =
      nested.placement === "row"
        ? rendered.has(nested.parentKey) && input.expanded(nested.parentKey)
        : input.openTileKey === nested.parentKey;
    if (!shown) continue;
    const children = input.finishedExpanded(nested.parentKey)
      ? [...nested.threads, ...nested.finished]
      : nested.threads;
    for (const thread of children) visibleChildKeys.add(sidebarThreadKey(thread));
  }
  return visibleChildKeys;
}

export function useForkNestedThreads<T extends SidebarHierarchyThread>(input: {
  readonly hierarchy: SidebarHierarchyView<T>;
  /** The open thread itself, not the row standing in for it. */
  readonly routeThreadKey: string | null;
  /** The parent rows the list renders, so children of a row hidden in a closed shelf do not count. */
  readonly renderedRowKeys: readonly string[];
  /** The layout hides the Running subagents toggle, so regular row parents stay expanded. */
  readonly rowToggleHidden?: boolean;
}): ForkNestedThreads {
  const current = useSyncExternalStore(subscribe, getState, getState);
  const [collapsedList, setCollapsed] = useLocalStorage(COLLAPSED_PARENTS_KEY, NO_KEYS, ParentKeys);
  const [openFinishedList, setOpenFinished] = useLocalStorage(
    OPEN_FINISHED_KEY,
    NO_KEYS,
    ParentKeys,
  );
  const [openStreamList, setOpenStreams] = useLocalStorage(
    OPEN_WORKSTREAMS_KEY,
    NO_KEYS,
    ParentKeys,
  );
  const workstreams = useWorkstreamsMode();
  const openStreams = new Set(openStreamList);
  const collapsed: Pick<ReadonlySet<string>, "has"> = workstreams
    ? { has: (key: string) => !openStreams.has(key) }
    : new Set(collapsedList);
  const saveCollapsed = (parentKey: string, next: boolean) =>
    workstreams
      ? setOpenStreams((keys) => savedParentKeys(keys, parentKey, !next))
      : setCollapsed((keys) => savedParentKeys(keys, parentKey, next));
  const openFinished = new Set(openFinishedList);
  const { hierarchy, routeThreadKey } = input;
  const nestedByParentKey = hierarchy.nestedByParentKey;
  const routeParent = findNestedParent(hierarchy, routeThreadKey);
  const routeRowParent = routeParent?.placement === "row" ? routeParent.parentKey : null;
  const routeTileParent = routeParent?.placement === "tile" ? routeParent.parentKey : null;
  const routeFinishedParent =
    routeParent?.finished.some((thread) => sidebarThreadKey(thread) === routeThreadKey) === true
      ? routeParent.parentKey
      : null;
  const expanded = (parentKey: string) =>
    resolveRowExpanded({
      parentKey,
      collapsed,
      routeRowParent,
      routeClosedByUser: current.rowClosedForRoute === routeThreadKey,
      rowToggleHidden: input.rowToggleHidden ?? false,
      hierarchy,
    });
  const finishedExpanded = (parentKey: string) =>
    openFinished.has(parentKey) ||
    (routeFinishedParent === parentKey && current.finishedClosedForRoute !== routeThreadKey);
  const openTileKey = resolveOpenTile(current, nestedByParentKey, routeTileParent, routeThreadKey);

  const staleTile = current.tile?.key != null && !nestedByParentKey.has(current.tile.key);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the tile drawer for good once every child of its tile is settled, so a later run does not reopen it unasked
  useEffect(() => {
    if (!staleTile) return;
    const latest = getState();
    setState({ ...latest, tile: { key: null, routeKey: latest.tile?.routeKey ?? null } });
  }, [staleTile]);

  const visibleChildKeys = collectVisibleChildKeys({
    nestedByParentKey,
    renderedRowKeys: input.renderedRowKeys,
    expanded,
    finishedExpanded,
    openTileKey,
  });

  return {
    isRowExpanded: expanded,
    toggleRow: (parentKey) => {
      if (expanded(parentKey)) {
        saveCollapsed(parentKey, true);
        setState({
          ...current,
          rowClosedForRoute: routeRowParent === parentKey ? routeThreadKey : null,
        });
      } else {
        saveCollapsed(parentKey, false);
        setState({ ...current, rowClosedForRoute: null });
      }
    },
    isFinishedExpanded: finishedExpanded,
    toggleFinished: (parentKey) => {
      if (finishedExpanded(parentKey)) {
        setOpenFinished((keys) => savedParentKeys(keys, parentKey, false));
        setState({
          ...current,
          finishedClosedForRoute: routeFinishedParent === parentKey ? routeThreadKey : null,
        });
      } else {
        setOpenFinished((keys) => savedParentKeys(keys, parentKey, true));
        setState({ ...current, finishedClosedForRoute: null });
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
      if (collapsed.has(parentKey)) saveCollapsed(parentKey, false);
      if (current.rowClosedForRoute !== null) setState({ ...current, rowClosedForRoute: null });
    },
    visibleChildKeys,
  };
}
