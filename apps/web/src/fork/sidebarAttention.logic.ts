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

import type { ThreadPlacementOverrides } from "./forkSettings";
import { threadRequest } from "./threadRequest.logic";
import { canHoldAsk, isLiveThread } from "./liveThreads.logic";
import {
  isBackgroundBotThread,
  isInboxLane,
  isThreadRunning,
  sidebarThreadKey,
} from "./sidebarHierarchy";
import type { LauncherEdges } from "./sidebarLineage";
import type { OpenAsksByThread } from "./threadAskCache";
import { failedAt } from "./threadsInbox.logic";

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
 * What a closed sidebar hides: threads waiting on the user, as Needs you lists them (bots' lanes
 * and workflow steps included, a delegated request once), and other threads that failed or
 * finished unseen. A lane that only finished never counts; neither does the open, a settled or a
 * snoozed thread.
 */
export function countSidebarAttention(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly openThreadKey: string | null;
  readonly now: string;
  readonly localLastVisitedAt: Readonly<Record<string, string>>;
  readonly placementOverrides: ThreadPlacementOverrides;
  readonly launcherEdges: LauncherEdges;
  /** Inbox mode leaves every bot thread the user never wrote in to Running. */
  readonly inboxMode: boolean;
  /** Asks still to answer, read from the conversations of Spaces whose threads are the inbox. */
  readonly asks: OpenAsksByThread;
  /** Bots' threads that count as the user's own (threadsReadByUser). */
  readonly readByUser: ReadonlySet<string>;
}): SidebarAttention {
  const counts = { approval: 0, input: 0, request: 0, failed: 0, done: 0 };
  for (const thread of input.threads) {
    const key = sidebarThreadKey(thread);
    if (key === input.openThreadKey || thread.deletedAt !== null) continue;
    if (effectiveSnoozed(thread, { now: input.now })) continue;
    // Null once archived or settled, and for a subagent's mark on its parent.
    const request = threadRequest(thread);
    if (request !== null) {
      counts[request.kind === "approval" ? "approval" : "input"] += 1;
      continue;
    }
    if (input.asks.has(key) && canHoldAsk(thread, input.now)) {
      counts.input += 1;
      continue;
    }
    if (!isLiveThread(thread, input.now)) continue;
    if ((thread.pendingGuestMessageCount ?? 0) > 0) {
      counts.request += 1;
      continue;
    }
    const reported = input.readByUser.has(key);
    const lane = input.inboxMode
      ? isInboxLane(thread, input.placementOverrides)
      : isBackgroundBotThread(thread, input.placementOverrides, input.launcherEdges);
    if (lane && !reported) continue;
    // Reading a failed report leaves it waiting in the list (threadNeed).
    if (reported && failedAt(thread) !== null) {
      counts.failed += 1;
      continue;
    }
    const visited = {
      ...thread,
      lastVisitedAt:
        resolveThreadLastVisitedAt(thread.lastVisitedAt, input.localLastVisitedAt[key]) ??
        (reported ? thread.createdAt : undefined),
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
