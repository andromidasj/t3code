import type { ContextMenuItem } from "@t3tools/contracts/ipc";

import { readThreadShells } from "~/state/entities";

import {
  readForkSettings,
  updateForkSettings,
  type ThreadPlacement,
  type ThreadPlacementOverrides,
} from "./forkSettings";
import { isInboxMode } from "./inboxView";
import {
  isBackgroundBotThread,
  isInboxLane,
  isWorkstreamLane,
  toggleThreadPlacementOverride,
  withPlacementOverride,
  type LaunchedLaneKeys,
  type SidebarHierarchyThread,
} from "./sidebarHierarchy";
import { readForkLauncherEdges } from "./useLaunchedLanes";
import { readOwnerEdges } from "./workstreamOwnership";
import { readWorkstreamsMode } from "./workstreamsMode";

const MENU_ID = "fork-thread-placement";
export type ThreadPlacementMenuId = typeof MENU_ID;

/**
 * The thread menu's Move to main sidebar / Nest under parent entry (Move to Running in Inbox mode,
 * which nests nothing), handled by the fork.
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
    readonly toWorkstreams: string;
  },
): readonly ContextMenuItem<T | typeof MENU_ID>[] {
  const settings = readForkSettings();
  const inboxMode = isInboxMode(settings);
  if (!input.eligible || (input.thread.group != null && !inboxMode)) return items;
  if (readWorkstreamsMode()) {
    const { now, automatic } = workstreamPlacement(input.thread, settings.threadPlacementOverrides);
    // The user's own thread has no parent to nest under.
    if (now === "main" && automatic === "main") return items;
    const label = now === "background" ? labels.toMain : labels.toWorkstreams;
    return [...items, { id: MENU_ID, label, separatorBefore: true }];
  }
  const target = threadPlacementTarget(
    input.thread,
    settings.threadPlacementOverrides,
    readForkLauncherEdges(readThreadShells()),
    inboxMode,
  );
  return [
    ...items,
    {
      id: MENU_ID,
      label: target === "main" ? labels.toMain : inboxMode ? labels.toRunning : labels.toBackground,
      separatorBefore: true,
    },
  ];
}

/** Where Workstreams lists the thread, and where its rule alone would. */
function workstreamPlacement(
  thread: SidebarHierarchyThread,
  overrides: ThreadPlacementOverrides,
): { readonly now: ThreadPlacement; readonly automatic: ThreadPlacement } {
  const owners = readOwnerEdges(readThreadShells());
  const place = (by?: ThreadPlacementOverrides) =>
    isWorkstreamLane(thread, by, owners) ? "background" : "main";
  return { now: place(overrides), automatic: place() };
}

/** Applies the entry: flips the thread to the other side, keeping the saved map minimal. */
export function applyThreadPlacement(thread: SidebarHierarchyThread): void {
  const settings = readForkSettings();
  const { threadPlacementOverrides } = settings;
  if (readWorkstreamsMode()) {
    const { now, automatic } = workstreamPlacement(thread, threadPlacementOverrides);
    updateForkSettings({
      threadPlacementOverrides: withPlacementOverride(
        threadPlacementOverrides,
        thread,
        now === "background" ? "main" : "background",
        automatic,
      ),
    });
    return;
  }
  const inboxMode = isInboxMode(settings);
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
