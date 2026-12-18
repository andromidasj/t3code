import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";

import { resolveThreadLastVisitedAt } from "~/components/Sidebar.logic";

import {
  boardItemDomain,
  boardItemMatchesTags,
  isBoardTagFilterActive,
  rankBoardItems,
  type BoardItemRow,
  type BoardTagFilter,
} from "./board.logic";
import type { BoardData, BoardDomain, BoardItem } from "./boardData";
import {
  findBoardSentAnswer,
  type BoardSentAnswer,
  type BoardSentAnswers,
} from "./boardSentAnswers";
import type { ThreadPlacementOverrides } from "./forkSettings";
import { standingInboxMove, type InboxMoveRecords } from "./inboxMoves.logic";
import { isLiveThread } from "./liveThreads.logic";
import {
  isHumanThread,
  isThreadRunning,
  isWaitingOnUser,
  sidebarThreadKey,
  type LaunchedLaneKeys,
} from "./sidebarHierarchy";

/** The Inbox's tabs, in header order. Closed lists nothing yet. */
export const INBOX_TABS = ["needs", "inflight", "closed", "snoozed", "parked"] as const;
export type InboxTab = (typeof INBOX_TABS)[number];

export const isInboxTab = (value: unknown): value is InboxTab =>
  typeof value === "string" && (INBOX_TABS as ReadonlyArray<string>).includes(value);

export interface InboxItemEntry {
  readonly kind: "item";
  readonly key: string;
  readonly row: BoardItemRow;
  /** The answer sent from this Mac while it still stands, for an In flight row. */
  readonly sent: BoardSentAnswer | null;
  /** When the row last changed: the answer going out, else the bot's last check. */
  readonly at: string | null;
  /** When a snoozed ask comes back: this Mac's snooze, else the Board's start time. */
  readonly wakeAt: string | null;
}

export interface InboxReplyEntry {
  readonly kind: "reply";
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly at: string | null;
}

export type InboxEntry = InboxItemEntry | InboxReplyEntry;

export interface InboxModel {
  /** In compareInboxUrgency's order. */
  readonly needs: ReadonlyArray<InboxItemEntry>;
  readonly replies: ReadonlyArray<InboxReplyEntry>;
  readonly inflight: ReadonlyArray<InboxItemEntry>;
  /** Snoozed from this Mac, or a start still ahead; soonest first. */
  readonly snoozed: ReadonlyArray<InboxItemEntry>;
  /** Parked from this Mac, or `when: later`. */
  readonly parked: ReadonlyArray<InboxItemEntry>;
  /** Asks whose bot isn't ready (a banner says why), listed under Parked. */
  readonly notReady: ReadonlyArray<InboxItemEntry>;
}

