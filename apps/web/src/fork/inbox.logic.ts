import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";

import { resolveThreadLastVisitedAt } from "~/components/Sidebar.logic";

import {
  boardItemDomain,
  boardItemMatchesTags,
  findBoardItem,
  isBoardTagFilterActive,
  parseBoardItemKey,
  rankBoardItems,
  type BoardItemRow,
  type BoardTagFilter,
} from "./board.logic";
import { boardThreadLinkRef } from "./boardAnswer.logic";
import type { BoardData, BoardDesk, BoardDomain, BoardItem, BoardWorkRow } from "./boardData";
import {
  findBoardSentAnswer,
  type BoardSentAnswer,
  type BoardSentAnswers,
} from "./boardSentAnswers";
import type { ThreadPlacementOverrides } from "./forkSettings";
import { standingInboxMove, type InboxMoveRecords } from "./inboxMoves.logic";
import { isLiveThread } from "./liveThreads.logic";
import {
  isBackgroundBotThread,
  isHumanThread,
  isThreadRunning,
  isWaitingOnUser,
  sidebarThreadKey,
} from "./sidebarHierarchy";
import {
  indexLineageThreads,
  isForkListedLineage,
  lineageAncestorKeys,
  type LauncherEdges,
} from "./sidebarLineage";

/** The Inbox's tabs, in header order. */
export const INBOX_TABS = ["needs", "running", "snoozed", "closed"] as const;
export type InboxTab = (typeof INBOX_TABS)[number];

const isInboxTab = (value: unknown): value is InboxTab =>
  typeof value === "string" && (INBOX_TABS as ReadonlyArray<string>).includes(value);

/** Tabs earlier builds wrote to URLs and this device's storage, by the tab that lists them now. */
const RENAMED_TABS: Readonly<Record<string, InboxTab>> = { parked: "snoozed", inflight: "running" };

/** A tab read from a URL or this device's storage, earlier builds' names included. */
export const readInboxTab = (value: unknown): InboxTab | undefined =>
  typeof value === "string" && Object.hasOwn(RENAMED_TABS, value)
    ? RENAMED_TABS[value]
    : isInboxTab(value)
      ? value
      : undefined;

export interface InboxItemEntry {
  readonly kind: "item";
  readonly key: string;
  readonly row: BoardItemRow;
  /** The answer sent from this Mac while it still stands, for a Running card. */
  readonly sent: BoardSentAnswer | null;
  /** When the row last changed: the answer going out, else the bot's last check. */
  readonly at: string | null;
  /** When a snoozed ask comes back: this Mac's snooze, else the Board's start time; null for
   * one with no wake time. */
  readonly wakeAt: string | null;
}

export interface InboxReplyEntry {
  readonly kind: "reply";
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly at: string | null;
}

export type InboxEntry = InboxItemEntry | InboxReplyEntry;

/** One of the Space's top-level threads at work, its background lanes nested under it. */
export interface InboxThreadEntry {
  readonly kind: "thread";
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  /** Its lanes running or waiting; the thread itself may be idle while they work. */
  readonly lanes: number;
  /** Waiting on the user, another thread or a queue, rather than generating. */
  readonly waiting: boolean;
  /** The latest activity of the thread or its working lanes. */
  readonly at: string | null;
}

/** A row of the Board's work table: work under way outside the Inbox's asks. */
export interface InboxWorkEntry {
  readonly kind: "work";
  readonly key: string;
  readonly desk: BoardDesk;
  readonly row: BoardWorkRow;
}

export type InboxProgressEntry = InboxItemEntry | InboxThreadEntry;

/** An ask that left the Board lately: closed by its desk, or answered here and gone since. */
export interface InboxClosedAsk {
  readonly kind: "closed";
  /** Its desk and item, as the Board keys it. */
  readonly key: string;
  readonly desk: BoardDesk;
  readonly ask: string;
  readonly summary: string;
  /** The answer sent from this Mac, when the desk lists no close of its own. */
  readonly answer: string | null;
  readonly domain: string | null;
  readonly labels: ReadonlyArray<string>;
  /** The thread it was worked in, which the row opens. */
  readonly thread: { readonly environmentId: string; readonly threadId: string } | null;
  readonly at: string;
}

/** One of the Space's own threads, settled lately. */
export interface InboxSettledEntry {
  readonly kind: "settled";
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly at: string;
}

