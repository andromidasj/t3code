import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";

import {
  isAgentLaunched,
  isScheduledThreadId,
  isScheduleOpened,
  SENT_BY_SCRIPT,
  type LauncherSenders,
} from "./launchedLanes";
import { parseScheduledDeliveryMode } from "./scheduledDelivery";
import { isThreadRunning, sidebarThreadKey } from "./sidebarHierarchy";
import type { LauncherEdges } from "./sidebarLineage";
import { withoutWatches } from "./threadWaits.logic";

const JOBS_TITLE = /·\s*(?:scheduled jobs\b|automations\s*\()/i;

/** What a launcher was when this client last had its shell or read it; undefined parts are unknown. */
export interface Launcher {
  readonly title: string | undefined;
  /** Whether the user wrote in it. */
  readonly written: boolean | undefined;
}

/** A thread schedules run in, so nobody reads there what a lane it launched reports. */
const runsJobs = (id: ThreadId, launcher: Launcher | undefined): boolean =>
  JOBS_TITLE.test(launcher?.title ?? "") ||
  (isScheduledThreadId(id) && launcher?.written === false);

type TaskFields = Pick<ScheduledTask, "threadId" | "threadMode" | "projectId" | "title" | "prompt">;

/** Each machine's scheduled tasks; one whose tasks haven't loaded is missing. */
export type ScheduledTasksByEnvironment = ReadonlyMap<EnvironmentId, readonly TaskFields[]>;

/** Whether every task that may have run in the thread has Delivery set to Silent. */
function isSilent(thread: EnvironmentThreadShell, tasks: readonly TaskFields[]): boolean {
  const own = tasks.filter(
    (task) =>
      task.threadId === thread.id ||
      // A task that opens a thread per run is bound to none; its threads start with its title.
      (task.threadMode === "new_thread" &&
        task.projectId === thread.projectId &&
        task.title === thread.title),
  );
  return (
    own.length > 0 && own.every((task) => parseScheduledDeliveryMode(task.prompt) === "silent")
  );
}

/** A lane in a worktree of its own builds for someone, whoever launched it; others only report. */
const reportsPastLauncher = (
  thread: EnvironmentThreadShell,
  id: ThreadId,
  launcher: Launcher | undefined,
): boolean => thread.worktreePath === null && runsJobs(id, launcher);

const launcherOf = (
  shell: Pick<EnvironmentThreadShell, "title" | "latestUserAuthoredMessageAt">,
): Launcher => ({
  title: shell.title,
  written: shell.latestUserAuthoredMessageAt != null,
});

/** A bot's or a schedule's thread whose run left something to read, and in which the user never wrote. */
const mayReport = (thread: EnvironmentThreadShell): boolean =>
  (isAgentLaunched(thread) || isScheduleOpened(thread)) &&
  thread.latestUserAuthoredMessageAt == null &&
  thread.latestRun?.completedAt != null &&
  !isThreadRunning(withoutWatches(thread)) &&
  // A scheduled run that ended without a reply has nothing to read.
  thread.source.latestRunQuiet !== true;

/** `seen` and the launchers listed now, so one that is archived or left out later is still known. */
export function withListedLaunchers(
  seen: ReadonlyMap<string, Launcher>,
  threads: readonly EnvironmentThreadShell[],
  senders: LauncherSenders,
): ReadonlyMap<string, Launcher> {
  const byKey = new Map(threads.map((thread) => [sidebarThreadKey(thread), thread]));
  const next = new Map(seen);
  let changed = false;
  for (const [lane, { environmentId }] of byKey) {
    const sender = senders.get(lane) ?? null;
    if (sender === null || sender === SENT_BY_SCRIPT) continue;
    const key = sidebarThreadKey({ environmentId, id: sender });
    const shell = byKey.get(key);
    if (shell === undefined) continue;
    const now = launcherOf(shell);
    const before = next.get(key);
    if (before?.title === now.title && before?.written === now.written) continue;
    next.set(key, now);
    changed = true;
  }
  return changed ? next : seen;
}

/**
 * The launchers threadsReadByUser still has to read, by machine: the server leaves threads settled
 * a while ago out of what it sends.
 */
export function unlistedLaunchers(
  threads: readonly EnvironmentThreadShell[],
  senders: LauncherSenders,
  seen: ReadonlyMap<string, Launcher> = new Map(),
): ReadonlyMap<EnvironmentId, readonly ThreadId[]> {
  const listed = new Set(threads.map(sidebarThreadKey));
  const missing = new Map<EnvironmentId, Set<ThreadId>>();
  for (const thread of threads) {
    if (thread.archivedAt !== null || thread.settledOverride === "settled") continue;
    if (thread.worktreePath !== null || !mayReport(thread)) continue;
    const sender = senders.get(sidebarThreadKey(thread)) ?? null;
    if (sender === null || sender === SENT_BY_SCRIPT) continue;
    const { environmentId } = thread;
    const key = sidebarThreadKey({ environmentId, id: sender });
    if (listed.has(key) || seen.has(key)) continue;
    missing.set(environmentId, (missing.get(environmentId) ?? new Set()).add(sender));
  }
  return new Map([...missing].map(([environmentId, ids]) => [environmentId, [...ids].toSorted()]));
}

/** The launchers whose lanes are theirs to settle: a jobs thread's reports are the user's. */
export function launchersThatRead(
  edges: LauncherEdges,
  threads: readonly EnvironmentThreadShell[],
): LauncherEdges {
  const byKey = new Map(threads.map((thread) => [sidebarThreadKey(thread), thread]));
  return new Map(
    [...edges].filter(([lane, launcher]) => {
      const thread = byKey.get(lane);
      const shell = byKey.get(launcher);
      if (thread === undefined || shell === undefined) return true;
      return !reportsPastLauncher(thread, shell.id, launcherOf(shell));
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
  /** The launchers no longer listed, by thread key, as far as they were seen or read. */
  launchers: ReadonlyMap<string, Launcher> = new Map(),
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
    const launcherKey = sidebarThreadKey({ environmentId: thread.environmentId, id: sender });
    const shell = byKey.get(launcherKey);
    return reportsPastLauncher(
      thread,
      sender,
      shell === undefined ? launchers.get(launcherKey) : launcherOf(shell),
    );
  };
  const keys = new Set<string>();
  for (const [key, thread] of byKey) {
    if (mayReport(thread) && reportsToUser(key, thread)) keys.add(key);
  }
  return keys;
}
