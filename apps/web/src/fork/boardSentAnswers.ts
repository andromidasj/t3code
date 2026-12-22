import * as Schema from "effect/Schema";
import { useEffect, useSyncExternalStore } from "react";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";

import { askQuestionCount } from "./askQuestions.logic";
import { boardItemKey, parseBoardItemKey, plainBoardText } from "./board.logic";
import type { BoardAnswerDestination } from "./boardAnswer.logic";
import { readLatestBoardSnapshot, useBoardData, type BoardData, type BoardItem } from "./boardData";
import { retireSentNotice } from "./inboxUiStore";

export interface BoardSentAnswer {
  readonly answer: string;
  /** The ask, its domain and labels, so Closed can list it once it leaves the Board. */
  readonly ask?: string | undefined;
  readonly domain?: string | null | undefined;
  readonly labels?: ReadonlyArray<string> | undefined;
  /** The ask's words when answered (boardAnswerFingerprint); the answer holds it until they change. */
  readonly fingerprint: string;
  /** The ask's start when answered, null for none; older builds didn't keep it. */
  readonly startsAt?: string | null | undefined;
  /** The ask was `when: later` when answered; older builds didn't keep it. */
  readonly later?: boolean | undefined;
  readonly sentAt: string;
  readonly environmentId: string;
  readonly threadId: string;
  /** The message the answer went out as; older builds didn't keep it. */
  readonly messageId?: string | undefined;
  /** A Reopen sent since: the answer no longer holds its ask, but Closed still shows it. */
  readonly reopenedAt?: string | undefined;
  /** Its desk closed the ask since, so the answer doesn't hold the same id open again. */
  readonly closed?: boolean | undefined;
  /** Its desk snoozed or parked the ask since, so the answer lets go of it for good. */
  readonly rescheduled?: boolean | undefined;
  /** How many of the user's questions the ask had answered then; older builds didn't keep it. */
  readonly questions?: number | undefined;
  /** Its bot answered one more since: what went out was a question, so it lets go for good. */
  readonly questioned?: boolean | undefined;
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
    startsAt: Schema.optional(Schema.NullOr(Schema.String)),
    later: Schema.optional(Schema.Boolean),
    sentAt: Schema.String,
    environmentId: Schema.String,
    threadId: Schema.String,
    messageId: Schema.optional(Schema.String),
    reopenedAt: Schema.optional(Schema.String),
    closed: Schema.optional(Schema.Boolean),
    rescheduled: Schema.optional(Schema.Boolean),
    questions: Schema.optional(Schema.Number),
    questioned: Schema.optional(Schema.Boolean),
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

type AskWords = Pick<BoardItem, "ask" | "summary" | "options">;
type AskStart = Pick<BoardItem, "startsAt" | "when">;
type AskNotes = Pick<BoardItem, "details" | "body">;
type AnsweredAsk = AskWords & AskStart & AskNotes;

/**
 * What a sent answer keeps of its ask: how it read, its start, the questions its bot had answered,
 * and enough for Closed to list it.
 */
export const boardSentAsk = (item: AnsweredAsk & Pick<BoardItem, "domain" | "labels">) => ({
  ask: item.ask,
  domain: item.domain,
  labels: item.labels,
  fingerprint: boardAnswerFingerprint(item),
  startsAt: item.startsAt,
  later: item.when === "later",
  questions: askQuestionCount(item),
});

/** The ask's words and choices, as an answer and the read marks record them. */
export const boardAnswerFingerprint = (item: AskWords) =>
  JSON.stringify([item.ask, item.summary, item.options.map((option) => option.label)]);

const isText = (value: unknown) => typeof value === "string";

/** The words an answer was for, as every build's fingerprint records them. */
function answeredWords(
  entry: BoardSentAnswer,
): { ask: string; summary: string; choices: ReadonlyArray<string> } | null {
  try {
    const [ask, summary, choices] = JSON.parse(entry.fingerprint) as ReadonlyArray<unknown>;
    return typeof ask === "string" &&
      typeof summary === "string" &&
      Array.isArray(choices) &&
      choices.every(isText)
      ? { ask, summary, choices }
      : null;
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
  const answered = answeredWords(entry);
  return (
    answered !== null &&
    sameBoardText(answered.ask, question.ask) &&
    sameBoardText(answered.summary, question.summary)
  );
}

/** The ask's question, summary and choices still read as they did when answered. */
const readsAsAnswered = (entry: BoardSentAnswer, item: AskWords) => {
  const choices = answeredWords(entry)?.choices;
  return (
    choices !== undefined &&
    isBoardSentAnswerFor(entry, item) &&
    choices.length === item.options.length &&
    choices.every((choice, index) => sameBoardText(choice, item.options[index]!.label))
  );
};

/**
 * The ask's desk gave it another start, one after the answer, or parked it (`when: later`), as an
 * answer like "snooze until Monday" asks for. An unchanged start never counts, even once it passes.
 */
const rescheduledSince = (entry: BoardSentAnswer, item: AskStart): boolean => {
  if (entry.rescheduled === true) return true;
  if (entry.later === false && item.when === "later") return true;
  if (entry.startsAt === undefined || item.startsAt === null) return false;
  const start = Date.parse(item.startsAt);
  return (
    start > Date.parse(entry.sentAt) &&
    (entry.startsAt === null || start !== Date.parse(entry.startsAt))
  );
};

/** The ask's bot answered another of the user's questions since; an edited entry doesn't count. */
const questionedSince = (entry: BoardSentAnswer, item: AskNotes): boolean =>
  entry.questioned === true ||
  (entry.questions !== undefined && askQuestionCount(item) > entry.questions);

/** The item's answer from this Mac, unless a Reopen or its desk closing the ask let go of it. */
const heldAnswer = (sent: BoardSentAnswers, key: string): BoardSentAnswer | null => {
  const entry = sent[key];
  return entry === undefined || entry.reopenedAt !== undefined || entry.closed === true
    ? null
    : entry;
};

/**
 * The answer sent for this item while it stands, and the item takes no other: until the ask's own
 * words change, its desk snoozes or parks it, or its bot answers it as a question, whatever else
 * the bot does and however long it takes.
 */
export function findBoardSentAnswer(
  sent: BoardSentAnswers,
  key: string,
  item: AnsweredAsk,
): BoardSentAnswer | null {
  const entry = heldAnswer(sent, key);
  return entry !== null &&
    readsAsAnswered(entry, item) &&
    !rescheduledSince(entry, item) &&
    !questionedSince(entry, item)
    ? entry
    : null;
}

/**
 * The answer sent for this item before it asked again: `reworded`, or else only snoozed or parked.
 * Null for a question, which its bot answered on the ask.
 */
export function findRevisedBoardAnswer(
  sent: BoardSentAnswers,
  key: string,
  item: AnsweredAsk,
): { readonly answer: string; readonly reworded: boolean } | null {
  const entry = heldAnswer(sent, key);
  if (entry === null || questionedSince(entry, item)) return null;
  const reworded = !readsAsAnswered(entry, item);
  return reworded || rescheduledSince(entry, item) ? { answer: entry.answer, reworded } : null;
}

/** The keys of answers whose ask its desk has closed since, not marked `closed` yet. */
export function boardAnswersClosed(data: BoardData | null, sent: BoardSentAnswers): string[] {
  const desks = new Map((data?.desks ?? []).map((desk) => [desk.slug, desk]));
  return Object.keys(sent).filter((key) => {
    const entry = heldAnswer(sent, key);
    const id = parseBoardItemKey(key);
    const desk = desks.get(id?.deskSlug ?? "");
    const done = desk?.done.find((candidate) => candidate.id === id?.itemId);
    if (entry === null || desk === undefined || done === undefined) return false;
    // Open as well, the closed one can be an earlier ask of the same id.
    const open = desk.items.some((item) => item.id === id?.itemId);
    return !open || Date.parse(done.closedAt) > Date.parse(entry.sentAt);
  });
}

function heldAnswerKeys(
  data: BoardData | null,
  sent: BoardSentAnswers,
  pick: (entry: BoardSentAnswer, item: BoardItem) => boolean,
): string[] {
  return (data?.desks ?? []).flatMap((desk) =>
    desk.items.flatMap((item) => {
      const key = boardItemKey(desk.slug, item.id);
      const entry = heldAnswer(sent, key);
      return entry !== null && pick(entry, item) ? [key] : [];
    }),
  );
}

/** The keys of answers whose ask its desk has snoozed or parked since, not marked `rescheduled` yet. */
export const boardAnswersRescheduled = (data: BoardData | null, sent: BoardSentAnswers) =>
  heldAnswerKeys(
    data,
    sent,
    (entry, item) => entry.rescheduled !== true && rescheduledSince(entry, item),
  );

/** The keys of answers whose bot has answered them as a question since, not marked `questioned` yet. */
export const boardAnswersQuestioned = (data: BoardData | null, sent: BoardSentAnswers) =>
  heldAnswerKeys(
    data,
    sent,
    (entry, item) => entry.questioned !== true && questionedSince(entry, item),
  );

/**
 * Gives an older build's answers, which kept no count of the questions answered on their ask, the
 * count it has as this build first reads it, so only a later one lets go.
 */
export function countBoardAnswerQuestions(data: BoardData | null, sent: BoardSentAnswers): void {
  const counts = new Map(
    (data?.desks ?? []).flatMap((desk) =>
      desk.items.flatMap((item) => {
        const key = boardItemKey(desk.slug, item.id);
        return sent[key] !== undefined && sent[key].questions === undefined
          ? [[key, askQuestionCount(item)] as const]
          : [];
      }),
    ),
  );
  if (counts.size === 0) return;
  writeLocalStorageValue(
    SENT_ANSWERS_KEY,
    (current: BoardSentAnswers) => {
      const next = { ...current };
      for (const [key, questions] of counts) {
        const entry = next[key];
        if (entry !== undefined && entry.questions === undefined)
          next[key] = { ...entry, questions };
      }
      return next;
    },
    NO_SENT_ANSWERS,
    SentAnswersSchema,
  );
}

/**
 * Lets go of those answers for good: a reopened ask leaves its desk's `done`, a snoozed one can
 * lose its start again, and a bot can tidy its answered questions away.
 */
export function markBoardAnswers(
  keys: ReadonlyArray<string>,
  mark: "closed" | "rescheduled" | "questioned",
): void {
  if (keys.length === 0) return;
  writeLocalStorageValue(
    SENT_ANSWERS_KEY,
    (current: BoardSentAnswers) => {
      const next = { ...current };
      for (const key of keys) {
        const entry = next[key];
        if (entry !== undefined) next[key] = { ...entry, [mark]: true };
      }
      return next;
    },
    NO_SENT_ANSWERS,
    SentAnswersSchema,
  );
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

/** The board with every item an answer from this Mac still holds shown as being worked on. */
export function withAnswersFromHere(
  data: BoardData | null,
  sent: BoardSentAnswers,
): BoardData | null {
  if (data === null || Object.keys(sent).length === 0) return data;
  let changed = false;
  const desks = data.desks.map((desk) => {
    let deskChanged = false;
    const items = desk.items.map((item) => {
      if (item.status === "working") return item;
      if (findBoardSentAnswer(sent, boardItemKey(desk.slug, item.id), item) === null) return item;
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
  const closed = boardAnswersClosed(board.data, sent).join("\n");
  const rescheduled = boardAnswersRescheduled(board.data, sent).join("\n");
  const questioned = boardAnswersQuestioned(board.data, sent).join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records on this device that a desk closed, snoozed, parked or answered a question on an answered ask, which the Board can stop saying
  useEffect(() => {
    if (closed !== "") markBoardAnswers(closed.split("\n"), "closed");
    if (rescheduled !== "") markBoardAnswers(rescheduled.split("\n"), "rescheduled");
    if (questioned !== "") markBoardAnswers(questioned.split("\n"), "questioned");
  }, [closed, questioned, rescheduled]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fills in on this device what an older build's stored answers lack, from the Board as first read
  useEffect(() => countBoardAnswerQuestions(board.data, sent), [board.data, sent]);
  return { ...board, data: withAnswersFromHere(board.data, sent), sent };
}

/** useAnsweredBoardData as last read, for a check at send time outside React. */
export function readAnsweredBoardData(): BoardData | null {
  return withAnswersFromHere(readLatestBoardSnapshot().data, readBoardSentAnswers());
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
