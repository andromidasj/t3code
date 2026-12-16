import type { ContextMenuItem } from "@t3tools/contracts";

import { readThreadShells } from "~/state/entities";

import {
  readForkSettings,
  updateForkSettings,
  type ThreadPlacement,
  type ThreadPlacementOverrides,
} from "./forkSettings";
import {
  isBackgroundBotThread,
  toggleThreadPlacementOverride,
  type LaunchedLaneKeys,
  type SidebarHierarchyThread,
} from "./sidebarHierarchy";
import { readForkLauncherEdges } from "./useLaunchedLanes";

const MENU_ID = "fork-thread-placement";
export type ThreadPlacementMenuId = typeof MENU_ID;

/** The thread menu's Move to main sidebar / Nest under parent entry, handled by the fork. */
export function isThreadPlacementMenuId(value: string): value is typeof MENU_ID {
  return value === MENU_ID;
}

/** Where the entry would send the thread: out from under its parent if nested, else under it. */
function threadPlacementTarget(
  thread: SidebarHierarchyThread,
  overrides: ThreadPlacementOverrides,
  launchedLanes: LaunchedLaneKeys,
): ThreadPlacement {
  return isBackgroundBotThread(thread, overrides, launchedLanes) ? "main" : "background";
}

export interface ThreadPlacementMenuInput {
  readonly thread: SidebarHierarchyThread;
  readonly eligible: boolean;
}

/**
 * The thread menu with the placement entry added, for an active or working thread while the
 * sidebar filter is on. A thread already pinned, settled, snoozed or in a Space's grid is not in
 * the list that nesting splits, so it gets none.
 */
export function withThreadPlacementItem<T extends string>(
  items: readonly ContextMenuItem<T>[],
  input: ThreadPlacementMenuInput,
  labels: { readonly toMain: string; readonly toBackground: string },
): readonly ContextMenuItem<T | typeof MENU_ID>[] {
  if (!input.eligible || input.thread.group != null) return items;
  const target = threadPlacementTarget(
    input.thread,
    readForkSettings().threadPlacementOverrides,
    readForkLauncherEdges(readThreadShells()),
  );
  return [
    ...items,
    {
      id: MENU_ID,
      label: target === "main" ? labels.toMain : labels.toBackground,
      separatorBefore: true,
    },
  ];
}

/** Applies the entry: flips the thread to the other side, keeping the saved map minimal. */
export function applyThreadPlacement(thread: SidebarHierarchyThread): void {
  const { threadPlacementOverrides } = readForkSettings();
  const launcherEdges = readForkLauncherEdges(readThreadShells());
  updateForkSettings({
    threadPlacementOverrides: toggleThreadPlacementOverride(
      threadPlacementOverrides,
      thread,
      threadPlacementTarget(thread, threadPlacementOverrides, launcherEdges),
      launcherEdges,
    ),
  });
}
