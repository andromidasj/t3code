import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";

import { resolveThreadLastVisitedAt } from "~/components/Sidebar.logic";

import { rankBoardItems, type BoardItemRow } from "./board.logic";
import type { BoardData } from "./boardData";
import {
  findBoardSentAnswer,
  type BoardSentAnswer,
  type BoardSentAnswers,
} from "./boardSentAnswers";
import type { ThreadPlacementOverrides } from "./forkSettings";
import { isLiveThread } from "./liveThreads.logic";
import {
  isHumanThread,
  isThreadRunning,
  isWaitingOnUser,
  sidebarThreadKey,
  type LaunchedLaneKeys,
} from "./sidebarHierarchy";

export type InboxSectionId = "needs" | "replies" | "inflight" | "later";

export interface InboxItemEntry {
  readonly kind: "item";
  readonly key: string;
  readonly row: BoardItemRow;
  /** The answer sent from this Mac while it still stands, for an In flight row. */
  readonly sent: BoardSentAnswer | null;
  /** When the row last changed: the answer going out, else the bot's last check. */
  readonly at: string | null;
}

export interface InboxReplyEntry {
  readonly kind: "reply";
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly at: string | null;
}

export type InboxEntry = InboxItemEntry | InboxReplyEntry;

export interface InboxModel {
  readonly needs: ReadonlyArray<InboxItemEntry>;
  readonly replies: ReadonlyArray<InboxReplyEntry>;
  readonly inflight: ReadonlyArray<InboxItemEntry>;
  readonly later: ReadonlyArray<InboxItemEntry>;
}

export const EMPTY_INBOX: InboxModel = { needs: [], replies: [], inflight: [], later: [] };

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

/**
 * The Inbox of one Space: its Board items split by what they need from the user now, and the
 * user's own threads with a reply they have not seen. `data` is already narrowed to the Space and
 * has this Mac's answers laid over it (useAnsweredBoardData), so an answered item reads as working.
 */
export function buildInbox(input: {
  readonly data: BoardData | null;
  readonly sent: BoardSentAnswers;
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
    };
  };
  const startsLater = (row: BoardItemRow) =>
    row.item.startsAt !== null && time(row.item.startsAt) > now;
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
    needs: lists.ready.filter((row) => !startsLater(row)).map(entry),
    replies,
    inflight: lists.inProgress.map(entry),
    // Items with a banner have nothing for the user to do yet either.
    later: [...lists.ready.filter(startsLater), ...lists.notReady, ...lists.later].map(entry),
  };
}

/** The rows the Inbox lists, top to bottom; Later only while it is unfolded. */
export function inboxSequence(model: InboxModel, laterOpen: boolean): ReadonlyArray<InboxEntry> {
  return [...model.needs, ...model.replies, ...model.inflight, ...(laterOpen ? model.later : [])];
}

/**
 * The Needs you item to open once `answeredKey` is answered: the one after it, else the one
 * before it, else none. `needs` is the list as it read before the answer moved the item.
 */
export function nextNeedsYouKey(
  needs: ReadonlyArray<Pick<InboxItemEntry, "key">>,
  answeredKey: string,
): string | null {
  const index = needs.findIndex((entry) => entry.key === answeredKey);
  if (index < 0) return needs[0]?.key ?? null;
  return needs[index + 1]?.key ?? needs[index - 1]?.key ?? null;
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
