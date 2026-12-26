import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import {
  selectThreadRightPanelState,
  threadSurfaceRef,
  useRightPanelStore,
} from "~/rightPanelStore";
import { useConnectedEnvironmentIds } from "~/state/environments";

import { useForkSettings } from "./forkSettings";
import type { NestedChildSidePanel } from "./NestedThreads";
import { findNestedParent } from "./hybridThreads.logic";
import type { SidebarHierarchyView } from "./sidebarHierarchy";
import { openLaneInSidePanel, sidePanelLaneHost } from "./sidePanelLanes";

type Thread = EnvironmentThreadShell;

export interface ForkLaneSidePanel {
  /** What the nested rows need: which lanes are tabs now, and the gestures' action. */
  readonly rows: NestedChildSidePanel;
  /** Whether the thread menu offers Open in side panel for `ref`: a nested lane a panel can show. */
  readonly offers: (ref: ScopedThreadRef) => boolean;
  /** Opens nested lane `ref` beside the open thread, or beside its parent (`sidePanelLaneHost`). */
  readonly open: (ref: ScopedThreadRef) => void;
}

const NO_SURFACES: readonly never[] = [];

/**
 * Fork: background lanes open as tabs beside the open thread, or beside their parent when no
 * other thread can show them, from the nested row's hover button and thread menu, and from a
 * plain click (Labs `openInSidePanelOnClick`, on by default) or else ⌘/Ctrl and middle click.
 */
export function useForkLaneSidePanel(input: {
  readonly hierarchy: SidebarHierarchyView<Thread>;
  /** The open thread itself. */
  readonly routeRef: ScopedThreadRef | null;
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
}): ForkLaneSidePanel {
  const { hierarchy, routeRef, onOpenThread } = input;
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const { openInSidePanelOnClick } = useForkSettings();
  const routeSurfaces = useRightPanelStore((state) =>
    routeRef === null
      ? NO_SURFACES
      : selectThreadRightPanelState(state.byThreadKey, routeRef).surfaces,
  );
  const openThreadKeys = new Set(
    routeRef === null
      ? []
      : routeSurfaces.flatMap((surface) =>
          surface.kind === "thread" ? [scopedThreadKey(threadSurfaceRef(routeRef, surface))] : [],
        ),
  );
  const laneParentRef = (ref: ScopedThreadRef) =>
    findNestedParent(hierarchy, scopedThreadKey(ref))?.parentRef ?? null;
  const host = (laneRef: ScopedThreadRef, parentRef: ScopedThreadRef | null) =>
    sidePanelLaneHost({ laneRef, routeRef, parentRef, connectedEnvironmentIds });
  const open = (laneRef: ScopedThreadRef, parentRef = laneParentRef(laneRef)) => {
    if (!openLaneInSidePanel({ laneRef, routeRef, parentRef, navigate: onOpenThread })) {
      onOpenThread(laneRef);
    }
  };
  return {
    rows: {
      openThreadKeys,
      openOnClick: openInSidePanelOnClick,
      canOpen: (ref, parentRef) => host(ref, parentRef) !== null,
      open: (ref, parentRef) => open(ref, parentRef),
    },
    offers: (ref) => {
      const parentRef = laneParentRef(ref);
      return parentRef !== null && host(ref, parentRef) !== null;
    },
    open: (ref) => open(ref),
  };
}
