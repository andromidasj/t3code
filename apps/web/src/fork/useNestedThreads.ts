import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";

import { findNestedParent } from "./hybridThreads.logic";
import {
  sidebarThreadKey,
  type NestedChildThreads,
  type SidebarHierarchyThread,
  type SidebarHierarchyView,
} from "./sidebarHierarchy";

const COLLAPSED_PARENTS_KEY = "t3code:fork:sidebar-collapsed-parents";
const OPEN_FINISHED_KEY = "t3code:fork:sidebar-open-finished";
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
}

const INITIAL_STATE: NestedThreadsState = {
  rowClosedForRoute: null,
  finishedClosedForRoute: null,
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

/** Test seam: forgets the session's route state. */
export function resetNestedThreadsState(): void {
  setState(INITIAL_STATE);
}

export interface ForkNestedThreads {
  /** Whether a row parent shows its children: unless collapsed, or holding the open thread. */
  readonly isRowExpanded: (parentKey: string) => boolean;
  readonly toggleRow: (parentKey: string) => void;
  /** Whether a parent's "N finished" toggle is open: opened, or holding the open thread. */
  readonly isFinishedExpanded: (parentKey: string) => boolean;
  readonly toggleFinished: (parentKey: string) => void;
  /** Opens the parent row a child nests under, so it shows. */
  readonly reveal: (parentKey: string) => void;
  /** Children the sidebar shows right now: under an open, listed row. */
  readonly visibleChildKeys: ReadonlySet<string>;
}

/**
 * Whether a row parent shows its children. With the row's toggle hidden by the layout, a regular
 * row parent has no way to reopen, so it stays expanded; hidden parents keep theirs.
 */
export function resolveRowExpanded<T>(input: {
  readonly parentKey: string;
  readonly collapsed: ReadonlySet<string>;
  readonly routeRowParent: string | null;
  readonly routeClosedByUser: boolean;
  readonly rowToggleHidden: boolean;
  readonly hierarchy: Pick<SidebarHierarchyView<T>, "nestedByParentKey" | "hiddenParents">;
}): boolean {
  const { parentKey, hierarchy } = input;
  if (
    input.rowToggleHidden &&
    hierarchy.nestedByParentKey.has(parentKey) &&
    !hierarchy.hiddenParents.some((row) => row.key === parentKey)
  ) {
    return true;
  }
  return (
    !input.collapsed.has(parentKey) ||
    (input.routeRowParent === parentKey && !input.routeClosedByUser)
  );
}

/** The children the sidebar shows: under rendered, expanded row parents. */
export function collectVisibleChildKeys<T extends SidebarHierarchyThread>(input: {
  readonly nestedByParentKey: ReadonlyMap<string, NestedChildThreads<T>>;
  readonly renderedRowKeys: readonly string[];
  readonly expanded: (parentKey: string) => boolean;
  readonly finishedExpanded: (parentKey: string) => boolean;
}): Set<string> {
  const rendered = new Set(input.renderedRowKeys);
  const visibleChildKeys = new Set<string>();
  for (const nested of input.nestedByParentKey.values()) {
    if (!rendered.has(nested.parentKey) || !input.expanded(nested.parentKey)) continue;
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
  const collapsed = new Set(collapsedList);
  const openFinished = new Set(openFinishedList);
  const { hierarchy, routeThreadKey } = input;
  const nestedByParentKey = hierarchy.nestedByParentKey;
  const routeParent = findNestedParent(hierarchy, routeThreadKey);
  const routeRowParent = routeParent?.parentKey ?? null;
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
  const visibleChildKeys = collectVisibleChildKeys({
    nestedByParentKey,
    renderedRowKeys: input.renderedRowKeys,
    expanded,
    finishedExpanded,
  });

  return {
    isRowExpanded: expanded,
    toggleRow: (parentKey) => {
      if (expanded(parentKey)) {
        setCollapsed((keys) => savedParentKeys(keys, parentKey, true));
        setState({
          ...current,
          rowClosedForRoute: routeRowParent === parentKey ? routeThreadKey : null,
        });
      } else {
        setCollapsed((keys) => savedParentKeys(keys, parentKey, false));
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
    reveal: (parentKey) => {
      if (collapsed.has(parentKey)) setCollapsed((keys) => savedParentKeys(keys, parentKey, false));
      if (current.rowClosedForRoute !== null) setState({ ...current, rowClosedForRoute: null });
    },
    visibleChildKeys,
  };
}