export type InboxClosedEntry = InboxClosedAsk | InboxSettledEntry;

/** What the Running tab lists, in its order. Each group is newest activity first. */
export interface InboxInflight {
  /** Working asks the bot hasn't looked at for 3 hours, and work idle for 2 days. */
  readonly stuck: ReadonlyArray<InboxProgressEntry>;
  /** Answered from this Mac while that answer still stands, or `status: working`. */
  readonly acting: ReadonlyArray<InboxItemEntry>;
  readonly running: ReadonlyArray<InboxThreadEntry>;
  /** The Board's work rows, in its order. */
  readonly others: ReadonlyArray<InboxWorkEntry>;
}

const NO_INFLIGHT: InboxInflight = { stuck: [], acting: [], running: [], others: [] };

export interface InboxModel {
  /** In compareInboxUrgency's order. */
  readonly needs: ReadonlyArray<InboxItemEntry>;
  readonly replies: ReadonlyArray<InboxReplyEntry>;
  readonly inflight: InboxInflight;
  /**
   * Snoozed or parked from this Mac, a start still ahead, `when: later`, or not ready: the ones
   * with a wake time first, soonest first, then the rest, oldest first.
   */
  readonly snoozed: ReadonlyArray<InboxItemEntry>;
  /** Snoozed's asks whose bot isn't ready (a banner says why), which waking can't bring back. */
  readonly notReady: ReadonlyArray<InboxItemEntry>;
  /** What finished in the last 7 days, newest first. */
  readonly closed: ReadonlyArray<InboxClosedEntry>;
}

export const EMPTY_INBOX: InboxModel = {
  needs: [],
  replies: [],
  inflight: NO_INFLIGHT,
  snoozed: [],
  notReady: [],
  closed: [],
};

const time = (iso: string | null | undefined) => {
  const value = iso ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(value) ? 0 : value;
};

/** Whichever of two ISO times is later; null when neither is set. */
const latest = (a: string | null, b: string | null) =>
  a === null ? b : b === null ? a : time(a) >= time(b) ? a : b;

export interface InboxThreadRules {
  readonly now: string;
  readonly localLastVisitedAt: Readonly<Record<string, string>>;
  readonly placementOverrides?: ThreadPlacementOverrides;
  readonly launchedLanes?: LauncherEdges;
}

/**
 * A thread the user started or wrote in whose latest run finished with a reply they have not opened since:
 * not a bot's background lane, not running, not waiting on them, and its run not stopped or failed.
 */
function isUnseenReply(thread: EnvironmentThreadShell, rules: InboxThreadRules): boolean {
  if (thread.deletedAt !== null) return false;
  // The user started it or wrote in it; a bot's own lanes and reports are neither.
  if (thread.source.createdBy !== "user" && thread.latestUserAuthoredMessageAt == null)
    return false;
  if (!isLiveThread(thread, rules.now)) return false;
  if (!isHumanThread(thread, rules.placementOverrides, rules.launchedLanes)) return false;
  if (isThreadRunning(thread) || isWaitingOnUser(thread)) return false;
  if (thread.latestRun?.status !== "completed") return false;
  return hasUnseenCompletion({
    ...thread,
    lastVisitedAt: resolveThreadLastVisitedAt(
      thread.lastVisitedAt,
      rules.localLastVisitedAt[sidebarThreadKey(thread)],
    ),
  });
}

const ASK_STUCK_MS = 3 * 60 * 60 * 1000;
const WORK_STUCK_MS = 2 * 24 * 60 * 60 * 1000;

/** A working ask nothing has touched for 3 hours: no check by the bot, no answer from here. */
export const isStuckAsk = (entry: Pick<InboxItemEntry, "at">, now: number) =>
  entry.at !== null && now - time(entry.at) >= ASK_STUCK_MS;

/** Work running or waiting with no activity for 2 days. */
export const isStuckWork = (entry: Pick<InboxThreadEntry, "at">, now: number) =>
  entry.at !== null && now - time(entry.at) >= WORK_STUCK_MS;

/** Running or waiting, the way Home reads it, else null. */
function threadWork(thread: EnvironmentThreadShell): "running" | "waiting" | null {
  const run = thread.latestRun;
  if (isWaitingOnUser(thread)) return "waiting";
  if (!threadRuntimeIsActive(thread.runtime) && !isThreadRunning(thread)) return null;
  return thread.blockedOnThreadWait ||
    thread.runtime?.status === "waiting" ||
    run?.status === "waiting" ||
    run?.status === "queued" ||
    run?.status === "completed"
    ? "waiting"
    : "running";
}

