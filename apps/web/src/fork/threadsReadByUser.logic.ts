import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";

import {
  isAgentLaunched,
  isScheduleOpened,
  SENT_BY_SCRIPT,
  type LauncherSenders,
} from "./launchedLanes";
import { parseScheduledDeliveryMode } from "./scheduledDelivery";
import { isThreadRunning, sidebarThreadKey } from "./sidebarHierarchy";
import type { LauncherEdges } from "./sidebarLineage";

const JOBS_TITLE = /·\s*(?:scheduled jobs\b|automations\s*\()/i;

/** A thread schedules run in, so nobody reads there what a lane it launched reports. */
const runsJobs = (thread: EnvironmentThreadShell): boolean =>
  JOBS_TITLE.test(thread.title) ||
  (isScheduleOpened(thread) && thread.latestUserAuthoredMessageAt == null);

type TaskFields = Pick<ScheduledTask, "threadId" | "threadMode" | "projectId" | "title" | "prompt">;

/** Each machine's scheduled tasks; one whose tasks haven't loaded is missing. */
export type ScheduledTasksByEnvironment = ReadonlyMap<EnvironmentId, readonly TaskFields[]>;

/** Whether the task that opened the thread has Delivery set to Silent. */
const isSilent = (thread: EnvironmentThreadShell, tasks: readonly TaskFields[]): boolean =>
  tasks.some(
    (task) =>
      // A task that opens a thread per run is bound to none; its threads start with its title.
      (task.threadId === thread.id ||
        (task.threadMode === "new_thread" &&
          task.projectId === thread.projectId &&
          task.title === thread.title)) &&
      parseScheduledDeliveryMode(task.prompt) === "silent",
  );

/** A lane in a worktree of its own builds for someone, whoever launched it; others only report. */
const reportsPastLauncher = (
  thread: EnvironmentThreadShell,
  launcher: EnvironmentThreadShell | undefined,
): boolean => thread.worktreePath === null && launcher !== undefined && runsJobs(launcher);

/** The launchers whose lanes are theirs to settle: a jobs thread's reports are the user's. */
export function launchersThatRead(
  edges: LauncherEdges,
  threads: readonly EnvironmentThreadShell[],
): LauncherEdges {
  const byKey = new Map(threads.map((thread) => [sidebarThreadKey(thread), thread]));
  return new Map(
    [...edges].filter(([lane, launcher]) => {
      const thread = byKey.get(lane);
      return thread === undefined || !reportsPastLauncher(thread, byKey.get(launcher));
    }),
  );
}

/**
 * The bots' threads no other thread reads, once their run ended: a schedule opened them, or a
 * script or a jobs thread launched them. Only the user can read what they say. Until who launched a thread, or how loud its
 * task is, is known, it isn't here, so it never lists for a moment only to leave again.
 */
export function threadsReadByUser(
  threads: readonly EnvironmentThreadShell[],
  senders: LauncherSenders,
  tasks: ScheduledTasksByEnvironment,
): ReadonlySet<string> {
  const byKey = new Map(threads.map((thread) => [sidebarThreadKey(thread), thread]));
  const reportsToUser = (key: string, thread: EnvironmentThreadShell): boolean => {
    if (isScheduleOpened(thread)) {
      const known = tasks.get(thread.environmentId);
      return known !== undefined && !isSilent(thread, known);
    }
    const sender = senders.get(key) ?? null;
    if (sender === null) return false;
    if (sender === SENT_BY_SCRIPT) return thread.worktreePath === null;
    return reportsPastLauncher(
      thread,
      byKey.get(sidebarThreadKey({ environmentId: thread.environmentId, id: sender })),
    );
  };
  const keys = new Set<string>();
  for (const [key, thread] of byKey) {
    if (
      isAgentLaunched(thread) &&
      thread.latestUserAuthoredMessageAt == null &&
      thread.latestRun?.completedAt != null &&
      !isThreadRunning(thread) &&
      // A scheduled run that ended without a reply has nothing to read.
      thread.source.latestRunQuiet !== true &&
      reportsToUser(key, thread)
    ) {
      keys.add(key);
    }
  }
  return keys;
}
