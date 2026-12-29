import type { EnvironmentThreadShell, ThreadStructure } from "@t3tools/client-runtime/state/shell";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import { resolveThreadLastVisitedAt } from "~/components/Sidebar.logic";

import { askListLine, askRounds, askSentMessage } from "./askTurns.logic";
import {
  boardAskState,
  boardItemDomain,
  boardItemMatchesTags,
  isBoardTagFilterActive,
  parseBoardItemKey,
  plainBoardText,
  rankBoardItems,
  type BoardItemRow,
  type BoardTagFilter,
} from "./board.logic";
import { boardAnswerMessage, boardThreadLinkRef, heldAmong } from "./boardAnswer.logic";
import type {
  BoardData,
  BoardDataSnapshot,
  BoardDesk,
  BoardDomain,
  BoardDoneItem,
  BoardItem,
  BoardTurnEntry,
} from "./boardData";
import {
  findBoardSentAnswer,
  isBoardSentAnswerFor,
  type BoardSentAnswer,
  type BoardSentAnswers,
  type BoardSentMessage,
  type BoardStandingAnswer,
} from "./boardSentAnswers";
import type { ThreadPlacementOverrides } from "./forkSettings";
import { groupProjects, type BoardProjectEntry } from "./homeProjects.logic";
import { lastActivityMs } from "./hybridThreads.logic";
import {
  inboxRuns,
  runOwnerRef,
  type InboxEndedRunEntry,
  type InboxRunEntry,
} from "./inboxRuns.logic";
import { standingInboxMove, type InboxMoveRecords } from "./inboxMoves.logic";
import { isLiveThread } from "./liveThreads.logic";
import {
  isHumanThread,
  isInboxLane,
  isThreadRunning,
  isWaitingOnUser,
  sidebarThreadKey,
} from "./sidebarHierarchy";
import { isForkListedLineage, type LauncherEdges } from "./sidebarLineage";
import type { WorkstreamsModel } from "./workstreams.logic";

/** The Inbox's tabs, in header order. Workstreams is the overview (useWorkstreamsMode). */
export const INBOX_TABS = [
  "workstreams",
  "needs",
  "running",
  "snoozed",
  "projects",
  "closed",
] as const;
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
  /** The answer that stands on it, for a Running card: from any device once it has a history. */
  readonly sent: BoardStandingAnswer | null;
  /** When the row last changed: its turn, the answer going out, or the bot's last check. */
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

/**
 * What a thread waiting on the user asks for: a secret or a machine link (cards only the user can
 * answer), an approval, a provider question, a plan to review, or work only the user can finish.
 */
export type InboxRequestKind = "secret" | "link" | "approval" | "question" | "plan" | "action";

/** A thread of the Space waiting on the user's own answer, live from its shell, not the Board. */
export interface InboxRequestEntry {
  readonly kind: "request";
  /**
   * The thread's key (sidebarThreadKey) and the request's own (inboxThreadRequest's `id`): the
   * thread's current request, its oldest pending; the next one is another row once it resolves.
   */
  readonly key: string;
  /** The runtime request whose card it opens to; null for a plan or work with no request. */
  readonly requestId: string | null;
  readonly thread: EnvironmentThreadShell;
  readonly request: InboxRequestKind;
  /** The card's own title (a secret's label, an approval's prompt, the question), once read. */
  readonly title: string | null;
  /** When it started waiting; null when the shell doesn't say. */
  readonly at: string | null;
  /** How many more of the thread's requests wait behind it. */
  readonly more: number;
}

/**
 * Where a bot's lane stands: at work, waiting on a request another Space's Needs you lists, its
 * last run failed, over and left with its bot, or snoozed.
 */
export type InboxLaneStatus = "working" | "waiting" | "failed" | "finished" | "snoozed";

/** A thread a bot runs that the sidebar's Threads leaves out (isInboxLane), for Running. */
export interface InboxLaneEntry {
  readonly kind: "lane";
  /** The thread's key (sidebarThreadKey). */
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly status: InboxLaneStatus;
  /** When it last moved. */
  readonly at: string | null;
}

export interface InboxLanes {
  /** Working, newest activity first. */
  readonly working: ReadonlyArray<InboxLaneEntry>;
  /** Not settled and not running: failed first, snoozed last, each newest activity first. */
  readonly finished: ReadonlyArray<InboxLaneEntry>;
}

const NO_LANES: InboxLanes = { working: [], finished: [] };

export type InboxEntry =
  | InboxItemEntry
  | InboxReplyEntry
  | InboxRequestEntry
  | InboxRunEntry
  | InboxProjectEntry;

/** An ask that left the Board lately: closed by its desk, or answered here and gone since. */
export interface InboxClosedAsk {
  readonly kind: "closed";
  /** Its desk and item, as the Board keys it. */
  readonly key: string;
  readonly desk: BoardDesk;
  readonly ask: string;
  /** Its Board item type; empty when its desk doesn't list it. */
  readonly type: string;
  readonly summary: string;
  /** The last answer sent; null for one the bot closed without it. */
  readonly answer: InboxClosedAnswer | null;
  /** Its history, from a desk that keeps them. */
  readonly turns?: ReadonlyArray<BoardTurnEntry> | undefined;
  /** Its desk listed it as done, rather than it leaving the Board after an answer. */
  readonly deskClosed: boolean;
  readonly domain: string | null;
  readonly labels: ReadonlyArray<string>;
  /** The thread it was worked in: its own, else its desk's. */
  readonly thread: { readonly environmentId: string; readonly threadId: string } | null;
  readonly at: string;
}

