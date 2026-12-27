import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  effectiveSnoozed,
  hasUnseenRunFailure,
} from "@t3tools/client-runtime/state/thread-settled";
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
import { indexLineageThreads, lineageAncestorKeys, type LauncherEdges } from "./sidebarLineage";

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

/** Workflow steps are listed nowhere, yet one can wait on you. */
function isOpenWorkflowStep(thread: EnvironmentThreadShell, now: string) {
  return (
    thread.lineage.workflowStep === true &&
    thread.archivedAt === null &&
    thread.settledOverride !== "settled" &&
    !effectiveSnoozed(thread, { now })
  );
}

/**
 * The threads above one that asks: a delegated task's request also marks them, and the badge
 * counts it once, where it was asked.
 */
function threadsAskedBelow(threads: readonly EnvironmentThreadShell[], now: string) {
  const above = new Set<EnvironmentThreadShell>();
  if (!threads.some((thread) => thread.pendingSubagentRequest != null)) return above;
  const index = indexLineageThreads(threads);
  for (const thread of threads) {
    const asks =
      thread.hasPendingApprovals || thread.hasPendingUserInput || thread.hasActionableProposedPlan;
    if (!asks || thread.deletedAt !== null) continue;
    if (!isLiveThread(thread, now) && !isOpenWorkflowStep(thread, now)) continue;
    for (const key of lineageAncestorKeys(thread, index)) above.add(index.get(key)!);
  }
  return above;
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
}): SidebarAttention {
  const counts = { approval: 0, input: 0, request: 0, failed: 0, done: 0 };
  const askedBelow = threadsAskedBelow(input.threads, input.now);
  for (const thread of input.threads) {
    const key = sidebarThreadKey(thread);
    if (key === input.routeThreadKey || thread.deletedAt !== null) continue;
    const live = isLiveThread(thread, input.now);
    if (!live && !isOpenWorkflowStep(thread, input.now)) continue;
    const waiting =
      actionNeededKind(
        askedBelow.has(thread) ? { ...thread, pendingSubagentRequest: null } : thread,
      ) ?? ((thread.pendingGuestMessageCount ?? 0) > 0 ? "request" : null);
    if (waiting !== null) {
      counts[waiting] += 1;
      continue;
    }
    // A workflow step is listed only while it waits on you.
    if (!live) continue;
    const lane = input.inboxMode
      ? isInboxLane(thread, input.placementOverrides)
      : isBackgroundBotThread(thread, input.placementOverrides, input.launcherEdges);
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
