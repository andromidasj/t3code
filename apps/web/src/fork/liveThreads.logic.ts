import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";

import { isForkListedLineage } from "./sidebarLineage";

/**
 * Listed in the sidebar's Pinned, Active or Working, or as a `delegate_task` lane: not archived,
 * settled or snoozed.
 */
export function isLiveThread(thread: EnvironmentThreadShell, now: string): boolean {
  return isForkListedLineage(thread) && isUnparked(thread, now);
}

const isUnparked = (thread: EnvironmentThreadShell, now: string) =>
  thread.archivedAt === null &&
  thread.settledOverride !== "settled" &&
  !effectiveSnoozed(thread, { now });

/**
 * A live thread whose conversation can hold an ask: also a workflow's agent, which the sidebar
 * lists only while it needs the user.
 */
export const canHoldAsk = (thread: EnvironmentThreadShell, now: string): boolean =>
  isUnparked(thread, now) &&
  (isForkListedLineage(thread) ||
    (thread.lineage.workflowStep === true && thread.lineage.sideChat !== true));