/** What this Mac answered a closed ask, when, and the thread and message it went out as. */
export interface InboxClosedAnswer {
  readonly text: string;
  readonly at: string;
  readonly environmentId: string;
  readonly threadId: string;
  /** Null for an answer an older build sent. */
  readonly messageId: string | null;
}

/** One of the Space's own threads, settled lately. */
export interface InboxSettledEntry {
  readonly kind: "settled";
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly at: string;
}

export type InboxClosedEntry = InboxClosedAsk | InboxSettledEntry | InboxEndedRunEntry;

/** A desk's project in the Projects tab, with the open asks and live runs of its lineage. */
export interface InboxProjectEntry {
  readonly kind: "project";
  readonly key: string;
  readonly project: BoardProjectEntry;
  readonly asks: ReadonlyArray<InboxItemEntry | InboxRequestEntry>;
  readonly runs: ReadonlyArray<InboxRunEntry>;
}

/** What the Running tab lists: answered asks, each group newest activity first. */
export interface InboxInflight {
  /** Working asks the bot hasn't looked at for 3 hours. */
  readonly stuck: ReadonlyArray<InboxItemEntry>;
  /** Answered from this Mac while that answer still stands, or `status: working`. */
  readonly acting: ReadonlyArray<InboxItemEntry>;
}

const NO_INFLIGHT: InboxInflight = { stuck: [], acting: [] };

export interface InboxModel {
  /** Running's open runs from the desks' feeds, in inboxRuns' order. */
  readonly runs: ReadonlyArray<InboxRunEntry>;
  /** Running's bot threads, without those its jobs and asks already stand for. */
  readonly lanes: InboxLanes;
  /** The desks' projects, in priority, due and name order. */
  readonly projects: ReadonlyArray<InboxProjectEntry>;
  /** In compareInboxUrgency's order. */
  readonly needs: ReadonlyArray<InboxItemEntry>;
  /** The Space's threads waiting on the user, unordered; inboxNeedsRows orders them among the asks. */
  readonly requests: ReadonlyArray<InboxRequestEntry>;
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
  /** What the overview holds of it, while Workstreams is on. */
  readonly work?: InboxWork;
}

export interface InboxWork {
  /** Every ask and thread request, in the overview's order, which its steps follow. */
  readonly rows: ReadonlyArray<InboxItemEntry | InboxRequestEntry>;
  /** The asks no effort holds: all that Needs you lists beside it. */
  readonly loose: ReadonlyArray<InboxItemEntry>;
  readonly streams: WorkstreamsModel;
}

/** Needs you as it lists: the whole of it, or with Workstreams on only what the overview doesn't. */
export const listedNeeds = (model: InboxModel): InboxModel =>
  model.work === undefined
    ? model
    : { ...model, needs: model.work.loose, requests: [], replies: [] };

/** The model after a filter or search, with what the overview holds of it cut down as well. */
function withKeptWork(model: InboxModel): InboxModel {
  const { work } = model;
  if (work === undefined) return model;
  const kept = new Set<InboxItemEntry | InboxRequestEntry>([...model.needs, ...model.requests]);
  return {
    ...model,
    work: {
      ...work,
      rows: work.rows.filter((entry) => kept.has(entry)),
      loose: work.loose.filter((entry) => kept.has(entry)),
    },
  };
}