/** When the thread last moved: an update, its run asking, starting or ending, or a question. */
function threadActivityAt(thread: EnvironmentThreadShell): string | null {
  const run = thread.latestRun;
  return [
    thread.updatedAt,
    run?.requestedAt,
    run?.startedAt,
    run?.completedAt,
    thread.pendingUserInputAt,
  ].reduce<string | null>((newest, value) => latest(newest, value ?? null), null);
}

/**
 * The Space's threads at work, one row per top-level thread: a bot's lane counts under the
 * nearest thread above it that isn't a lane itself, the way the sidebar nests them.
 */
function inboxRunningWork(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  rules: InboxThreadRules,
): InboxThreadEntry[] {
  const index = indexLineageThreads(threads);
  const isLane = (thread: EnvironmentThreadShell) =>
    isBackgroundBotThread(thread, rules.placementOverrides, rules.launchedLanes);
  const groups = new Map<string, { at: string | null; waiting: boolean; lanes: number }>();
  for (const thread of threads) {
    if (thread.deletedAt !== null || !isLiveThread(thread, rules.now)) continue;
    const work = threadWork(thread);
    if (work === null) continue;
    const key = sidebarThreadKey(thread);
    const ancestors = isLane(thread) ? lineageAncestorKeys(thread, index, rules.launchedLanes) : [];
    const top =
      ancestors.find((candidate) => !isLane(index.get(candidate)!)) ?? ancestors.at(-1) ?? key;
    const group = groups.get(top) ?? { at: null, waiting: true, lanes: 0 };
    groups.set(top, {
      at: latest(group.at, threadActivityAt(thread)),
      waiting: group.waiting && work === "waiting",
      lanes: group.lanes + Number(top !== key),
    });
  }
  return [...groups].flatMap(([key, group]) => {
    const thread = index.get(key);
    return thread === undefined ? [] : [{ kind: "thread" as const, key, thread, ...group }];
  });
}

const CLOSED_FOR_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * What finished in the Space in the last 7 days, newest first: each desk's `done` list, asks
 * answered from this Mac that have left the Board since (the record a desk without `done` has),
 * and the Space's own threads settled in that time. An ask both closed and answered is listed
 * once, as its desk closed it.
 */
function inboxClosed(
  data: BoardData | null,
  sent: BoardSentAnswers,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  rules: InboxThreadRules,
): InboxClosedEntry[] {
  const now = time(rules.now);
  const recent = (at: string) => now - time(at) <= CLOSED_FOR_MS;
  const desks = new Map((data?.desks ?? []).map((desk) => [desk.slug, desk]));
  const asks = new Map<string, InboxClosedAsk>();
  for (const desk of desks.values()) {
    for (const done of desk.done) {
      const key = `${desk.slug}/${done.id}`;
      if (!recent(done.closedAt) || asks.has(key)) continue;
      asks.set(key, {
        kind: "closed",
        key,
        desk,
        ask: done.ask,
        summary: done.summary,
        answer: null,
        domain: done.domain,
        labels: done.labels,
        thread: boardThreadLinkRef(done.thread),
        at: done.closedAt,
      });
    }
  }
  for (const [key, answer] of Object.entries(sent)) {
    const desk = desks.get(parseBoardItemKey(key)?.deskSlug ?? "");
    if (desk === undefined || answer.ask === undefined || asks.has(key)) continue;
    if (!recent(answer.sentAt) || findBoardItem(data, key) !== null) continue;
    asks.set(key, {
      kind: "closed",
      key,
      desk,
      ask: answer.ask,
      summary: "",
      answer: answer.answer,
      domain: answer.domain ?? null,
      labels: answer.labels ?? [],
      thread: { environmentId: answer.environmentId, threadId: answer.threadId },
      at: answer.sentAt,
    });
  }
  const settled = threads.flatMap((thread): InboxSettledEntry[] =>
    thread.deletedAt === null &&
    thread.settledOverride === "settled" &&
    thread.settledAt !== null &&
    recent(thread.settledAt) &&
    isForkListedLineage(thread) &&
    isHumanThread(thread, rules.placementOverrides, rules.launchedLanes)
      ? [{ kind: "settled", key: sidebarThreadKey(thread), thread, at: thread.settledAt }]
      : [],
  );
  return [...asks.values(), ...settled].toSorted((a, b) => time(b.at) - time(a.at));
}

