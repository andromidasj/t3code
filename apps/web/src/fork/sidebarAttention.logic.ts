import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { hasUnseenRunFailure } from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";

import { resolveThreadLastVisitedAt } from "~/components/Sidebar.logic";

import { actionNeededKind } from "./actionNeeded.logic";
import type { ThreadPlacementOverrides } from "./forkSettings";
import { isLiveThread } from "./liveThreads.logic";
import {
  isBackgroundBotThread,
  isInboxLane,
  isThreadRunning,
  sidebarThreadKey,
} from "./sidebarHierarchy";
import type { LauncherEdges } from "./sidebarLineage";

/** Most urgent first: the badge takes the color of the first kind with any threads. */
const KINDS = ["approval", "input", "request", "failed", "done"] as const;
export type SidebarAttentionKind = (typeof KINDS)[number];
export type SidebarAttention = Readonly<Record<SidebarAttentionKind, number>>;

export function sidebarAttentionTotal(attention: SidebarAttention) {
  return KINDS.reduce((sum, kind) => sum + attention[kind], 0);
}

export function sidebarAttentionKind(attention: SidebarAttention) {
  return KINDS.find((kind) => attention[kind] > 0) ?? null;
}

/**
 * What a closed sidebar hides: live threads waiting on the user (bots' background lanes
 * included, as in Action needed), and other threads that failed or finished unseen. A lane
 * that only finished never counts; neither does the open, a settled or a snoozed thread.
 */
export function countSidebarAttention(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly routeThreadKey: string | null;
  readonly now: string;
  readonly localLastVisitedAt: Readonly<Record<string, string>>;
  readonly placementOverrides: ThreadPlacementOverrides;
  readonly launcherEdges: LauncherEdges;
  /** Inbox mode leaves every bot thread the user never wrote in to Running. */
  readonly inboxMode: boolean;
  /** Tasks delegated from a listed thread, which are lanes wherever they are listed. */
  readonly delegatedUnderParent: ReadonlySet<string>;
}): SidebarAttention {
  const counts = { approval: 0, input: 0, request: 0, failed: 0, done: 0 };
  for (const thread of input.threads) {
    const key = sidebarThreadKey(thread);
    if (key === input.routeThreadKey || thread.deletedAt !== null) continue;
    if (!isLiveThread(thread, input.now)) continue;
    const waiting =
      actionNeededKind(thread) ?? ((thread.pendingGuestMessageCount ?? 0) > 0 ? "request" : null);
    if (waiting !== null) {
      counts[waiting] += 1;
      continue;
    }
    const lane = input.inboxMode
      ? isInboxLane(thread, input.placementOverrides)
      : input.delegatedUnderParent.has(key) ||
        isBackgroundBotThread(thread, input.placementOverrides, input.launcherEdges);
    if (lane) continue;
    const visited = {
      ...thread,
      lastVisitedAt: resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        input.localLastVisitedAt[key],
      ),
    };
    const status = resolveThreadListRowStatus(visited);
    if (status === "failed" || (status === "limited" && hasUnseenRunFailure(visited))) {
      counts.failed += 1;
    } else if (status === "ready" && !isThreadRunning(thread) && hasUnseenCompletion(visited)) {
      counts.done += 1;
    }
  }
  return counts;
}
