import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { pullRequestWatchTaskId } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

import { isThreadRunning, type SidebarHierarchyThread } from "./sidebarHierarchy";
import type { OpenWait } from "./threadAsks.logic";

/** Someone or something outside the app that a thread waits for. */
export interface ThreadWait {
  readonly id: string;
  readonly what: string;
  /** When it began, in epoch milliseconds. */
  readonly since: number;
  /** The day it is over by or worth a look, `YYYY-MM-DD` here. */
  readonly checkBy: string;
}

/** What a thread waits for, the one to check first on top. */
export interface ThreadWaits {
  readonly waits: readonly [ThreadWait, ...ThreadWait[]];
  /** The first one's day has passed, so the thread is back in the list. */
  readonly past: boolean;
}

const WORKING_DAYS = 2;

const dayOf = (date: Date): string =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");

/** A `YYYY-MM-DD` as a time here, or null for a day no calendar has. */
export function parseDay(day: string): Date | null {
  const [year, month, date] = day.split("-").map(Number);
  const parsed = new Date(year!, month! - 1, date);
  return dayOf(parsed) === day ? parsed : null;
}

/** The day a wait without one of its own is checked by: two working days on. */
export function defaultCheckBy(from: number): string {
  const day = new Date(from);
  for (let left = WORKING_DAYS; left > 0;) {
    day.setDate(day.getDate() + 1);
    if (day.getDay() !== 0 && day.getDay() !== 6) left -= 1;
  }
  return dayOf(day);
}

/** Its bot's own marks. Without a day, one said again counts anew. */
export const markedWaits = (open: readonly OpenWait[]): readonly ThreadWait[] =>
  open.map(({ id, what, until, since, at }) => ({
    id: `mark:${id}`,
    what,
    since,
    checkBy: until !== undefined && parseDay(until) !== null ? until : defaultCheckBy(at),
  }));

type WatchingThread = Pick<EnvironmentThreadShell, "pullRequests">;

const watchedOpen = (thread: Partial<WatchingThread>) =>
  (thread.pullRequests ?? []).flatMap((link) =>
    link.watch === undefined ||
    link.source === "stack-dismissed" ||
    (link.snapshot !== null && link.snapshot.state !== "open")
      ? []
      : [{ ...link, watch: link.watch }],
  );

/**
 * The open pull requests it watches. A watch has no day of its own and goes on for as long as the
 * request is open, so its two days start over with each reply.
 */
export const pullRequestWaits = (
  thread: WatchingThread,
  repliedAt: number,
): readonly ThreadWait[] =>
  watchedOpen(thread).map((link) => ({
    id: pullRequestWatchTaskId(link),
    what: `PR #${link.number}`,
    since: Date.parse(link.watch.startedAt),
    checkBy: defaultCheckBy(
      Math.max(
        repliedAt,
        Date.parse(link.watch.startedAt),
        Date.parse(link.watch.requestedAt ?? link.watch.startedAt),
      ),
    ),
  }));

export const byCheckDay = (a: ThreadWait, b: ThreadWait): number =>
  a.checkBy === b.checkBy ? a.since - b.since : a.checkBy < b.checkBy ? -1 : 1;

export function threadWaits(waits: readonly ThreadWait[], now: string): ThreadWaits | null {
  const [first, ...rest] = waits.toSorted(byCheckDay);
  return first === undefined
    ? null
    : { waits: [first, ...rest], past: first.checkBy < dayOf(new Date(now)) };
}

type WatchableThread = SidebarHierarchyThread &
  Pick<EnvironmentThreadShell, "runtime"> &
  Partial<WatchingThread>;

/**
 * The thread as it is but for the open pull requests it watches, whose checks the app counts as
 * its own work and a Space as a wait.
 */
export function withoutWatches<T extends WatchableThread>(thread: T): T {
  const watches = new Set(watchedOpen(thread).map(pullRequestWatchTaskId));
  const tasks = thread.pendingBackgroundTasks ?? [];
  const pendingBackgroundTasks = tasks.filter((task) => !watches.has(task.taskId));
  if (pendingBackgroundTasks.length === tasks.length) return thread;
  const rest = { ...thread, pendingBackgroundTasks };
  const { latestRun, runtime } = thread;
  return runtime?.status === "idle" && latestRun !== null && !isThreadRunning(rest)
    ? { ...rest, runtime: { ...runtime, status: latestRun.status } }
    : rest;
}

/** Whether checks of a pull request it watches are all that keeps the thread at work. */
export const onlyWatches = (thread: EnvironmentThreadShell): boolean =>
  thread.remoteWorking !== true &&
  isThreadRunning(thread) &&
  !isThreadRunning(withoutWatches(thread));