/** An ask Running lists: an answer from this Mac still stands, or the bot works on it. */
export const isInboxAskInProgress = (
  item: Pick<BoardItem, "status">,
  sent: BoardSentAnswer | null,
): boolean => sent !== null || item.status === "working";

const isUrgent = (item: Pick<BoardItem, "labels">) => item.labels.includes("urgent");

const hasStarted = (item: Pick<BoardItem, "startsAt">, now: number) =>
  item.startsAt !== null && time(item.startsAt) <= now;

type UrgencyFields = Pick<
  BoardItem,
  "labels" | "when" | "startsAt" | "unblocks" | "reach" | "checked"
>;

/** Snoozed's order: wake times soonest first, then the asks without one, oldest first. */
function compareSnoozed(a: InboxItemEntry, b: InboxItemEntry): number {
  if (a.wakeAt !== null || b.wakeAt !== null) {
    if (a.wakeAt === null) return 1;
    if (b.wakeAt === null) return -1;
    return time(a.wakeAt) - time(b.wakeAt);
  }
  // An ask the bot never checked sorts as the newest.
  const age = (entry: InboxItemEntry) => (entry.at === null ? Infinity : time(entry.at));
  return age(a) - age(b);
}

/**
 * The order Needs you lists, steps and advances in: `urgent` first, then `now` (or a start
 * that has passed) before `anytime`, then what unblocks the most, then the oldest. Ties keep
 * the Board's order.
 */
export function compareInboxUrgency(a: UrgencyFields, b: UrgencyFields, now: number): number {
  const nowRank = (item: UrgencyFields) => (item.when === "now" || hasStarted(item, now) ? 0 : 1);
  // An item the bot never checked sorts as the newest.
  const age = (item: UrgencyFields) => (item.checked === null ? Infinity : time(item.checked));
  return (
    Number(isUrgent(b)) - Number(isUrgent(a)) ||
    nowRank(a) - nowRank(b) ||
    b.unblocks.length - a.unblocks.length ||
    b.reach - a.reach ||
    age(a) - age(b)
  );
}

export type InboxPriority = 1 | 2 | 3 | 4;

/** A row's bars: urgent or past its start 4, `now` 3, unblocking others 2, else 1. */
export function inboxPriority(
  item: Pick<BoardItem, "labels" | "when" | "startsAt" | "unblocks">,
  now: number,
): InboxPriority {
  if (isUrgent(item) || hasStarted(item, now)) return 4;
  if (item.when === "now") return 3;
  return item.unblocks.length > 0 ? 2 : 1;
}

/**
 * The Inbox of one Space: its Board items split by what they need from the user now, and the
 * user's own threads with a reply they have not seen. `data` is already narrowed to the Space and
 * has this Mac's answers laid over it (useAnsweredBoardData), so an answered item reads as working.
 * A snooze, park or unpark sent from this Mac places its ask until the Board catches up.
 */