export const EMPTY_INBOX: InboxModel = {
  needs: [],
  replies: [],
  inflight: [],
  snoozed: [],
  parked: [],
  notReady: [],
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
  readonly launchedLanes?: LaunchedLaneKeys;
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

const isUrgent = (item: Pick<BoardItem, "labels">) => item.labels.includes("urgent");

const hasStarted = (item: Pick<BoardItem, "startsAt">, now: number) =>
  item.startsAt !== null && time(item.startsAt) <= now;

type UrgencyFields = Pick<
  BoardItem,
  "labels" | "when" | "startsAt" | "unblocks" | "reach" | "checked"
>;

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
  const entry = (row: BoardItemRow, wakeAt: string | null = null): InboxItemEntry => {
    const sent = findBoardSentAnswer(input.sent, row.key, row.item);
    return {
      kind: "item",
      key: row.key,
      row,
      sent,
      at: latest(row.item.checked, sent?.sentAt ?? null),
      wakeAt,
    };
  };
  const startsLater = (row: BoardItemRow) =>
    row.item.startsAt !== null && time(row.item.startsAt) > now;
  const needs: InboxItemEntry[] = [];
  const inflight: InboxItemEntry[] = [];
  const snoozed: InboxItemEntry[] = [];
  const parked: InboxItemEntry[] = [];
  const notReady: InboxItemEntry[] = [];
  for (const row of [...lists.ready, ...lists.inProgress, ...lists.later, ...lists.notReady]) {
    const move = standingInboxMove(input.moves, row.key, row.item, now);
    if (move?.kind === "snooze") snoozed.push(entry(row, move.until));
    else if (move?.kind === "park") parked.push(entry(row));
    else if (move?.kind === "unpark") needs.push(entry(row));
    else if (row.item.status === "working") inflight.push(entry(row));
    else if (row.item.when === "later") parked.push(entry(row));
    else if (row.item.banner !== null) notReady.push(entry(row));
    else if (startsLater(row)) snoozed.push(entry(row, row.item.startsAt));
    else needs.push(entry(row));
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
  return {
    needs: needs.toSorted((a, b) => compareInboxUrgency(a.row.item, b.row.item, now)),
    replies,
    inflight,
    snoozed: snoozed.toSorted((a, b) => time(a.wakeAt) - time(b.wakeAt)),
    parked,
    notReady,
  };
}

const ITEM_LISTS = ["needs", "inflight", "snoozed", "parked", "notReady"] as const;

/** A tab's asks, top to bottom; Parked ends with the ones that aren't ready. Closed has none yet. */
export function inboxTabItems(model: InboxModel, tab: InboxTab): ReadonlyArray<InboxItemEntry> {
  if (tab === "closed") return [];
  return tab === "parked" ? [...model.parked, ...model.notReady] : model[tab];
}

/** The tab an ask sits in now, or null when the Inbox doesn't list it. */
export function inboxAskTab(model: InboxModel, key: string): InboxTab | null {
  return (
    INBOX_TABS.find((tab) => inboxTabItems(model, tab).some((entry) => entry.key === key)) ?? null
  );
}

/** How many asks a tab lists, or null for a tab that shows no count. */
export function inboxTabCount(model: InboxModel, tab: InboxTab): number | null {
  return tab === "closed" ? null : inboxTabItems(model, tab).length;
}

/** The rows a tab lists, top to bottom: Needs you lists its replies after its asks. */
export function inboxSequence(model: InboxModel, tab: InboxTab): ReadonlyArray<InboxEntry> {
  return tab === "needs" ? [...model.needs, ...model.replies] : inboxTabItems(model, tab);
}

/** The model with only the asks the filter keeps; replies have no domain or labels and stay. */
export function filterInbox(model: InboxModel, filter: BoardTagFilter): InboxModel {
  if (!isBoardTagFilterActive(filter)) return model;
  const keep = (entries: ReadonlyArray<InboxItemEntry>) =>
    entries.filter((entry) => boardItemMatchesTags(entry.row.item, filter));
  return {
    needs: keep(model.needs),
    replies: model.replies,
    inflight: keep(model.inflight),
    snoozed: keep(model.snoozed),
    parked: keep(model.parked),
    notReady: keep(model.notReady),
  };
}

export interface InboxFacets {
  /** Every domain the Inbox's asks use, with how many of the tab's asks pass the label picks. */
  readonly domains: ReadonlyArray<{ readonly domain: BoardDomain; readonly count: number }>;
  /** Every label the Inbox's asks use, with how many of the tab's asks pass the domain picks. */
  readonly labels: ReadonlyArray<{ readonly label: string; readonly count: number }>;
}

/** The chips over a tab, read from the unfiltered model so a pick never hides its own chip. */
export function inboxFacets(model: InboxModel, tab: InboxTab, filter: BoardTagFilter): InboxFacets {
  const domains = new Map<string, { domain: BoardDomain; count: number }>();
  const labels = new Map<string, number>();
  const inTab = new Set(inboxTabItems(model, tab));
  for (const id of ITEM_LISTS) {
    for (const entry of model[id]) {
      const { item, desk } = entry.row;
      const counted = inTab.has(entry);
      const domain = boardItemDomain(desk, item);
      if (domain !== null) {
        const facet = domains.get(domain.slug) ?? { domain, count: 0 };
        const passes = boardItemMatchesTags(item, { domains: [], labels: filter.labels });
        domains.set(domain.slug, { domain, count: facet.count + Number(counted && passes) });
      }
      const passes = boardItemMatchesTags(item, { domains: filter.domains, labels: [] });
      for (const label of new Set(item.labels)) {
        labels.set(label, (labels.get(label) ?? 0) + Number(counted && passes));
      }
    }
  }
  return {
    domains: [...domains.values()],
    labels: [...labels].map(([label, count]) => ({ label, count })),
  };
}

/** The picks the Inbox still offers, so a stale pick can't hide every ask. */
export function resolveInboxFilter(saved: BoardTagFilter, facets: InboxFacets): BoardTagFilter {
  const domains = saved.domains.filter((slug) =>
    facets.domains.some((entry) => entry.domain.slug === slug),
  );
  const labels = saved.labels.filter((label) =>
    facets.labels.some((entry) => entry.label === label),
  );
  return { domains, labels };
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