export const EMPTY_INBOX: InboxModel = {
  runs: [],
  lanes: NO_LANES,
  projects: [],
  needs: [],
  requests: [],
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
  if (isInboxLane(thread, rules.placementOverrides)) return false;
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

/** What a thread request is, its id among the thread's, and when it started waiting. */
interface InboxThreadRequest {
  readonly kind: InboxRequestKind;
  /** The runtime request's id (a secret or link card's item id); null for a plan, or work with no request to name. */
  readonly requestId: string | null;
  /** What this request is among the thread's: its request id, or the run whose plan it is. */
  readonly id: string;
  readonly at: string | null;
  /** How many more of the thread's requests wait behind it. */
  readonly more: number;
}

type PendingEntry = NonNullable<EnvironmentThreadShell["source"]["pendingRequests"]>[number];

const pendingKind = (kind: PendingEntry["kind"]): InboxRequestKind | null => {
  switch (kind) {
    case "secret":
    case "link":
      return kind;
    case "user_input":
      return "question";
    case "auth_refresh":
    case "dynamic_tool_call":
      return null;
    default:
      return "approval";
  }
};

/**
 * A thread's current request as its sidebar badges read it, or null: the oldest of the shell's
 * `pendingRequests`, the rest `more`, else the one request a server without that set names. A
 * subagent's roll-up doesn't count; provider-native subagents ask on their parent.
 */
export function inboxThreadRequest(thread: EnvironmentThreadShell): InboxThreadRequest | null {
  const queue = inboxThreadRequests(thread);
  return queue[0] === undefined ? null : { ...queue[0], more: queue.length - 1 };
}

/** All of a thread's requests its shell names, oldest first; `inboxThreadRequest` is the first. */
export function inboxThreadRequests(
  thread: EnvironmentThreadShell,
): ReadonlyArray<Omit<InboxThreadRequest, "more">> {
  const named = shellThreadRequest(thread);
  if (named === null) return [];
  const queue =
    named.requestId === null || named.kind === "action"
      ? []
      : (thread.source.pendingRequests ?? []).flatMap((entry) => {
          const kind = pendingKind(entry.kind);
          return kind === null ? [] : [{ kind, requestId: entry.id, id: entry.id, at: entry.at }];
        });
  return queue.length > 0 ? queue : [named];
}

const LIVE_RUN_STATUSES = new Set(["preparing", "starting", "running", "waiting"]);

export const firstLine = (text: string | null | undefined): string | null =>
  text?.trim().split("\n")[0]?.trim() || null;

/** A turn item the user answers on its own card: no runtime request waits behind it. */
export type RequestCardItem = Extract<
  ThreadStructure["turnItems"][number],
  { readonly type: "secret_request" | "link_request" | "handoff_request" | "feedback_request" }
>;

/**
 * Whether a request card still waits, as the server judges a secret or link card: a secret while
 * its run is live, the others until the user writes on or a later run completes.
 */
export function requestCardWaits(
  item: RequestCardItem,
  loaded: Pick<ThreadStructure, "runs">,
  movedOnAt: string | null,
): boolean {
  if (item.status !== "waiting") return false;
  if (item.type === "secret_request") {
    return loaded.runs.some((run) => run.id === item.runId && LIVE_RUN_STATUSES.has(run.status));
  }
  const asked = item.startedAt ?? item.updatedAt;
  return (
    (movedOnAt === null || time(movedOnAt) <= DateTime.toEpochMillis(asked)) &&
    !loaded.runs.some(
      (run) => run.status === "completed" && DateTime.isGreaterThan(run.requestedAt, asked),
    )
  );
}

/**
 * The thread's shell with the pending set its loaded history shows, in the order the composer
 * takes it: the approvals and questions it can act on, and the secret and link cards still waiting
 * as the server judges them. The shell alone may name one request, never the oldest.
 */
export function withLoadedRequests(
  thread: EnvironmentThreadShell,
  loaded: ThreadStructure,
): EnvironmentThreadShell {
  const { approvals, userInputs } = derivePendingThreadRequests(loaded);
  const actionable = new Set([...approvals, ...userInputs].map((request) => request.requestId));
  const { source } = thread;
  const named = source.pendingRuntimeRequest;
  const cards = loaded.turnItems.flatMap((item): PendingEntry[] => {
    if (item.type !== "secret_request" && item.type !== "link_request") return [];
    const at = DateTime.formatIso(item.startedAt ?? item.updatedAt);
    const waits = requestCardWaits(item, loaded, thread.latestUserAuthoredMessageAt ?? null);
    const id = RuntimeRequestId.make(item.id);
    return waits || id === named?.id
      ? [
          {
            id,
            kind: item.type === "secret_request" ? "secret" : "link",
            at,
          },
        ]
      : [];
  });
  const pendingRequests = [
    ...(source.pendingRequests?.filter(
      (entry) => entry.kind === "secret" || entry.kind === "link",
    ) ?? cards),
    ...loaded.runtimeRequests.flatMap((request): PendingEntry[] =>
      actionable.has(request.id)
        ? [{ id: request.id, kind: request.kind, at: DateTime.formatIso(request.createdAt) }]
        : [],
    ),
  ].toSorted((a, b) => time(a.at) - time(b.at) || (a.id < b.id ? -1 : 1));
  return { ...thread, source: { ...source, pendingRequests } };
}

/** The request a thread's shell names: an approval first, else its newest (inboxThreadRequest). */
function shellThreadRequest(
  thread: EnvironmentThreadShell,
): Omit<InboxThreadRequest, "more"> | null {
  if (thread.deletedAt !== null || thread.archivedAt !== null) return null;
  if (thread.settledOverride === "settled") return null;
  const { source } = thread;
  if (source.lineage.relationshipToParent === "subagent" && source.creationSource === "provider") {
    return null;
  }
  const pending = source.pendingRuntimeRequest;
  const requestId = pending?.id ?? null;
  const asked = (kind: InboxRequestKind, at: string | null) => ({
    kind,
    requestId,
    id: requestId ?? kind,
    at,
  });
  const pendingAt = pending === null ? null : DateTime.formatIso(pending.createdAt);
  if (thread.hasPendingApprovals) return asked("approval", pendingAt);
  if (pending?.kind === "user_input") {
    return asked(pending.userOnly === true ? "secret" : "question", pendingAt);
  }
  if (thread.hasPendingUserInput) return asked("action", thread.pendingUserInputAt ?? null);
  const planReady =
    thread.interactionMode === "plan" &&
    thread.hasActionableProposedPlan &&
    !isThreadRunning(thread);
  if (!planReady) return null;
  return {
    kind: "plan",
    requestId: null,
    id: `plan:${thread.latestRun?.runId ?? ""}`,
    at: thread.latestRun?.completedAt ?? null,
  };
}

/** A pending request's card as read from its thread (useInboxRequestCards). */
export interface InboxRequestCard {
  readonly kind: InboxRequestKind;
  /** Its first line. */
  readonly title: string | null;
  /** All it asks, when that is more than its first line. */
  readonly text?: string;
}

/** A thread request's key: its thread's (sidebarThreadKey), then its own (inboxThreadRequest). */
export const inboxRequestKey = (
  thread: Pick<EnvironmentThreadShell, "environmentId" | "id">,
  requestId: string,
) => `${sidebarThreadKey(thread)}:${requestId}`;

const ASK_STUCK_MS = 3 * 60 * 60 * 1000;

/** A working ask nothing has touched for 3 hours: no check by the bot, no answer from here. */
export const isStuckAsk = (entry: Pick<InboxItemEntry, "at">, now: number) =>
  entry.at !== null && now - time(entry.at) >= ASK_STUCK_MS;

const CLOSED_FOR_MS = 7 * 24 * 60 * 60 * 1000;

/** Which environments' Board reads failed or haven't answered, so their asks' absence proves nothing. */
export type InboxBoardReads = Pick<BoardDataSnapshot, "failed" | "unanswered">;

/**
 * What finished in the Space in the last 7 days, newest first: each desk's `done` list, asks
 * answered from this Mac that have left the Board since (the record a desk without `done` has),
 * and the Space's own threads settled in that time. An ask both closed and answered is listed
 * once, as its desk closed it, with the answer only when it was for that question.
 */
function inboxClosed(
  data: BoardData | null,
  reads: InboxBoardReads,
  sent: BoardSentAnswers,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  rules: InboxThreadRules,
): InboxClosedEntry[] {
  const now = time(rules.now);
  const recent = (at: string) => now - time(at) <= CLOSED_FOR_MS;
  const desks = new Map((data?.desks ?? []).map((desk) => [desk.slug, desk]));
  const asks = new Map<string, InboxClosedAsk>();
  const held = heldAmong(threads);
  for (const desk of desks.values()) {
    for (const done of desk.done) {
      const key = `${desk.slug}/${done.id}`;
      if (!recent(done.closedAt) || asks.has(key)) continue;
      // A done row lasts its 7 days with its answer, however long before the close it went out.
      const answer = sent[key];
      asks.set(key, {
        kind: "closed",
        key,
        desk,
        ask: done.ask,
        type: done.type,
        summary: done.summary,
        answer:
          lastTurnAnswer(done) ??
          (answer === undefined || !isBoardSentAnswerFor(answer, done)
            ? null
            : closedAnswer(answer)),
        turns: done.turns,
        deskClosed: true,
        domain: done.domain,
        labels: done.labels,
        thread: boardThreadLinkRef(done.thread ?? desk.thread, held),
        at: done.closedAt,
      });
    }
  }
  for (const [key, answer] of Object.entries(sent)) {
    const desk = desks.get(parseBoardItemKey(key)?.deskSlug ?? "");
    if (desk === undefined || answer.ask === undefined || asks.has(key)) continue;
    // Only a desk read in full shows the ask gone (boardAskState).
    if (!recent(answer.sentAt) || boardAskState({ data, ...reads }, key) !== "gone") continue;
    asks.set(key, {
      kind: "closed",
      key,
      desk,
      ask: answer.ask,
      type: "",
      summary: "",
      answer: closedAnswer(answer),
      deskClosed: false,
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

/** The last message a closed ask's history holds, from whichever device. */
function lastTurnAnswer(done: BoardDoneItem): InboxClosedAnswer | null {
  const messages = askRounds(done.turns ?? []).flatMap((round) => round.messages);
  const last = messages.flatMap((entry) => askSentMessage(entry) ?? []).at(-1);
  return last === undefined ? null : closedAnswer(last);
}

const closedAnswer = (sent: BoardSentMessage): InboxClosedAnswer => ({
  text: sent.answer,
  at: sent.sentAt,
  environmentId: sent.environmentId,
  threadId: sent.threadId,
  messageId: sent.messageId ?? null,
});

/** The thread a closed ask's answer went to, else the one it was worked in. */
export const closedAskThread = (entry: InboxClosedAsk) => entry.answer ?? entry.thread;

export type InboxClosedDay = "today" | "yesterday" | "week";

const DAY_MS = 24 * 60 * 60 * 1000;
const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** Recently closed's group for a time, by this device's calendar days. */
export function inboxClosedDay(at: string, now: Date): InboxClosedDay {
  const days = Math.round((startOfDay(now) - startOfDay(new Date(at))) / DAY_MS);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : "week";
}

/** The server stamps messages and runs; this Mac stamped the receipt, maybe a little ahead of it. */
const CLOCK_SLACK_MS = 60 * 1000;

/**
 * Where a closed ask stands, from its thread's shell alone, as both its row and its card say:
 * closed by the bot with no answer from here, the answer's thread still running, a run there
 * finished after the answer (or a later turn followed it), or no reply. The desk closing it isn't
 * a reply, nor is a run that failed or was stopped.
 */
export type InboxClosedState = "bot" | "going" | "noReply" | "done";

export function inboxClosedState(
  entry: InboxClosedAsk,
  thread: EnvironmentThreadShell | null,
): InboxClosedState {
  if (entry.answer === null) return "bot";
  if (thread !== null && isThreadRunning(thread)) return "going";
  const run = thread?.latestRun ?? null;
  // A turn requested after the answer means the answer's own run is over; its outcome isn't in
  // the shell, and the card's run-bounded reply says the rest.
  if (run?.requestedAt != null && time(run.requestedAt) > time(entry.answer.at) + CLOCK_SLACK_MS) {
    return "done";
  }
  return run?.status === "completed" &&
    run.completedAt !== null &&
    time(run.completedAt) >= time(entry.answer.at)
    ? "done"
    : "noReply";
}

type ExchangeItem =
  | {
      readonly type: "user_message" | "assistant_message";
      readonly messageId: string;
      readonly text: string;
      readonly runId?: string | null;
      readonly startedAt?: DateTime.Utc | null;
      readonly updatedAt?: DateTime.Utc;
    }
  | { readonly type: string };

type ExchangeMessage = Extract<ExchangeItem, { readonly messageId: string }>;

const isMessage = (
  item: ExchangeItem,
  type: "user_message" | "assistant_message",
): item is ExchangeMessage => item.type === type;

const messageAt = (item: ExchangeMessage) => {
  const at = item.startedAt ?? item.updatedAt;
  return at === undefined ? null : DateTime.formatIso(at);
};

/** `Board <id>:` messages the Inbox sends that move or reopen an ask rather than answer it. */
const isBoardCommand = (rest: string) =>
  rest === "Reopen" || rest === "Park" || rest === "Unpark" || rest.startsWith("Snooze until ");

interface ClosedAskAnswer {
  readonly text: string;
  readonly at: string;
  readonly messageId: string | null;
}

/**
 * What became of a sent answer while its thread queued it: the text it was edited to, null once
 * removed or edited into something that no longer answers the ask, undefined while it stands.
 */
export function queuedAnswerRevision(
  thread: {
    readonly runs: ReadonlyArray<
      Pick<OrchestrationV2Run, "userMessageId" | "status"> & { readonly startedAt: unknown }
    >;
    readonly messages: ReadonlyArray<{
      readonly id: string;
      readonly text: string;
      readonly attachments: ReadonlyArray<unknown>;
    }>;
  },
  itemId: string,
  sent: Pick<BoardSentAnswer, "answer" | "messageId">,
): string | null | undefined {
  if (sent.messageId === undefined) return undefined;
  const run = thread.runs.find((candidate) => candidate.userMessageId === sent.messageId);
  // Stopping a run that started interrupts it; only a queued one is cancelled unstarted.
  if (run?.status === "cancelled" && run.startedAt === null) return null;
  const message = thread.messages.find((candidate) => candidate.id === sent.messageId);
  if (message === undefined) return undefined;
  const prefix = `Board ${itemId}:`;
  if (!message.text.startsWith(prefix)) return null;
  const text = message.text.slice(prefix.length).trim();
  if (text === "") return message.attachments.length > 0 ? undefined : null;
  if (isBoardCommand(text)) return null;
  return text === sent.answer.trim() ? undefined : text;
}

/** What a closed ask's thread confirms of this Mac's answer to it. */
export type ClosedAskEvidence =
  /** No answer from this Mac for this question: no receipt, or one for a rewritten ask. */
  | { readonly kind: "none" }
  /** This Mac's answer, its message not in the loaded history (yet). */
  | { readonly kind: "unlocated"; readonly answer: ClosedAskAnswer }
  /** Its message no longer answers this ask: edited, while queued, into another ask or a move. */
  | { readonly kind: "withdrawn" }
  | {
      readonly kind: "located";
      readonly answer: ClosedAskAnswer & { readonly messageId: string };
      /** The answer's first reply, from its own run before the next user message. */
      readonly reply: string | null;
      /** The message's current answer when it differs from the receipt's. */
      readonly revised: string | null;
    };

/**
 * This Mac's answer to a closed ask (`answer`, its verified receipt) as its thread holds it: the
 * receipt's message, else (an older build's) the first message of its text sent from its time on,
 * read as it now stands, and the first reply in its run. Without a receipt there's nothing to find.
 */
export function closedAskEvidence(
  items: ReadonlyArray<{ readonly item: ExchangeItem }>,
  itemId: string,
  answer: Pick<InboxClosedAnswer, "text" | "at" | "messageId"> | null,
): ClosedAskEvidence {
  if (answer === null) return { kind: "none" };
  const sentText = boardAnswerMessage(itemId, answer.text);
  const isAnswer = (item: ExchangeItem) => {
    if (!isMessage(item, "user_message")) return false;
    if (answer.messageId !== null) return item.messageId === answer.messageId;
    const at = messageAt(item);
    return item.text === sentText && (at === null || time(at) >= time(answer.at) - CLOCK_SLACK_MS);
  };
  const index = items.findIndex(({ item }) => isAnswer(item));
  const found = items[index]?.item;
  if (found === undefined || !isMessage(found, "user_message")) {
    return {
      kind: "unlocated",
      answer: { text: answer.text, at: answer.at, messageId: answer.messageId },
    };
  }
  const prefix = `Board ${itemId}:`;
  const rest = found.text.startsWith(prefix) ? found.text.slice(prefix.length).trim() : "";
  if (rest === "" || isBoardCommand(rest)) return { kind: "withdrawn" };
  const after = items.slice(index + 1).map(({ item }) => item);
  const nextTurn = after.findIndex((item) => isMessage(item, "user_message"));
  const reply = (nextTurn === -1 ? after : after.slice(0, nextTurn)).find(
    (item): item is ExchangeMessage =>
      isMessage(item, "assistant_message") &&
      item.text.trim() !== "" &&
      (found.runId == null || item.runId === found.runId),
  );
  return {
    kind: "located",
    answer: { text: rest, at: answer.at, messageId: found.messageId },
    reply: reply?.text ?? null,
    revised: rest === answer.text.trim() ? null : rest,
  };
}

/** An ask Running lists: an answer from this Mac still stands, or the bot works on it. */
export const isInboxAskInProgress = (
  item: Pick<BoardItem, "status">,
  sent: BoardStandingAnswer | null,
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

/** A thread request sorts as an ask for now with nothing else to weigh, by how long it waited. */
const requestUrgency = (entry: InboxRequestEntry): UrgencyFields => ({
  labels: [],
  when: "now",
  startsAt: null,
  unblocks: [],
  reach: 0,
  checked: entry.at,
});

/** Needs you's rows above its replies: its asks and thread requests, in compareInboxUrgency's order. */
export function inboxNeedsRows(
  model: Pick<InboxModel, "needs" | "requests">,
  now: number,
): ReadonlyArray<InboxItemEntry | InboxRequestEntry> {
  if (model.requests.length === 0) return model.needs;
  const urgency = (entry: InboxItemEntry | InboxRequestEntry) =>
    entry.kind === "item" ? entry.row.item : requestUrgency(entry);
  return [...model.needs, ...model.requests].toSorted((a, b) =>
    compareInboxUrgency(urgency(a), urgency(b), now),
  );
}

/** Whether a Needs you row is one for now: a thread request, or an ask that is urgent or `now`. */
export function isInboxRowNow(entry: InboxItemEntry | InboxRequestEntry, now: number): boolean {
  if (entry.kind === "request") return true;
  const { item } = entry.row;
  return isUrgent(item) || item.when === "now" || hasStarted(item, now);
}

const LANE_ORDER: Readonly<Record<InboxLaneStatus, number>> = {
  working: 0,
  waiting: 0,
  failed: 1,
  finished: 2,
  snoozed: 3,
};

/**
 * The Space's bot threads for Running. One that waits on the user is Needs you's (`requests`), and
 * one that a listed job or answered ask belongs to (`shownBy`) shows as that; a finished one whose
 * ask waits on the user (`askedBy`) isn't with its bot. A failed one always lists: neither card
 * says so.
 */
function inboxLanes(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly rules: InboxThreadRules;
  readonly requests: ReadonlyArray<InboxRequestEntry>;
  readonly shownBy: ReadonlySet<string>;
  readonly askedBy: ReadonlySet<string>;
}): InboxLanes {
  const { rules } = input;
  const requested = new Set(input.requests.map((entry) => sidebarThreadKey(entry.thread)));
  const lanes = input.threads
    .flatMap((thread): InboxLaneEntry[] => {
      const key = sidebarThreadKey(thread);
      if (thread.deletedAt !== null || !isInboxLane(thread, rules.placementOverrides)) return [];
      if (requested.has(key)) return [];
      const snoozed = effectiveSnoozed(thread, { now: rules.now });
      // A snoozed thread is live but for its snooze.
      if (
        !isLiveThread(
          snoozed ? { ...thread, snoozedUntil: null, snoozedAt: null } : thread,
          rules.now,
        )
      ) {
        return [];
      }
      const status: InboxLaneStatus = snoozed
        ? "snoozed"
        : inboxThreadRequest(thread) !== null
          ? "waiting"
          : isThreadRunning(thread)
            ? "working"
            : thread.latestRun?.status === "failed"
              ? "failed"
              : "finished";
      if (status !== "failed" && input.shownBy.has(key)) return [];
      if ((status === "finished" || status === "snoozed") && input.askedBy.has(key)) return [];
      const at = lastActivityMs(thread);
      return [
        { kind: "lane", key, thread, status, at: at === 0 ? null : new Date(at).toISOString() },
      ];
    })
    .toSorted((a, b) => LANE_ORDER[a.status] - LANE_ORDER[b.status] || time(b.at) - time(a.at));
  return {
    working: lanes.filter((lane) => LANE_ORDER[lane.status] === 0),
    finished: lanes.filter((lane) => LANE_ORDER[lane.status] > 0),
  };
}

/**
 * The Inbox of one Space: its Board items split by what they need from the user now, and the
 * user's own threads with a reply they have not seen. `data` is already narrowed to the Space and
 * has this Mac's answers laid over it (useAnsweredBoardData), so an answered item reads as working.
 * A snooze, park or unpark sent from this Mac places its ask until the Board catches up.
 */
export function buildInbox(input: {
  readonly data: BoardData | null;
  readonly reads: InboxBoardReads;
  readonly sent: BoardSentAnswers;
  readonly moves: InboxMoveRecords;
  /** The Space's threads. */
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly rules: InboxThreadRules;
  /** The threads whose requests the Space lists, its root threads' own; `threads` when unset. */
  readonly requestThreads?: ReadonlyArray<EnvironmentThreadShell>;
  /** The cards of the threads' pending requests read so far, by inboxRequestKey. */
  readonly requestCards?: ReadonlyMap<string, InboxRequestCard>;
  /** The Space's desks' projects (boardProjectEntries). */
  readonly projects?: ReadonlyArray<BoardProjectEntry>;
  /** The Space's desks' runs that left their feeds lately (inboxEndedRuns). */
  readonly endedRuns?: ReadonlyArray<InboxEndedRunEntry>;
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
      at: latest(latest(row.item.checked, sent?.sentAt ?? null), row.item.turnSince ?? null),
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
  const requests = (input.requestThreads ?? input.threads).flatMap(
    (thread): InboxRequestEntry[] => {
      const request = inboxThreadRequest(thread);
      if (request === null) return [];
      const key = inboxRequestKey(thread, request.id);
      const card = input.requestCards?.get(key);
      return [
        {
          kind: "request",
          key,
          requestId: request.requestId,
          thread,
          request: card?.kind ?? request.kind,
          title: card?.title ?? null,
          at: request.at,
          more: request.more,
        },
      ];
    },
  );
  const newestFirst = (entries: ReadonlyArray<InboxItemEntry>) =>
    entries.toSorted((a, b) => time(b.at) - time(a.at));
  const openRuns = inboxRuns(input.data?.desks ?? []);
  const sortedNeeds = needs.toSorted((a, b) => compareInboxUrgency(a.row.item, b.row.item, now));
  const needsRows = inboxNeedsRows({ needs: sortedNeeds, requests }, now);
  const held = heldAmong(input.threads);
  const projects = (input.projects ?? []).map((project): InboxProjectEntry => {
    const reaches = (ref: { readonly environmentId: string; readonly threadId: string } | null) =>
      ref !== null &&
      project.lineage.has(
        sidebarThreadKey({
          environmentId: EnvironmentId.make(ref.environmentId),
          id: ThreadId.make(ref.threadId),
        }),
      );
    return {
      kind: "project",
      key: project.key,
      project,
      asks: needsRows.filter((entry) =>
        entry.kind === "request"
          ? project.lineage.has(sidebarThreadKey(entry.thread))
          : reaches(boardThreadLinkRef(entry.row.item.thread, held)),
      ),
      runs: openRuns.filter((entry) => reaches(runOwnerRef(entry.run, held))),
    };
  });
  const runs = openRuns.map((entry) => {
    const name = projects.find((project) => project.runs.includes(entry))?.project.name ?? "";
    return name === "" ? entry : { ...entry, project: name };
  });
  const threadKeys = (
    refs: ReadonlyArray<{ readonly environmentId: string; readonly threadId: string } | null>,
  ) =>
    new Set(refs.flatMap((ref) => (ref === null ? [] : [`${ref.environmentId}:${ref.threadId}`])));
  const lanes = inboxLanes({
    threads: input.threads,
    rules: input.rules,
    requests,
    shownBy: threadKeys([
      ...openRuns.map((entry) => runOwnerRef(entry.run, held)),
      ...acting.flatMap(({ row, sent }) => [sent, boardThreadLinkRef(row.item.thread, held)]),
    ]),
    askedBy: threadKeys(needs.map(({ row }) => boardThreadLinkRef(row.item.thread, held))),
  });
  return {
    runs,
    lanes,
    projects,
    needs: sortedNeeds,
    requests,
    replies,
    inflight: {
      stuck: newestFirst(acting.filter((entry) => isStuckAsk(entry, now))),
      acting: newestFirst(acting.filter((entry) => !isStuckAsk(entry, now))),
    },
    snoozed: [...snoozed, ...notReady].toSorted(compareSnoozed),
    notReady,
    closed: [
      ...inboxClosed(input.data, input.reads, input.sent, input.threads, input.rules),
      ...(input.endedRuns ?? []),
    ].toSorted((a, b) => time(b.at) - time(a.at)),
  };
}

/** A tab's asks, top to bottom. Closed and Projects have none. */
export function inboxTabItems(model: InboxModel, tab: InboxTab): ReadonlyArray<InboxItemEntry> {
  switch (tab) {
    case "closed":
    case "projects":
      return [];
    case "workstreams":
      return model.needs;
    case "running":
      return [...model.inflight.stuck, ...model.inflight.acting];
    default:
      return model[tab];
  }
}

/** A card Running lists: an open run from a desk's feed, or an answered ask a bot is acting on. */
export type InboxRunningEntry = InboxRunEntry | InboxItemEntry;

/**
 * Running's cards in one order: runs stalled, slow, offline, then running, then stuck asks,
 * then the other answered asks, newest activity first.
 */
export const inboxRunningEntries = (model: InboxModel): ReadonlyArray<InboxRunningEntry> => [
  ...model.runs,
  ...inboxTabItems(model, "running"),
];

/** A row the desk, domain and label picks apply to. */
type InboxTaggedEntry =
  | InboxItemEntry
  | InboxClosedAsk
  | InboxRunEntry
  | InboxEndedRunEntry
  | InboxProjectEntry;

/** An ask's domain and labels; null for runs and projects, which only the desk pick filters. */
const entryTags = (entry: InboxTaggedEntry): Pick<BoardItem, "domain" | "labels"> | null =>
  entry.kind === "item" ? entry.row.item : entry.kind === "closed" ? entry : null;

const entryDesk = (entry: InboxTaggedEntry) =>
  entry.kind === "item"
    ? entry.row.desk
    : entry.kind === "project"
      ? entry.project.desk
      : entry.desk;

export const isClosedAsk = (entry: InboxClosedEntry): entry is InboxClosedAsk =>
  entry.kind === "closed";

/** The rows of a tab the picks apply to: every row but threads. */
function inboxTabTagged(model: InboxModel, tab: InboxTab): ReadonlyArray<InboxTaggedEntry> {
  switch (tab) {
    case "closed":
      return model.closed.filter(
        (entry): entry is InboxClosedAsk | InboxEndedRunEntry => entry.kind !== "settled",
      );
    case "running":
      return inboxRunningEntries(model);
    case "projects":
      return model.projects;
    default:
      return inboxTabItems(model, tab);
  }
}

/** The tabs that list live asks: Closed lists what left the Board, Projects the desks' plans. */
export type InboxAskTab = Exclude<InboxTab, "closed" | "projects" | "workstreams">;

const ASK_TABS = INBOX_TABS.filter(
  (tab): tab is InboxAskTab => tab !== "closed" && tab !== "projects" && tab !== "workstreams",
);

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

/**
 * How many rows a tab lists; Needs you counts its asks and thread requests, not its replies, and
 * Running its runs, answered asks and working lanes, not the finished ones.
 */
export function inboxTabCount(model: InboxModel, tab: InboxTab): number {
  switch (tab) {
    case "closed":
      return model.closed.length;
    case "projects":
      return model.projects.length;
    case "running":
      // Workstreams lists the lanes under their efforts.
      return inboxRunningEntries(model).length + (model.work ? 0 : model.lanes.working.length);
    case "workstreams":
      return model.needs.length + model.requests.length;
    case "needs": {
      const listed = listedNeeds(model);
      return listed.needs.length + listed.requests.length;
    }
    case "snoozed":
      return inboxTabItems(model, tab).length;
  }
}

/**
 * The rows a tab lists, top to bottom, which its steps follow: Needs you lists its thread requests
 * among its asks and its replies after them, Running its runs before its asks (its lanes, plain
 * threads, aren't stepped through), Projects its groups.
 */
export function inboxSequence(
  model: InboxModel,
  tab: InboxTab,
  now: number = Date.now(),
): ReadonlyArray<InboxEntry> {
  if (tab === "running") return inboxRunningEntries(model);
  if (tab === "projects") return groupProjects(model.projects).flatMap((group) => group.entries);
  const asks = inboxTabAsks(model, tab, now);
  return tab === "needs" ? [...asks, ...listedNeeds(model).replies] : asks;
}

/** A tab's asks as it lists them, which its advance and Open Ask 1–9 follow: Needs you's with its thread requests. */
export function inboxTabAsks(
  model: InboxModel,
  tab: InboxTab,
  now: number = Date.now(),
): ReadonlyArray<InboxItemEntry | InboxRequestEntry> {
  if (tab === "workstreams") return model.work?.rows ?? inboxNeedsRows(model, now);
  return tab === "needs" ? inboxNeedsRows(listedNeeds(model), now) : inboxTabItems(model, tab);
}

/**
 * Whether the thread waits on the user's own answer (a request Needs you lists in its root
 * thread's Space, whichever Space that is), from its shell among `threads`.
 */
export function inboxThreadWaits(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  ref: { readonly environmentId: string; readonly threadId: string } | null,
): boolean {
  if (ref === null) return false;
  const thread = threads.find(
    (candidate) => candidate.environmentId === ref.environmentId && candidate.id === ref.threadId,
  );
  return thread !== undefined && inboxThreadRequest(thread) !== null;
}

/** The thread request Needs you lists by its key, or null. */
export const findInboxRequest = (model: InboxModel, key: string): InboxRequestEntry | null =>
  model.requests.find((entry) => entry.key === key) ?? null;

/** The Inbox's picks: domains and labels, and one desk (null for every desk). */
export interface InboxFilter extends BoardTagFilter {
  readonly desk: string | null;
}

export const NO_INBOX_FILTER: InboxFilter = { domains: [], labels: [], desk: null };

export const isInboxFilterActive = (filter: InboxFilter): boolean =>
  filter.desk !== null || isBoardTagFilterActive(filter);

const passesInboxFilter = (entry: InboxTaggedEntry, filter: InboxFilter) => {
  const tags = entryTags(entry);
  return (
    (tags === null || boardItemMatchesTags(tags, filter)) &&
    (filter.desk === null || entryDesk(entry).slug === filter.desk)
  );
};

/**
 * The model with only the rows the filter keeps; threads (replies, requests, lanes, settled) have
 * no desk, domain or labels and stay.
 */
export function filterInbox(model: InboxModel, filter: InboxFilter): InboxModel {
  if (!isInboxFilterActive(filter)) return model;
  const passes = (entry: InboxTaggedEntry) => passesInboxFilter(entry, filter);
  const keep = <T extends InboxTaggedEntry>(entries: ReadonlyArray<T>) => entries.filter(passes);
  return withKeptWork({
    ...model,
    runs: keep(model.runs),
    lanes: model.lanes,
    projects: keep(model.projects),
    needs: keep(model.needs),
    requests: model.requests,
    replies: model.replies,
    inflight: { stuck: keep(model.inflight.stuck), acting: keep(model.inflight.acting) },
    snoozed: keep(model.snoozed),
    notReady: keep(model.notReady),
    closed: model.closed.filter((entry) => entry.kind === "settled" || passes(entry)),
  });
}

/** A thread's title by its link, for search; undefined for one this client doesn't hold. */
export type InboxThreadTitles = (
  thread: { readonly environmentId: string; readonly threadId: string } | null,
) => string | undefined;

/**
 * The tab's rows whose ask, summary, details, desk or source thread title holds the query, any
 * case; the other tabs as they are. An empty query keeps every row.
 */
export function searchInbox(
  model: InboxModel,
  tab: InboxTab,
  query: string,
  titleOf: InboxThreadTitles,
): InboxModel {
  const needle = query.trim().toLowerCase();
  if (needle === "") return model;
  const hit = (texts: ReadonlyArray<string | null | undefined>) =>
    texts.some((text) => text != null && text.toLowerCase().includes(needle));
  const item = (entry: InboxItemEntry) => {
    const { item: ask, desk } = entry.row;
    return hit([
      plainBoardText(ask.ask),
      plainBoardText(ask.summary),
      askListLine(ask),
      ask.details ?? ask.body,
      ask.banner,
      desk.name,
      titleOf(boardThreadLinkRef(ask.thread)),
      titleOf(entry.sent),
    ]);
  };
  switch (tab) {
    case "workstreams":
      return model;
    case "needs":
      return withKeptWork({
        ...model,
        needs: model.needs.filter(item),
        requests: model.requests.filter((entry) => hit([entry.thread.title, entry.title])),
        replies: model.replies.filter((entry) => hit([entry.thread.title])),
      });
    case "running":
      return {
        ...model,
        runs: model.runs.filter(({ run, desk }) =>
          hit([run.title, run.goal, run.lastEvent?.text, run.note, run.host, desk.name]),
        ),
        lanes: {
          working: model.lanes.working.filter((entry) => hit([entry.thread.title])),
          finished: model.lanes.finished.filter((entry) => hit([entry.thread.title])),
        },
        inflight: {
          stuck: model.inflight.stuck.filter(item),
          acting: model.inflight.acting.filter(item),
        },
      };
    case "projects":
      return {
        ...model,
        projects: model.projects.filter(({ project }) =>
          hit([
            project.name,
            project.plan.next,
            ...(project.plan.chunks ?? []).map((chunk) => chunk.title),
          ]),
        ),
      };
    case "snoozed":
      return {
        ...model,
        snoozed: model.snoozed.filter(item),
        notReady: model.notReady.filter(item),
      };
    case "closed":
      return {
        ...model,
        closed: model.closed.filter((entry) =>
          entry.kind === "settled"
            ? hit([entry.thread.title])
            : entry.kind === "ended"
              ? hit([entry.title, entry.desk.name])
              : hit([
                  plainBoardText(entry.ask),
                  plainBoardText(entry.summary),
                  entry.answer?.text,
                  entry.desk.name,
                  titleOf(entry.thread),
                ]),
        ),
      };
  }
}

/** Whether a Projects search for `query` lists the project. */
export const inboxProjectMatches = (entry: InboxProjectEntry, query: string): boolean =>
  searchInbox({ ...EMPTY_INBOX, projects: [entry] }, "projects", query, () => undefined).projects
    .length > 0;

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
    if (tags === null) continue;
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
