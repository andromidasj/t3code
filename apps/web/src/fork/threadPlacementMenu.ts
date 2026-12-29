import type { ContextMenuItem } from "@t3tools/contracts/ipc";

import { readThreadShells } from "~/state/entities";

import {
  readForkSettings,
  updateForkSettings,
  type ThreadPlacement,
  type ThreadPlacementOverrides,
} from "./forkSettings";
import {
  isBackgroundBotThread,
  isInboxLane,
  toggleThreadPlacementOverride,
  type LaunchedLaneKeys,
  type SidebarHierarchyThread,
} from "./sidebarHierarchy";
import { hidesInboxLanes, readThreadsInboxSpace } from "./threadsInboxMode";
import { readForkLauncherEdges } from "./useLaunchedLanes";

const MENU_ID = "fork-thread-placement";
export type ThreadPlacementMenuId = typeof MENU_ID;

/**
 * The thread menu's Move to main sidebar / Nest under parent entry (Move to Running in Inbox mode,
 * Hide until it needs me where threads are the inbox, which nest nothing), handled by the fork.
 */
export function isThreadPlacementMenuId(value: string): value is typeof MENU_ID {
  return value === MENU_ID;
}

/** Where the entry would send the thread: to the sidebar's own rows if out of them, else away. */
function threadPlacementTarget(
  thread: SidebarHierarchyThread,
  overrides: ThreadPlacementOverrides,
  launchedLanes: LaunchedLaneKeys,
  inboxMode: boolean,
): ThreadPlacement {
  const background = inboxMode
    ? isInboxLane(thread, overrides)
    : isBackgroundBotThread(thread, overrides, launchedLanes);
  return background ? "main" : "background";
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
  labels: {
    readonly toMain: string;
    readonly toBackground: string;
    readonly toRunning: string;
    readonly toHidden: string;
  },
): readonly ContextMenuItem<T | typeof MENU_ID>[] {
  const settings = readForkSettings();
  const inboxMode = hidesInboxLanes(settings);
  if (!input.eligible || (input.thread.group != null && !inboxMode)) return items;
  const target = threadPlacementTarget(
    input.thread,
    settings.threadPlacementOverrides,
    readForkLauncherEdges(readThreadShells()),
    inboxMode,
  );
  const away =
    readThreadsInboxSpace() !== null
      ? labels.toHidden
      : inboxMode
        ? labels.toRunning
        : labels.toBackground;
  return [
    ...items,
    {
      id: MENU_ID,
      label: target === "main" ? labels.toMain : away,
      separatorBefore: true,
    },
  ];
}

/** Applies the entry: flips the thread to the other side, keeping the saved map minimal. */
export function applyThreadPlacement(thread: SidebarHierarchyThread): void {
  const settings = readForkSettings();
  const { threadPlacementOverrides } = settings;
  const inboxMode = hidesInboxLanes(settings);
  const launcherEdges = readForkLauncherEdges(readThreadShells());
  updateForkSettings({
    threadPlacementOverrides: toggleThreadPlacementOverride(
      threadPlacementOverrides,
      thread,
      threadPlacementTarget(thread, threadPlacementOverrides, launcherEdges, inboxMode),
      launcherEdges,
      inboxMode,
    ),
  });
}
