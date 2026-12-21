import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";

import {
  boardAskRevision,
  boardItemKey,
  isBoardAskRevision,
  plainBoardText,
  type RevisedBoardItem,
} from "./board.logic";
import type { BoardAnswerDestination } from "./boardAnswer.logic";
import { readLatestBoardSnapshot, useBoardData, type BoardData, type BoardItem } from "./boardData";
import { retireSentNotice } from "./inboxUiStore";

export interface BoardSentAnswer {
  readonly answer: string;
  /** The ask, its domain and labels, so Closed can list it once it leaves the Board. */
  readonly ask?: string | undefined;
  readonly domain?: string | null | undefined;
  readonly labels?: ReadonlyArray<string> | undefined;
  /** The ask as it read when answered, in an older build's narrower form (boardAnswerFingerprint). */
  readonly fingerprint: string;
  /** The ask's revision when answered (boardAskRevision); a bot that revises it asks again. */
  readonly revision?: string | undefined;
  readonly sentAt: string;
  readonly environmentId: string;
  readonly threadId: string;
  /** The message the answer went out as; older builds didn't keep it. */
  readonly messageId?: string | undefined;
  /** A Reopen sent since: the answer no longer holds its ask, but Closed still shows it. */
  readonly reopenedAt?: string | undefined;
}

export type BoardSentAnswers = Readonly<Record<string, BoardSentAnswer>>;

const SENT_ANSWERS_KEY = "t3code:fork:board-sent-answers";
const SentAnswersSchema = Schema.Record(
  Schema.String,
  Schema.Struct({
    answer: Schema.String,
    ask: Schema.optional(Schema.String),
    domain: Schema.optional(Schema.NullOr(Schema.String)),
    labels: Schema.optional(Schema.Array(Schema.String)),
    fingerprint: Schema.String,
    revision: Schema.optional(Schema.String),
    sentAt: Schema.String,
    environmentId: Schema.String,
    threadId: Schema.String,
    messageId: Schema.optional(Schema.String),
    reopenedAt: Schema.optional(Schema.String),
  }),
);
const NO_SENT_ANSWERS: BoardSentAnswers = {};

const NO_SUBSCRIPTION = () => () => {};
const NOTHING_STORED = () => null;
const readStoredText = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const decodeStored = <T, E>(schema: Schema.Codec<T, E>, text: string | null, initial: T): T => {
  if (text === null) return initial;
  try {
    return Schema.decodeSync(Schema.fromJsonString(schema))(text);
  } catch {
    return initial;
  }
};

/**
 * useLocalStorage that reads and subscribes only while `active`, so a chat with no Board ask
 * open never decodes these records.
 */
function useStoredValue<T, E>(
  active: boolean,
  key: string,
  initial: T,
  schema: Schema.Codec<T, E>,
): [T, (value: T | ((current: T) => T)) => void] {
  const text = useSyncExternalStore(
    active ? (onChange) => subscribeLocalStorageKey(key, onChange) : NO_SUBSCRIPTION,
    active ? () => readStoredText(key) : NOTHING_STORED,
    NOTHING_STORED,
  );
  return [
    decodeStored(schema, text, initial),
    (next) => writeLocalStorageValue(key, next, initial, schema),
  ];
}

/** Answers sent from this Mac's Board, by item key; shared by every Board view. */
export function useBoardSentAnswers(active = true) {
  const [sent] = useStoredValue(active, SENT_ANSWERS_KEY, NO_SENT_ANSWERS, SentAnswersSchema);
  return [sent, writeBoardSentAnswers] as const;
}

/** Every write records a new answer, which retires the "Sent to" bar naming an earlier one. */
function writeBoardSentAnswers(
  update: BoardSentAnswers | ((current: BoardSentAnswers) => BoardSentAnswers),
): void {
  retireSentNotice();
  writeLocalStorageValue(SENT_ANSWERS_KEY, update, NO_SENT_ANSWERS, SentAnswersSchema);
}

/** The same answers, read once, such as when the Inbox's composer checks its item. */
export function readBoardSentAnswers(): BoardSentAnswers {
  return readLocalStorageValue(SENT_ANSWERS_KEY, NO_SENT_ANSWERS, SentAnswersSchema);
}

type AnsweredItem = RevisedBoardItem & Pick<BoardItem, "checked">;

/** What a sent answer keeps of its ask: how it read, and enough for Closed to list it later. */
export const boardSentAsk = (item: RevisedBoardItem) => ({
  ask: item.ask,
  domain: item.domain,
  labels: item.labels,
  fingerprint: boardAnswerFingerprint(item),
  revision: boardAskRevision(item),
});