export function buildInbox(input: {
  readonly data: BoardData | null;
  readonly sent: BoardSentAnswers;
  readonly moves: InboxMoveRecords;
  /** The Space's threads. */
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly rules: InboxThreadRules;
}): InboxModel {
  const lists = rankBoardItems(input.data);
  const now = time(input.rules.now);
  const entry = (row: BoardItemRow): InboxItemEntry => {
    const sent = findBoardSentAnswer(input.sent, row.key, row.item);
    return {
      kind: "item",
      key: row.key,
      row,
      sent,
      at: latest(row.item.checked, sent?.sentAt ?? null),
      wakeAt: null,
    };
  };
  const startsLater = (row: BoardItemRow) =>
    row.item.startsAt !== null && time(row.item.startsAt) > now;
  const needs: InboxItemEntry[] = [];
  const acting: InboxItemEntry[] = [];
  const snoozed: InboxItemEntry[] = [];
  const notReady: InboxItemEntry[] = [];
  for (const row of [...lists.ready, ...lists.inProgress, ...lists.later, ...lists.notReady]) {
    const listed = entry(row);
    // An answer that still locks the ask (findBoardSentAnswer) lists under Running, whatever moved it.
    if (isInboxAskInProgress(row.item, listed.sent)) {
      acting.push(listed);
      continue;
    }
    const answeredAt = input.sent[row.key]?.sentAt ?? null;
    const move = standingInboxMove(input.moves, row.key, row.item, now, answeredAt);
    if (move?.kind === "snooze") snoozed.push({ ...listed, wakeAt: move.until });
    else if (move?.kind === "park") snoozed.push(listed);
    else if (move?.kind === "unpark") needs.push(listed);
    else if (row.item.when === "later") snoozed.push(listed);
    else if (row.item.banner !== null) notReady.push(listed);
    else if (startsLater(row)) snoozed.push({ ...listed, wakeAt: row.item.startsAt });
    else needs.push(listed);
  }
  const replies = input.threads
    .filter((thread) => isUnseenReply(thread, input.rules))
    .map((thread): InboxReplyEntry => ({
      kind: "reply",
      key: sidebarThreadKey(thread),
      thread,
      at: thread.latestRun?.completedAt ?? null,
    }))
    .toSorted((a, b) => time(b.at) - time(a.at));
  const newestFirst = <T extends { readonly at: string | null }>(entries: ReadonlyArray<T>) =>
    entries.toSorted((a, b) => time(b.at) - time(a.at));
  const running = inboxRunningWork(input.threads, input.rules);
  const others = (input.data?.desks ?? []).flatMap((desk) =>
    desk.rows.map((row): InboxWorkEntry => ({
      kind: "work",
      key: `${desk.slug}#${row.id}`,
      desk,
      row,
    })),
  );
  return {
    needs: needs.toSorted((a, b) => compareInboxUrgency(a.row.item, b.row.item, now)),
    replies,
    inflight: {
      stuck: newestFirst([
        ...acting.filter((entry) => isStuckAsk(entry, now)),
        ...running.filter((entry) => isStuckWork(entry, now)),
      ]),
      acting: newestFirst(acting.filter((entry) => !isStuckAsk(entry, now))),
      running: newestFirst(running.filter((entry) => !isStuckWork(entry, now))),
      others,
    },
    snoozed: [...snoozed, ...notReady].toSorted(compareSnoozed),
    notReady,
    closed: inboxClosed(input.data, input.sent, input.threads, input.rules),
  };
}

const isItem = (entry: { readonly kind: string }): entry is InboxItemEntry => entry.kind === "item";

/** A tab's asks, top to bottom. Closed has none. */
export function inboxTabItems(model: InboxModel, tab: InboxTab): ReadonlyArray<InboxItemEntry> {
  switch (tab) {
    case "closed":
      return [];
    case "running":
      return [...model.inflight.stuck.filter(isItem), ...model.inflight.acting];
    default:
      return model[tab];
  }
}

/**
 * A card Running lists: an answered ask a bot is acting on, the one kind so far. Another kind
 * (scheduled work, say) joins this union and inboxRunningEntries.
 */
export type InboxRunningEntry = InboxItemEntry;

/** Running's cards, in the order its steps take them: stuck asks first, then newest activity. */
export const inboxRunningEntries = (model: InboxModel): ReadonlyArray<InboxRunningEntry> =>
  inboxTabItems(model, "running");

/** A row the domain and label picks apply to. */
type InboxTaggedEntry = InboxItemEntry | InboxWorkEntry | InboxClosedAsk;

const entryTags = (entry: InboxTaggedEntry): Pick<BoardItem, "domain" | "labels"> =>
  entry.kind === "item"
    ? entry.row.item
    : entry.kind === "closed"
      ? entry
      : { domain: entry.row.domain ?? null, labels: entry.row.labels ?? [] };

const entryDesk = (entry: InboxTaggedEntry) =>
  entry.kind === "item" ? entry.row.desk : entry.desk;

const isClosedAsk = (entry: InboxClosedEntry): entry is InboxClosedAsk => entry.kind === "closed";

/** The rows of a tab the picks apply to: every row but threads. */
function inboxTabTagged(model: InboxModel, tab: InboxTab): ReadonlyArray<InboxTaggedEntry> {
  switch (tab) {
    case "running":
      return [...inboxTabItems(model, tab), ...model.inflight.others];
    case "closed":
      return model.closed.filter(isClosedAsk);
    default:
      return inboxTabItems(model, tab);
  }
}

