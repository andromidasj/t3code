import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

export type SidebarHierarchyThread = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "id"
  | "projectId"
  | "title"
  | "latestUserAuthoredMessageAt"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "hasActionableProposedPlan"
  | "pendingSubagentRequest"
  | "latestRun"
  | "delegatedFrom"
  | "lineage"
  | "workflowRun"
  | "worktreePath"
> &
  Partial<
    Pick<
      EnvironmentThreadShell,
      | "pendingBackgroundTasks"
      | "createdAt"
      | "unsettledAt"
      | "activeOrderKey"
      | "group"
      | "pinnedAt"
    >
  > & {
    readonly source: { readonly createdBy: string };
  };

export function sidebarThreadKey(thread: Pick<SidebarHierarchyThread, "environmentId" | "id">) {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

/** A title a bot opened for the user: it starts with 👉. */
function isPointedAtUser(thread: Pick<SidebarHierarchyThread, "title">): boolean {
  return thread.title.trim().startsWith("👉");
}

/** An approval, question, plan or subagent request is waiting on the user. */
export function isWaitingOnUser(thread: SidebarHierarchyThread): boolean {
  return (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.hasActionableProposedPlan ||
    thread.pendingSubagentRequest != null
  );
}

/** A bot started it and the user never wrote in it. */
function isBotOpened(thread: SidebarHierarchyThread): boolean {
  return thread.source.createdBy !== "user" && thread.latestUserAuthoredMessageAt == null;
}

const SCHEDULED_JOBS_TITLE = /·\s*scheduled jobs\b/i;

/** A desk's scheduled-jobs thread (`<desk> · scheduled jobs`). */
function isScheduledJobsThread(thread: Pick<SidebarHierarchyThread, "title">): boolean {
  return SCHEDULED_JOBS_TITLE.test(thread.title);
}

/**
 * Lanes known to have a launcher: same-environment `t3_thread_launch` lanes whose first message
 * names the thread that launched them (`LauncherEdges` from `launchedLanes.ts` qualifies). The
 * shells carry nothing else that marks a lane launched into the project root as a lane.
 */
export type LaunchedLaneKeys = Pick<ReadonlySet<string>, "has">;

/**
 * Work a bot runs out of the user's sight: a delegated or subagent lane, a workflow step, an
 * agent's worktree, a lane another thread launched, or a desk's scheduled-jobs thread
 * (`Chief · scheduled jobs`).
 */
function isBackgroundLane(
  thread: SidebarHierarchyThread,
  launchedLanes?: LaunchedLaneKeys,
): boolean {
  return (
    thread.delegatedFrom != null ||
    thread.lineage.parentThreadId != null ||
    thread.lineage.relationshipToParent === "subagent" ||
    thread.workflowRun != null ||
    thread.worktreePath != null ||
    isScheduledJobsThread(thread) ||
    launchedLanes?.has(sidebarThreadKey(thread)) === true
  );
}

/** A bot's background lane the user never wrote in, unless its title starts with 👉. */
export function isBackgroundBotThread(
  thread: SidebarHierarchyThread,
  launchedLanes?: LaunchedLaneKeys,
): boolean {
  if (thread.group != null) return false;
  return isBotOpened(thread) && !isPointedAtUser(thread) && isBackgroundLane(thread, launchedLanes);
}

const NO_KEYS: ReadonlySet<string> = new Set();

/**
 * A thread the list leaves out: one a bot started that the user never wrote in or pinned, whoever
 * launched it and wherever it runs, unless its title starts with 👉 or only the user will read it
 * (threadsReadByUser).
 */
export function isInboxLane(
  thread: SidebarHierarchyThread,
  readByUser: ReadonlySet<string> = NO_KEYS,
): boolean {
  if (thread.pinnedAt != null || readByUser.has(sidebarThreadKey(thread))) return false;
  return isBotOpened(thread) && !isPointedAtUser(thread);
}

const RUNNING_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

/**
 * The thread's run is still open: queued, starting, running or waiting on another thread, or
 * its turn ended but background work it waits on holds it (an awaited command, a subagent).
 * The shell reports that last state as a completed run, and the agent tools as `waiting`.
 * A run whose provider turn ended (`turnEnded`) stays open until the server settles it.
 */
export function isThreadRunning(thread: SidebarHierarchyThread): boolean {
  const run = thread.latestRun;
  if (run != null && RUNNING_RUN_STATUSES.has(run.status)) return true;
  return (
    run?.status !== "failed" && backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? [])
  );
}

export interface SidebarPartitionLists<T> {
  readonly pinnedThreads: readonly T[];
  readonly activeThreads: readonly T[];
  readonly workingThreads: readonly T[];
  readonly snoozedThreads: readonly T[];
  readonly settledThreads: readonly T[];
  /** What the sidebar's search covers. */
  readonly searchableThreads?: readonly T[];
}