/** The ask's words and choices, as older builds recorded an answer's ask and read marks still do. */
export const boardAnswerFingerprint = (item: Pick<BoardItem, "ask" | "summary" | "options">) =>
  JSON.stringify([item.ask, item.summary, item.options.map((option) => option.label)]);

/** The question an answer was for, as every build's fingerprint records it: [ask, summary, options]. */
function answeredQuestion(entry: BoardSentAnswer): { ask: string; summary: string } | null {
  try {
    const [ask, summary] = JSON.parse(entry.fingerprint) as ReadonlyArray<unknown>;
    return typeof ask === "string" && typeof summary === "string" ? { ask, summary } : null;
  } catch {
    return null;
  }
}

// board.py links a backticked item id only while that item is open, so a closed ask's text can
// differ from how it read when answered by links alone.
const sameBoardText = (a: string, b: string) =>
  plainBoardText(a).trim() === plainBoardText(b).trim();

/** The answer was for this question (ask and summary), which a bot may since have rewritten. */
export function isBoardSentAnswerFor(
  entry: BoardSentAnswer,
  question: Pick<BoardItem, "ask" | "summary">,
): boolean {
  const answered = answeredQuestion(entry);
  return (
    answered !== null &&
    sameBoardText(answered.ask, question.ask) &&
    sameBoardText(answered.summary, question.summary)
  );
}

/**
 * The ask still reads as it did when answered. A bot working on the answer (or this Mac standing
 * in for it, withAnswersFromHere) is what the answer asked for, so `working` isn't a revision.
 */
const readsAsAnswered = (item: AnsweredItem, entry: BoardSentAnswer) =>
  entry.revision === undefined
    ? entry.fingerprint === boardAnswerFingerprint(item)
    : isBoardAskRevision(
        entry.revision,
        item.status === "working" ? { ...item, status: null } : item,
      );

const time = (value: string | null) => (value === null ? Number.NaN : Date.parse(value));

/** The bot looked at the item again after the answer went out. */
const checkedSince = (item: AnsweredItem, entry: BoardSentAnswer) =>
  time(item.checked) > time(entry.sentAt);

/**
 * The answer sent for this item, while it still stands: the item reads as it did, and the bot
 * either hasn't looked again or is still working on it. Null when the item can be answered.
 */
export function findBoardSentAnswer(
  sent: BoardSentAnswers,
  key: string,
  item: AnsweredItem,
): BoardSentAnswer | null {
  const entry = sent[key];
  if (entry === undefined || entry.reopenedAt !== undefined || !readsAsAnswered(item, entry)) {
    return null;
  }
  return checkedSince(item, entry) && item.status !== "working" ? null : entry;
}

/** Records an answer that went out from this Mac, outside a component (the Inbox's composer). */
export function rememberBoardSentAnswer(key: string, entry: BoardSentAnswer): void {
  writeBoardSentAnswers((current) => recordBoardSentAnswer(current, key, entry));
}

/** A Reopen went out for the ask this answer closed, so the answer stops holding it. */
export function retireBoardSentAnswer(key: string, sentAt: string, reopenedAt: string): void {
  writeBoardSentAnswers((current) => {
    const entry = current[key];
    return entry === undefined || entry.sentAt !== sentAt
      ? current
      : { ...current, [key]: { ...entry, reopenedAt } };
  });
}

/**
 * The thread's record of an answer this Mac sent: its text after a queued edit, or null when the
 * message no longer answers the ask. Not a new answer, so a live Sent bar stays.
 */
export function reviseBoardSentAnswer(key: string, sentAt: string, answer: string | null): void {
  writeLocalStorageValue(
    SENT_ANSWERS_KEY,
    (current: BoardSentAnswers) => {
      const entry = current[key];
      if (entry === undefined || entry.sentAt !== sentAt || entry.answer === answer) return current;
      if (answer !== null) return { ...current, [key]: { ...entry, answer } };
      return Object.fromEntries(Object.entries(current).filter(([other]) => other !== key));
    },
    NO_SENT_ANSWERS,
    SentAnswersSchema,
  );
}

/** The answer this Mac sent last, or null before any. */
export function latestBoardSentAnswer(sent: BoardSentAnswers): BoardSentAnswer | null {
  let latest: BoardSentAnswer | null = null;
  for (const entry of Object.values(sent)) {
    if (latest === null || entry.sentAt > latest.sentAt) latest = entry;
  }
  return latest;
}

const KEPT_SENT_ANSWERS = 100;

