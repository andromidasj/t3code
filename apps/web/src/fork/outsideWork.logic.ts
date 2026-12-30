import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";

/** The work a thread started outside itself: workflow runs and launched lanes. */
export interface OutsideWork {
  /** Some of it goes on by itself. */
  readonly moving: boolean;
  /** Some of it waits for a person. */
  readonly waiting: boolean;
  /** When the last of it that ended did, in epoch milliseconds; 0 for none. */
  readonly endedAt: number;
}

export const mergeWork = (works: readonly OutsideWork[]): OutsideWork => ({
  moving: works.some((work) => work.moving),
  waiting: works.some((work) => work.waiting),
  endedAt: Math.max(0, ...works.map((work) => work.endedAt)),
});

/**
 * Whether nothing is left for the user in a thread but to wait for its work: they read its latest
 * reply, and its return from a snooze, and what it started goes on by itself. Anything unknown says no, which leaves it listed;
 * so does work that ended after that reply, until the thread replies again.
 */
export function waitsForItsWork(
  thread: EnvironmentThreadShell,
  lastVisitedAt: string | undefined,
  work: OutsideWork,
  now: string,
): boolean {
  const { latestRun } = thread;
  if (latestRun?.status !== "completed") return false;
  // Its row alone shows what a side chat, a subagent or a guest asks.
  if (thread.pendingSubagentRequest != null || (thread.pendingGuestMessageCount ?? 0) > 0) {
    return false;
  }
  const repliedAt = Date.parse(latestRun.completedAt ?? "");
  const visitedAt = Date.parse(lastVisitedAt ?? "");
  const wokeAt = threadWokeAt(thread, { now });
  return (
    visitedAt >= repliedAt &&
    (wokeAt === null || visitedAt >= Date.parse(wokeAt)) &&
    work.moving &&
    !work.waiting &&
    work.endedAt <= repliedAt
  );
}
