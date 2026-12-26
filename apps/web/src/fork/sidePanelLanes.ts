import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  resolveSideThreadOpenTarget,
  type SideThreadOpenIntent,
} from "@t3tools/client-runtime/side-thread";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import type { SideThreadOpenTarget } from "@t3tools/contracts/settings";

import { canOpenThreadInPanel } from "~/lib/sideChatPane";
import { hostRightPanel, selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";

const MENU_ID = "fork-open-in-side-panel";
export type SidePanelMenuId = typeof MENU_ID;

/** The thread menu's Open in side panel entry for a background lane, handled by the fork. */
export function isSidePanelMenuId(value: string): value is SidePanelMenuId {
  return value === MENU_ID;
}

/**
 * Where a nested lane or another machine's thread link opens: a plain click goes where the Labs
 * setting `openInSidePanelOnClick` says (the panel when on, the main view when off), ⌘/Ctrl or a
 * middle click to the other place, and a menu entry where it names. Without a panel that can show
 * it, everything opens in the main view.
 */
export function forkSidePanelOpenTarget(input: {
  readonly openInSidePanelOnClick: boolean;
  readonly intent: SideThreadOpenIntent;
  readonly panelAvailable: boolean;
}): SideThreadOpenTarget {
  return resolveSideThreadOpenTarget({
    preference: input.openInSidePanelOnClick ? "panel" : "main",
    intent: input.intent,
    panelAvailable: input.panelAvailable,
  });
}

/**
 * The thread whose panel a background lane opens in: the open thread, so the lane shows beside
 * whatever you are looking at; else (no thread open, or the lane itself is open) its parent,
 * which then opens too. Null when neither panel can show it, such as for a lane on an
 * environment this client is not connected to.
 */
export function sidePanelLaneHost(input: {
  readonly laneRef: ScopedThreadRef;
  readonly routeRef: ScopedThreadRef | null;
  readonly parentRef: ScopedThreadRef | null;
  /** The environments connected now; read from the app when absent. */
  readonly connectedEnvironmentIds?: readonly EnvironmentId[] | undefined;
}): { readonly hostRef: ScopedThreadRef; readonly opensParent: boolean } | null {
  const { laneRef, routeRef, parentRef, connectedEnvironmentIds } = input;
  if (canOpenThreadInPanel(laneRef, routeRef, connectedEnvironmentIds)) {
    return { hostRef: routeRef, opensParent: false };
  }
  if (canOpenThreadInPanel(laneRef, parentRef, connectedEnvironmentIds)) {
    return { hostRef: parentRef, opensParent: true };
  }
  return null;
}

/**
 * Opens a background lane as a tab in the panel `sidePanelLaneHost` picks, navigating to its
 * parent when that is the host. Returns false, doing nothing, when no panel can show it.
 */
export function openLaneInSidePanel(input: {
  readonly laneRef: ScopedThreadRef;
  readonly routeRef: ScopedThreadRef | null;
  readonly parentRef: ScopedThreadRef | null;
  readonly navigate: (ref: ScopedThreadRef) => void;
}): boolean {
  const host = sidePanelLaneHost(input);
  if (host === null) return false;
  useRightPanelStore
    .getState()
    .openThread(host.hostRef, input.laneRef.threadId, input.laneRef.environmentId);
  if (host.opensParent) input.navigate(host.hostRef);
  return true;
}

/** The thread menu with Open in side panel first, for a lane a panel can show. */
export function withSidePanelItem<T extends string>(
  items: readonly ContextMenuItem<T>[],
  offered: boolean,
  label: string,
): readonly ContextMenuItem<T | SidePanelMenuId>[] {
  if (!offered) return items;
  const [first, ...rest] = items;
  return [
    { id: MENU_ID, label },
    ...(first === undefined ? [] : [{ ...first, separatorBefore: true }, ...rest]),
  ];
}

/**
 * Routes tab `ref`'s panel actions to `hostRef`'s panel until cleanup. Another environment's thread
 * keeps its own panel, as the host's file, diff and terminal tabs read the host's environment, and
 * whatever it opens there (a file from a link) calls `show` to open it on the main screen.
 */
export function hostSideThreadPanel(
  ref: ScopedThreadRef,
  hostRef: ScopedThreadRef,
  show: () => void,
): () => void {
  if (ref.environmentId === hostRef.environmentId) return hostRightPanel(ref, hostRef);
  const key = scopedThreadKey(ref);
  return useRightPanelStore.subscribe((next, previous) => {
    if (
      next.byThreadKey[key] !== previous.byThreadKey[key] &&
      next.userActionRevisionByThreadKey[key] !== previous.userActionRevisionByThreadKey[key] &&
      selectThreadRightPanelState(next.byThreadKey, ref).isOpen
    ) {
      show();
    }
  });
}