/** Adds an answer and keeps only the newest ones, so the record stays small. */
export function recordBoardSentAnswer(
  sent: BoardSentAnswers,
  key: string,
  entry: BoardSentAnswer,
): BoardSentAnswers {
  const entries = Object.entries({ ...sent, [key]: entry })
    .toSorted(([, a], [, b]) => b.sentAt.localeCompare(a.sentAt))
    .slice(0, KEPT_SENT_ANSWERS);
  return Object.fromEntries(entries);
}

// Long enough for a bot to pick an answer up; after that the item waits on Josh again.
const ANSWERED_HERE_FOR_MS = 2 * 60 * 60 * 1000;

/**
 * The board with items answered from this Mac shown as being worked on, until the bot's next
 * check of them says otherwise (it sets `status: working` itself, or rewrites the item).
 */
export function withAnswersFromHere(
  data: BoardData | null,
  sent: BoardSentAnswers,
  now: number,
): BoardData | null {
  if (data === null || Object.keys(sent).length === 0) return data;
  let changed = false;
  const desks = data.desks.map((desk) => {
    let deskChanged = false;
    const items = desk.items.map((item) => {
      if (item.status === "working") return item;
      const entry = findBoardSentAnswer(sent, boardItemKey(desk.slug, item.id), item);
      if (entry === null || checkedSince(item, entry)) return item;
      if (now - time(entry.sentAt) > ANSWERED_HERE_FOR_MS) return item;
      deskChanged = true;
      return { ...item, status: "working" };
    });
    if (!deskChanged) return desk;
    changed = true;
    return { ...desk, items };
  });
  return changed ? { ...data, desks } : data;
}

/**
 * useBoardData with this Mac's answers laid over it, so every count and list agrees, and those
 * answers as read for it (`sent`).
 */
export function useAnsweredBoardData(active = true) {
  const board = useBoardData(active);
  const [sent] = useBoardSentAnswers(active);
  // The last read stands in for the clock: it moves every 30 seconds, plenty for a 2-hour expiry.
  const now = board.lastFetchedAt === null ? Number.NaN : Date.parse(board.lastFetchedAt);
  return { ...board, data: withAnswersFromHere(board.data, sent, now), sent };
}

/** useAnsweredBoardData as last read, for a check at send time outside React. */
export function readAnsweredBoardData(): BoardData | null {
  const board = readLatestBoardSnapshot();
  const now = board.lastFetchedAt === null ? Number.NaN : Date.parse(board.lastFetchedAt);
  return withAnswersFromHere(board.data, readBoardSentAnswers(), now);
}

const DestinationSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("thread"),
    environmentId: Schema.String,
    threadId: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("new"),
    environmentId: Schema.String,
    projectId: Schema.String,
    projectTitle: Schema.String,
  }),
]);

export interface BoardAnswerRoute {
  readonly destination: BoardAnswerDestination;
  /** The item's `thread` when this was picked; a bot that moves the item drops the pick. */
  readonly forThread: string | null;
}

const ANSWER_ROUTES_KEY = "t3code:fork:board-answer-routes";
const AnswerRoutesSchema = Schema.Record(
  Schema.String,
  Schema.Struct({ destination: DestinationSchema, forThread: Schema.NullOr(Schema.String) }),
);
const NO_ANSWER_ROUTES: Readonly<Record<string, BoardAnswerRoute>> = {};

const routeFor = (
  routes: Readonly<Record<string, BoardAnswerRoute>>,
  key: string,
  itemThread: string | null,
) => {
  const route = routes[key];
  return route !== undefined && route.forThread === itemThread ? route.destination : null;
};

/** This Mac's pick for one item's answers, read once, such as when the Inbox opens the item. */
export function readBoardAnswerRoute(
  key: string,
  itemThread: string | null,
): BoardAnswerDestination | null {
  return routeFor(
    readLocalStorageValue(ANSWER_ROUTES_KEY, NO_ANSWER_ROUTES, AnswerRoutesSchema),
    key,
    itemThread,
  );
}

/** Where this Mac sends one item's answers instead of the item's own thread. */
export function useBoardAnswerRoute(key: string, itemThread: string | null, active = true) {
  const [routes, setRoutes] = useStoredValue(
    active,
    ANSWER_ROUTES_KEY,
    NO_ANSWER_ROUTES,
    AnswerRoutesSchema,
  );
  const override = routeFor(routes, key, itemThread);
  const setOverride = (destination: BoardAnswerDestination | null) =>
    setRoutes((current) => {
      const next = { ...current };
      if (destination === null) delete next[key];
      else next[key] = { destination, forThread: itemThread };
      return next;
    });
  return [override, setOverride] as const;
}