/** The tabs that list live asks: Closed lists what left the Board. */
export type InboxAskTab = Exclude<InboxTab, "closed">;

const ASK_TABS = INBOX_TABS.filter((tab): tab is InboxAskTab => tab !== "closed");

/** The tab an ask sits in now and its entry there, or null when the Inbox doesn't list it. */
export function findInboxAsk(
  model: InboxModel,
  key: string,
): { readonly tab: InboxAskTab; readonly entry: InboxItemEntry } | null {
  for (const tab of ASK_TABS) {
    const entry = inboxTabItems(model, tab).find((candidate) => candidate.key === key);
    if (entry !== undefined) return { tab, entry };
  }
  return null;
}

/** The tab an ask sits in now, or null when the Inbox doesn't list it. */
export const inboxAskTab = (model: InboxModel, key: string): InboxAskTab | null =>
  findInboxAsk(model, key)?.tab ?? null;

/** Where an ask sits: its tab, or Snoozed's not-ready asks; null when the Inbox doesn't list it. */
export function inboxAskPlace(model: InboxModel, key: string): InboxAskTab | "notReady" | null {
  return model.notReady.some((entry) => entry.key === key) ? "notReady" : inboxAskTab(model, key);
}

/**
 * Where an ask is listed, which decides how it can move: Needs you, Snoozed's asks with a wake
 * time and without one, and its not-ready ones, which waking can't bring back. Running asks
 * have an answer standing, so they don't move (null), nor do asks the Inbox doesn't list.
 */
export type InboxMovePlace = "needs" | "snoozed" | "noWakeTime" | "notReady";

export function inboxMovePlace(model: InboxModel, key: string): InboxMovePlace | null {
  if (model.notReady.some((entry) => entry.key === key)) return "notReady";
  const snoozed = model.snoozed.find((entry) => entry.key === key);
  if (snoozed !== undefined) return snoozed.wakeAt === null ? "noWakeTime" : "snoozed";
  return model.needs.some((entry) => entry.key === key) ? "needs" : null;
}

/** Snoozed, with a wake time or without: Wake now brings it back. */
export const isAsleep = (place: InboxMovePlace | null): boolean =>
  place === "snoozed" || place === "noWakeTime";

/** How many rows a tab lists; Needs you counts its asks, not its replies. */
export function inboxTabCount(model: InboxModel, tab: InboxTab): number {
  const { inflight } = model;
  switch (tab) {
    case "running":
      return (
        inflight.stuck.length +
        inflight.acting.length +
        inflight.running.length +
        inflight.others.length
      );
    case "closed":
      return model.closed.length;
    default:
      return inboxTabItems(model, tab).length;
  }
}

/** The rows a tab lists, top to bottom: Needs you lists its replies after its asks. */
export function inboxSequence(model: InboxModel, tab: InboxTab): ReadonlyArray<InboxEntry> {
  return tab === "needs" ? [...model.needs, ...model.replies] : inboxTabItems(model, tab);
}

/** The Inbox's picks: domains and labels, and one desk (null for every desk). */
export interface InboxFilter extends BoardTagFilter {
  readonly desk: string | null;
}

export const NO_INBOX_FILTER: InboxFilter = { domains: [], labels: [], desk: null };

export const isInboxFilterActive = (filter: InboxFilter): boolean =>
  filter.desk !== null || isBoardTagFilterActive(filter);

const passesInboxFilter = (entry: InboxTaggedEntry, filter: InboxFilter) =>
  boardItemMatchesTags(entryTags(entry), filter) &&
  (filter.desk === null || entryDesk(entry).slug === filter.desk);

/** The model with only the rows the filter keeps; threads have no desk, domain or labels and stay. */
export function filterInbox(model: InboxModel, filter: InboxFilter): InboxModel {
  if (!isInboxFilterActive(filter)) return model;
  const passes = (entry: InboxTaggedEntry) => passesInboxFilter(entry, filter);
  const keep = <T extends InboxTaggedEntry>(entries: ReadonlyArray<T>) => entries.filter(passes);
  return {
    needs: keep(model.needs),
    replies: model.replies,
    inflight: {
      stuck: model.inflight.stuck.filter((entry) => entry.kind === "thread" || passes(entry)),
      acting: keep(model.inflight.acting),
      running: model.inflight.running,
      others: keep(model.inflight.others),
    },
    snoozed: keep(model.snoozed),
    notReady: keep(model.notReady),
    closed: model.closed.filter((entry) => entry.kind === "settled" || passes(entry)),
  };
}

