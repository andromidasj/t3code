import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  resolveSideThreadOpenTarget,
  type SideThreadOpenIntent,
} from "@t3tools/client-runtime/side-thread";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { SideThreadOpenTarget } from "@t3tools/contracts/settings";

import { hostRightPanel, selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";

/**
 * Where another machine's thread link opens: a plain click goes where the Labs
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
