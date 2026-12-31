import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { adjacentGroupMembers } from "@t3tools/client-runtime/state/thread-groups";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";

import { threadRequest } from "./threadRequest.logic";
import { isThreadRunning, sidebarThreadKey, type SidebarHierarchyThread } from "./sidebarHierarchy";
import type { ThreadAsk } from "./threadAsks.logic";
import { withoutWatches } from "./threadWaits.logic";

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

/** When its latest run failed, in epoch milliseconds, unless the user wrote after or it resumes. */
function failedAt(thread: EnvironmentThreadShell): number | null {
  const run = thread.latestRun;
  if (run?.status !== "failed" || isThreadRunning(thread)) return null;
  // A usage limit that resumes by itself needs nobody.
  if (thread.limitRecovery?.autoResume === true) return null;
  const at = known(ms(run.completedAt ?? run.startedAt ?? run.requestedAt), ms(thread.createdAt));
  return known(ms(thread.latestUserMessageAt), 0) > at ? null : at;
}

/**
 * Whether a thread needs the user: an open ask, a pending
 * request, a failed run they haven't written after, or an unread reply in a thread they started or
 * wrote in, or that only they read. Reading clears only the last. A bot's hidden `lane` needs them
 * only for an ask or a request.
 */
export function threadNeed(input: {
  readonly thread: EnvironmentThreadShell;
  readonly asks: readonly ThreadAsk[];
  readonly lastVisitedAt: string | undefined;
  readonly lane: boolean;
  /** A bot opened it and no other thread reads it (threadsReadByUser). */
  readonly readByUser?: boolean;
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
  const request = threadRequest(thread);
  const created = ms(thread.createdAt);
  if (request !== null) since.push(known(ms(request.at), created));
  const run = thread.latestRun;
  let ended: "failed" | "reply" | null = null;
  if (!input.lane && run !== null && !isThreadRunning(withoutWatches(thread))) {
    const endedAt = known(ms(run.completedAt ?? run.startedAt ?? run.requestedAt), created);
    if (run.status === "failed") {
      if (failedAt(thread) !== null) ended = "failed";
    } else if (
      (input.readByUser === true ||
        thread.source.createdBy === "user" ||
        thread.latestUserAuthoredMessageAt != null) &&
      hasUnseenCompletion({
        ...thread,
        // Nobody opened a bot's thread by starting it, so one never opened is unread.
        lastVisitedAt:
          input.lastVisitedAt ?? (input.readByUser === true ? thread.createdAt : undefined),
      })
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

/** What needs the user orders the list, so nothing in it moves by hand. */
export const LIST_SORTS_BY_NEED: boolean = true;

/** Since when it waits, or its index among those that don't; null: wherever it belongs now. */
type HeldPlace = { readonly since: number } | { readonly index: number } | null;

/** The lists a thread that needs nobody can be in instead. */
type Shelf = "waiting" | "working";

/** Where the open thread's row was when it was opened, which it keeps while it stays open. */
export interface HeldRow {
  readonly key: string;
  readonly list: "listed" | Shelf;
  /** Its place in its group, and its group's in the list; a thread without a group is its own. */
  readonly row: HeldPlace;
  readonly block: HeldPlace;
  /** Its group, and whether it is pinned: changing either moves the row at once. */
  readonly filed: string;
}

export interface ThreadsInboxLists<T> {
  /** Pinned threads and whole groups with a pinned member, in the order of the pins. */
  readonly pinned: readonly T[];
  readonly listed: readonly T[];
  readonly waiting: readonly T[];
  readonly working: readonly T[];
  readonly held: HeldRow | null;
}

type InboxThread = Pick<SidebarHierarchyThread, "environmentId" | "id" | "group">;

/** What waits, the oldest first, so a new wait never moves those above it; then the rest as they came. */
function byWait<T>(
  items: readonly { readonly key: string; readonly item: T; readonly since: number | null }[],
  held: { readonly key: string; readonly place: HeldPlace } | null,
): T[] {
  const place = held?.place ?? null;
  const heldItem = place === null ? undefined : items.find((entry) => entry.key === held?.key);
  const others = items.filter((entry) => entry !== heldItem);
  const waiting = others.flatMap(({ since, ...entry }) =>
    since === null ? [] : [{ ...entry, since }],
  );
  const quiet = others.filter((entry) => entry.since === null);
  if (heldItem !== undefined && place !== null) {
    if ("since" in place) waiting.push({ ...heldItem, since: place.since });
    else quiet.splice(place.index, 0, heldItem);
  }
  waiting.sort((a, b) => a.since - b.since || (a.key < b.key ? -1 : 1));
  return [...waiting, ...quiet].map((entry) => entry.item);
}

/**
 * A Space's one list: the pins, each with its whole group, then groups and other threads by oldest
 * wait, as inside a group too. What works, or waits for someone else, has its own list, pinned or
 * grouped or not. The open thread's row, and its group, stay where they were unless the user pins
 * or regroups it.
 */
export function threadsInboxLists<T extends InboxThread>(input: {
  /** In the order of the pins, those at work too. */
  readonly pinned: readonly T[];
  readonly active: readonly T[];
  readonly waiting: readonly T[];
  readonly working: readonly T[];
  /** Threads the list leaves out unless they need the user. */
  readonly hidden: readonly T[];
  readonly needs: ThreadNeeds;
  readonly openKey: string | null;
  readonly held: HeldRow | null;
}): ThreadsInboxLists<T> {
  const { needs, openKey } = input;
  const blockOf = (thread: T) => thread.group?.id ?? sidebarThreadKey(thread);
  const byKey = new Map<string, T>();
  for (const thread of [...input.pinned, ...input.active, ...input.waiting, ...input.working]) {
    byKey.set(sidebarThreadKey(thread), thread);
  }
  for (const thread of input.hidden) {
    const key = sidebarThreadKey(thread);
    if (needs.has(key) || (key === openKey && key === input.held?.key)) byKey.set(key, thread);
  }
  const pinnedBlocks = new Set(input.pinned.map(blockOf));
  const open = openKey === null ? undefined : byKey.get(openKey);
  const filed =
    open === undefined ? "" : `${pinnedBlocks.has(blockOf(open)) ? "pinned" : ""}:${blockOf(open)}`;
  let held = open !== undefined && input.held?.key === openKey ? input.held : null;
  if (held !== null && held.filed !== filed) {
    held = held.list === "listed" ? { ...held, row: null, block: null, filed } : null;
  }

  const shelvedKeys = new Set([...input.waiting, ...input.working].map(sidebarThreadKey));
  const blocks = new Map<string, T[]>();
  for (const [key, thread] of byKey) {
    if (key === held?.key ? held.list !== "listed" : shelvedKeys.has(key) && !needs.has(key)) {
      continue;
    }
    const block = blocks.get(blockOf(thread));
    if (block) block.push(thread);
    else blocks.set(blockOf(thread), [thread]);
  }
  const sinceOf = (thread: T) => needs.get(sidebarThreadKey(thread))?.since ?? null;
  const blockSince = (threads: readonly T[]) => {
    const since = threads.flatMap((thread) => sinceOf(thread) ?? []);
    return since.length === 0 ? null : Math.min(...since);
  };
  const rowsOf = (threads: readonly T[]) =>
    byWait(
      threads.map((item) => ({ key: sidebarThreadKey(item), item, since: sinceOf(item) })),
      held === null ? null : { key: held.key, place: held.row },
    );
  const loose = byWait(
    [...blocks]
      .filter(([key]) => !pinnedBlocks.has(key))
      .map(([key, item]) => ({ key, item, since: blockSince(item) })),
    held === null || open === undefined ? null : { key: blockOf(open), place: held.block },
  );
  const shelf = (name: Shelf) => {
    const threads = input[name].filter((thread) => {
      const key = sidebarThreadKey(thread);
      return key !== held?.key && !needs.has(key);
    });
    if (held?.list === name && open !== undefined) {
      const at = held.row !== null && "index" in held.row ? held.row.index : threads.length;
      threads.splice(at, 0, open);
    }
    return adjacentGroupMembers(threads);
  };
  const lists = {
    pinned: [...pinnedBlocks].flatMap((key) => rowsOf(blocks.get(key) ?? [])),
    listed: loose.flatMap(rowsOf),
    waiting: shelf("waiting"),
    working: shelf("working"),
  };
  if (open === undefined) return { ...lists, held: null };
  if (held?.row != null) return { ...lists, held };

  // The place it has now, to hold it there from here on.
  for (const list of ["waiting", "working"] as const) {
    const index = lists[list].indexOf(open);
    if (index < 0) continue;
    return { ...lists, held: { key: openKey!, list, row: { index }, block: { index }, filed } };
  }
  const group = rowsOf(blocks.get(blockOf(open))!);
  const placeIn = <I>(items: readonly I[], item: I, since: (item: I) => number | null) => {
    const own = since(item);
    return own !== null
      ? { since: own }
      : { index: Math.max(0, items.filter((entry) => since(entry) === null).indexOf(item)) };
  };
  return {
    ...lists,
    held: {
      key: openKey!,
      list: "listed",
      row: placeIn(group, open, sinceOf),
      block: placeIn(loose, blocks.get(blockOf(open))!, blockSince),
      filed,
    },
  };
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

/**
 * The questions in a folded group's threads, a pending request counted as one, to show on its
 * heading; else a failed run in it, which reading doesn't clear.
 */
export function groupNeed(keys: readonly string[], needs: ThreadNeeds): number | "failed" | null {
  let questions = 0;
  let failed = false;
  for (const key of keys) {
    const need = needs.get(key);
    if (need === undefined) continue;
    questions += need.asks + (need.kind === "approval" || need.kind === "input" ? 1 : 0);
    failed ||= need.kind === "failed";
  }
  return questions > 0 ? questions : failed ? "failed" : null;
}

/** Whether moving on passes the thread over: it waits only with asks the user skipped. */
export const passesOver = (
  key: string,
  needs: ThreadNeeds,
  skipped: ReadonlySet<string>,
): boolean => skipped.has(key) && needs.get(key)?.onlyAsks === true;
