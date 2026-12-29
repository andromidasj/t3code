import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";

import { inboxThreadRequest } from "./inbox.logic";
import { isThreadRunning } from "./sidebarHierarchy";
import type { ThreadAsk } from "./threadAsks.logic";

/** Why a thread needs the user, the most urgent first. */
export type ThreadNeedKind = "approval" | "input" | "ask" | "failed" | "reply";

export interface ThreadNeed {
  readonly kind: ThreadNeedKind;
  /** When the oldest thing it waits with began, in epoch milliseconds. */
  readonly since: number;
  /** How many asks are open in it. */
  readonly asks: number;
  /** It waits only with its asks, so skipping them all leaves nothing in it for now. */
  readonly onlyAsks: boolean;
}

const ms = (value: string | null | undefined): number => Date.parse(value ?? "");
const known = (value: number, fallback: number) => (Number.isNaN(value) ? fallback : value);

/**
 * Whether a thread needs the user in a Space whose threads are the inbox: an open ask, a pending
 * request, a failed run they haven't written after, or an unread reply in a thread they started or
 * wrote in. Reading clears only the last. A bot's hidden `lane` needs them only for an ask or a request.
 */
export function threadNeed(input: {
  readonly thread: EnvironmentThreadShell;
  readonly asks: readonly ThreadAsk[];
  readonly lastVisitedAt: string | undefined;
  readonly lane: boolean;
  readonly now: string;
}): ThreadNeed | null {
  const { thread, asks } = input;
  if (
    thread.deletedAt !== null ||
    thread.archivedAt !== null ||
    thread.settledOverride === "settled" ||
    effectiveSnoozed(thread, { now: input.now })
  ) {
    return null;
  }
  const since: number[] = asks.map((ask) => ask.since);
  const request = inboxThreadRequest(thread);
  const created = ms(thread.createdAt);
  if (request !== null) since.push(known(ms(request.at), created));
  const run = thread.latestRun;
  let ended: "failed" | "reply" | null = null;
  if (!input.lane && run !== null && !isThreadRunning(thread)) {
    const endedAt = known(ms(run.completedAt ?? run.startedAt ?? run.requestedAt), created);
    if (run.status === "failed") {
      // A usage limit that resumes by itself needs nobody.
      const resumes = thread.limitRecovery?.autoResume === true;
      const wroteAfter = known(ms(thread.latestUserMessageAt), 0) > endedAt;
      if (!resumes && !wroteAfter) ended = "failed";
    } else if (
      (thread.source.createdBy === "user" || thread.latestUserAuthoredMessageAt != null) &&
      hasUnseenCompletion({ ...thread, lastVisitedAt: input.lastVisitedAt })
    ) {
      ended = "reply";
    }
    if (ended !== null) since.push(endedAt);
  }
  const kind: ThreadNeedKind | null =
    request !== null
      ? request.kind === "approval"
        ? "approval"
        : "input"
      : asks.length > 0
        ? "ask"
        : ended;
  return kind === null
    ? null
    : {
        kind,
        since: Math.min(...since),
        asks: asks.length,
        onlyAsks: request === null && ended === null,
      };
}

export type ThreadNeeds = ReadonlyMap<string, ThreadNeed>;

/** Where the open thread's row was when it was opened, which it keeps while it stays open. */
export interface HeldRow {
  readonly key: string;
  readonly list: "needs" | "rest" | "working";
  readonly index: number;
  readonly since: number;
}

export interface ThreadsInboxLists<T> {
  /** What needs the user, the oldest wait first. */
  readonly needs: readonly T[];
  readonly rest: readonly T[];
  readonly working: readonly T[];
}

/**
 * A Space's one list: the threads that need the user, the oldest wait first, so a new one never
 * renumbers those above it, then the others in the order they came. The held row stays where it
 * was whatever its thread does meanwhile.
 */
export function threadsInboxLists<T>(input: {
  readonly listed: readonly T[];
  readonly working: readonly T[];
  /** Threads the list leaves out unless they need the user. */
  readonly hidden: readonly T[];
  readonly needs: ThreadNeeds;
  readonly held: HeldRow | null;
  readonly keyOf: (thread: T) => string;
}): ThreadsInboxLists<T> {
  const { needs, held, keyOf } = input;
  const byKey = new Map<string, T>();
  for (const thread of [...input.listed, ...input.working]) byKey.set(keyOf(thread), thread);
  for (const thread of input.hidden) {
    const key = keyOf(thread);
    if (needs.has(key) || key === held?.key) byKey.set(key, thread);
  }
  const heldThread = held === null ? undefined : byKey.get(held.key);
  const isHeld = (key: string) => heldThread !== undefined && key === held?.key;
  const waiting = [...byKey]
    .flatMap(([key, thread]) => {
      const since = isHeld(key)
        ? held?.list === "needs"
          ? held.since
          : undefined
        : needs.get(key)?.since;
      return since === undefined ? [] : [{ key, thread, since }];
    })
    .toSorted((a, b) => a.since - b.since || (a.key < b.key ? -1 : 1));
  const others = (threads: readonly T[], list: HeldRow["list"]) => {
    const rows = threads.filter((thread) => !needs.has(keyOf(thread)) && !isHeld(keyOf(thread)));
    return heldThread === undefined || held?.list !== list
      ? rows
      : rows.toSpliced(Math.min(held.index, rows.length), 0, heldThread);
  };
  return {
    needs: waiting.map((row) => row.thread),
    rest: others(input.listed, "rest"),
    working: others(input.working, "working"),
  };
}

/** The place `key` has in the lists now, to hold it there; null when it isn't in them. */
export function heldRow<T>(
  lists: ThreadsInboxLists<T>,
  needs: ThreadNeeds,
  key: string,
  keyOf: (thread: T) => string,
): HeldRow | null {
  for (const list of ["needs", "rest", "working"] as const) {
    const index = lists[list].findIndex((thread) => keyOf(thread) === key);
    if (index >= 0) return { key, list, index, since: needs.get(key)?.since ?? 0 };
  }
  return null;
}

/**
 * The next thread that needs the user after `current` in the order shown, from the top again past
 * its end; null when no other does.
 */
export function nextNeedingKey(input: {
  readonly order: readonly string[];
  readonly current: string | null;
  readonly needs: ThreadNeeds;
  /** Threads whose asks the user skipped for now, which anything else still brings back. */
  readonly skipped: ReadonlySet<string>;
}): string | null {
  const { order, current } = input;
  const at = current === null ? -1 : order.indexOf(current);
  return (
    [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))].find(
      (key) =>
        key !== current && input.needs.has(key) && !passesOver(key, input.needs, input.skipped),
    ) ?? null
  );
}

/** Whether moving on passes the thread over: it waits only with asks the user skipped. */
export const passesOver = (
  key: string,
  needs: ThreadNeeds,
  skipped: ReadonlySet<string>,
): boolean => skipped.has(key) && needs.get(key)?.onlyAsks === true;