export interface InboxFacets {
  /** Every desk the Inbox's rows come from, with how many of the tab's rows pass the other picks. */
  readonly desks: ReadonlyArray<{ readonly desk: BoardDesk; readonly count: number }>;
  /** Every domain the Inbox's asks use, with how many of the tab's asks pass the other picks. */
  readonly domains: ReadonlyArray<{ readonly domain: BoardDomain; readonly count: number }>;
  /** Every label the Inbox's asks use, with how many of the tab's asks pass the other picks. */
  readonly labels: ReadonlyArray<{ readonly label: string; readonly count: number }>;
}

/** The picks over a tab, read from the unfiltered model so a pick never hides its own choice. */
export function inboxFacets(model: InboxModel, tab: InboxTab, filter: InboxFilter): InboxFacets {
  const desks = new Map<string, { desk: BoardDesk; count: number }>();
  const domains = new Map<string, { domain: BoardDomain; count: number }>();
  const labels = new Map<string, number>();
  const inTab = new Set(inboxTabTagged(model, tab));
  const every = new Set(INBOX_TABS.flatMap((id) => inboxTabTagged(model, id)));
  for (const entry of every) {
    const tags = entryTags(entry);
    const counted = inTab.has(entry);
    // Each pick counts what the other picks leave.
    const passesWithout = (cleared: Partial<InboxFilter>) =>
      counted && passesInboxFilter(entry, { ...filter, ...cleared });
    const desk = entryDesk(entry);
    const deskFacet = desks.get(desk.slug) ?? { desk, count: 0 };
    desks.set(desk.slug, { desk, count: deskFacet.count + Number(passesWithout({ desk: null })) });
    const domain = boardItemDomain(desk, tags);
    if (domain !== null) {
      const facet = domains.get(domain.slug) ?? { domain, count: 0 };
      domains.set(domain.slug, {
        domain,
        count: facet.count + Number(passesWithout({ domains: [] })),
      });
    }
    const passes = passesWithout({ labels: [] });
    for (const label of new Set(tags.labels)) {
      labels.set(label, (labels.get(label) ?? 0) + Number(passes));
    }
  }
  return {
    desks: [...desks.values()],
    domains: [...domains.values()],
    labels: [...labels].map(([label, count]) => ({ label, count })),
  };
}

/**
 * The picks the Inbox still offers, so a stale pick can't hide every ask; a desk stays picked while
 * the Space's Board has it (`desks`), asks or not.
 */
export function resolveInboxFilter(
  saved: InboxFilter,
  facets: InboxFacets,
  desks: ReadonlyArray<Pick<BoardDesk, "slug">>,
): InboxFilter {
  const domains = saved.domains.filter((slug) =>
    facets.domains.some((entry) => entry.domain.slug === slug),
  );
  const labels = saved.labels.filter((label) =>
    facets.labels.some((entry) => entry.label === label),
  );
  const desk = desks.some((entry) => entry.slug === saved.desk) ? saved.desk : null;
  return { domains, labels, desk };
}

/**
 * The ask to open once `answeredKey` is answered: the one after it, else the one before it, else
 * none. `asks` is its tab's list as it read before the answer moved the ask.
 */
export function nextInboxAsk<T extends Pick<InboxItemEntry, "key">>(
  asks: ReadonlyArray<T>,
  answeredKey: string,
): T | null {
  const index = asks.findIndex((entry) => entry.key === answeredKey);
  if (index < 0) return asks[0] ?? null;
  return asks[index + 1] ?? asks[index - 1] ?? null;
}

/** One step through the Inbox from `currentKey`; the first or last row when nothing is open. */
export function stepInbox(
  sequence: ReadonlyArray<Pick<InboxEntry, "key">>,
  currentKey: string | null,
  step: 1 | -1,
): string | null {
  if (sequence.length === 0) return null;
  const index = currentKey === null ? -1 : sequence.findIndex((entry) => entry.key === currentKey);
  if (index < 0) return (step === 1 ? sequence[0] : sequence.at(-1))?.key ?? null;
  return sequence[index + step]?.key ?? null;
}
