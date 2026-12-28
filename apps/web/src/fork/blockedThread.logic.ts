import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { hasUnseenPermissionDenial } from "@t3tools/client-runtime/state/thread-settled";

import { resolveThreadLastVisitedAt } from "~/components/Sidebar.logic";

import { isLiveThread } from "./liveThreads.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";

export interface BlockedThreadRules {
  readonly now: string;
  /** This device's visits, which count for a server that keeps none. */
  readonly localLastVisitedAt: Readonly<Record<string, string>>;
}

/**
 * A live thread whose latest run ended on tool calls its provider blocked, not opened since. It has
 * nothing to answer, so isWaitingOnUser leaves it out; a real request, a subagent's too, comes
 * first. Background work the run left going doesn't hold it back, as in upstream's status.
 */
export function isBlockedUnseen(thread: EnvironmentThreadShell, rules: BlockedThreadRules) {
  return (
    thread.latestRun?.status === "completed" &&
    thread.source.latestRunPermissionDenied === true &&
    thread.pendingSubagentRequest == null &&
    thread.deletedAt === null &&
    !threadRuntimeIsActive(thread.runtime) &&
    isLiveThread(thread, rules.now) &&
    hasUnseenPermissionDenial({
      ...thread,
      lastVisitedAt: resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        rules.localLastVisitedAt[sidebarThreadKey(thread)],
      ),
    })
  );
}
