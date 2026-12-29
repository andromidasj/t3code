import * as Schema from "effect/Schema";
import { useEffect, useSyncExternalStore } from "react";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";

import { askQuestionCount } from "./askQuestions.logic";
import { askOpenRound, askReturn, askSentMessage, askTurnsHold } from "./askTurns.logic";
import { boardItemKey, findBoardItem, parseBoardItemKey, plainBoardText } from "./board.logic";
import type { BoardAnswerDestination } from "./boardAnswer.logic";
import {
  awaitBoardRead,
  readLatestBoardSnapshot,
  freshenBoard,
  useBoardData,
  type BoardData,
  type BoardDataSnapshot,
  type BoardDesk,
  type BoardItem,
} from "./boardData";
import { forgetInboxOpened } from "./inboxOpened";
import { retireSentNotice } from "./inboxUiStore";
import { sharedResult, sharedValue } from "./sharedResult";

/** One message this Mac sent on an ask. */
export interface BoardSentMessage {
  readonly answer: string;
  readonly sentAt: string;
  readonly environmentId: string;
  readonly threadId: string;
  /** The message it went out as; older builds didn't keep it. */
  readonly messageId?: string | undefined;
}

/** What this Mac last sent on an ask, which holds the ask by the rules below. */
export interface BoardSentAnswer extends BoardSentMessage {
  /** What it sent before that since the ask last asked, oldest first; older builds kept none. */
  readonly earlier?: ReadonlyArray<BoardSentMessage> | undefined;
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
  /** The Board has said `status: working` since it went out. */
  readonly seenWorking?: boolean | undefined;
  /** And then stopped: its bot handed the ask back, so the answer lets go of it for good. */
  readonly handedBack?: boolean | undefined;
}

/** What stands on an ask: its newest message, and the ones before it since it last asked. */
export type BoardStandingAnswer = BoardSentMessage & Pick<BoardSentAnswer, "earlier">;

/** Everything sent on the ask since it last asked, oldest first. */
export const boardSentMessages = (entry: BoardStandingAnswer): ReadonlyArray<BoardSentMessage> => [
  ...(entry.earlier ?? []),
  entry,
];

export type BoardSentAnswers = Readonly<Record<string, BoardSentAnswer>>;

const SENT_ANSWERS_KEY = "t3code:fork:board-sent-answers";
const SENT_MESSAGE_FIELDS = {
  answer: Schema.String,
  sentAt: Schema.String,
  environmentId: Schema.String,
  threadId: Schema.String,
  messageId: Schema.optional(Schema.String),
};
const SentAnswersSchema = Schema.Record(
  Schema.String,
  Schema.Struct({
    ...SENT_MESSAGE_FIELDS,
    earlier: Schema.optional(Schema.Array(Schema.Struct(SENT_MESSAGE_FIELDS))),
    ask: Schema.optional(Schema.String),
    domain: Schema.optional(Schema.NullOr(Schema.String)),
    labels: Schema.optional(Schema.Array(Schema.String)),
    fingerprint: Schema.String,
    startsAt: Schema.optional(Schema.NullOr(Schema.String)),
    later: Schema.optional(Schema.Boolean),
    reopenedAt: Schema.optional(Schema.String),
    closed: Schema.optional(Schema.Boolean),
    rescheduled: Schema.optional(Schema.Boolean),
    questions: Schema.optional(Schema.Number),
    questioned: Schema.optional(Schema.Boolean),
    seenWorking: Schema.optional(Schema.Boolean),
    handedBack: Schema.optional(Schema.Boolean),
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

const sharedSentAnswers = sharedValue<BoardSentAnswers>();

/** Answers sent from this Mac's Board, by item key; shared by every Board view. */
export function useBoardSentAnswers(active = true) {
  const [sent] = useStoredValue(active, SENT_ANSWERS_KEY, NO_SENT_ANSWERS, SentAnswersSchema);
  return [sharedSentAnswers(sent), writeBoardSentAnswers] as const;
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
type AskStatus = Pick<BoardItem, "status" | "turn" | "turnSince" | "turns" | "changes">;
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

/** The ask's bot said it was working after the answer went out, and no longer does. */
const handedBackSince = (entry: BoardSentAnswer, item: AskStatus): boolean =>
  entry.handedBack === true || (entry.seenWorking === true && item.status !== "working");

/** The item's answer from this Mac, unless a Reopen or its desk closing the ask let go of it. */
const heldAnswer = (sent: BoardSentAnswers, key: string): BoardSentAnswer | null => {
  const entry = sent[key];
  return entry === undefined || entry.reopenedAt !== undefined || entry.closed === true
    ? null
    : entry;
};

/**
 * This Mac's answer to an ask with a history, until the history has it; from then on it's ignored.
 * An ask that waits on the user in other words is a new one, which it doesn't answer.
 */
function pendingAnswer(
  sent: BoardSentAnswers,
  key: string,
  item: AskWords & AskStatus,
): BoardSentAnswer | null {
  const entry = heldAnswer(sent, key);
  if (entry === null || askTurnsHold(item.turns ?? [], entry)) return null;
  return item.turn === "josh" && !readsAsAnswered(entry, item) ? null : entry;
}

/** The ask as the bots' machine will have it once it reads what this Mac just sent. */
function withPendingAnswer<T extends AskStatus>(item: T, entry: BoardSentAnswer): T {
  const turns = item.turns ?? [];
  const pending = boardSentMessages(entry).filter((message) => !askTurnsHold(turns, message));
  return {
    ...item,
    status: "working",
    turn: "bot",
    turnSince: item.turn === "bot" ? item.turnSince : pending[0]?.sentAt,
    turns: [
      ...turns,
      ...pending.map(({ answer, sentAt, environmentId, threadId, messageId }) => ({
        at: sentAt,
        by: "josh" as const,
        kind: "message",
        text: answer,
        environmentId,
        threadId,
        messageId,
      })),
    ],
  };
}

/** What the user sent, from any device, that its bot hasn't given back yet. */
function standingTurn(item: AskStatus): BoardStandingAnswer | null {
  const messages = (askOpenRound(item)?.round.messages ?? []).flatMap(
    (entry) => askSentMessage(entry) ?? [],
  );
  const newest = messages.at(-1);
  return newest === undefined ? null : { ...newest, earlier: messages.slice(0, -1) };
}

/**
 * The answer sent for this item while it stands, and the item takes no other. With a history, the
 * bot's turn says so. Without one: until the ask's own words change, its desk snoozes or parks it,
 * or its bot answers it as a question or works on it and hands it back, whatever else the bot does
 * and however long it takes.
 */
export function findBoardSentAnswer(
  sent: BoardSentAnswers,
  key: string,
  item: AnsweredAsk & AskStatus,
): BoardStandingAnswer | null {
  if (item.turn !== undefined) {
    const pending = pendingAnswer(sent, key, item);
    return standingTurn(pending === null ? item : withPendingAnswer(item, pending));
  }
  const entry = heldAnswer(sent, key);
  return entry !== null &&
    readsAsAnswered(entry, item) &&
    !rescheduledSince(entry, item) &&
    !questionedSince(entry, item) &&
    !handedBackSince(entry, item)
    ? entry
    : null;
}

/** What brought an answered ask back: new words, a snooze or park, or its bot handing it back. */
export type BoardAnswerRelease = "reworded" | "rescheduled" | "handedBack";

/**
 * The last message sent for this item before it asked again, and why it did. Null for a question,
 * which its bot answered on the ask.
 */
export function findRevisedBoardAnswer(
  sent: BoardSentAnswers,
  key: string,
  item: AnsweredAsk & AskStatus,
): { readonly sent: BoardSentMessage; readonly release: BoardAnswerRelease } | null {
  if (item.turn !== undefined) {
    const returned = askReturn(item);
    // A reply speaks for itself, at the top of the ask.
    if (returned?.entry.kind !== "changed" || returned.message === null) return null;
    const message = askSentMessage(returned.message);
    if (message === null) return null;
    return { sent: message, release: item.changes?.state === "same" ? "handedBack" : "reworded" };
  }
  const entry = heldAnswer(sent, key);
  if (entry === null || questionedSince(entry, item)) return null;
  const release = !readsAsAnswered(entry, item)
    ? "reworded"
    : rescheduledSince(entry, item)
      ? "rescheduled"
      : handedBackSince(entry, item)
        ? "handedBack"
        : null;
  return release === null ? null : { sent: entry, release };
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

/** The keys of answers `pick` picks, on asks without a history: with one, only the history counts. */
function heldAnswerKeys(
  data: BoardData | null,
  sent: BoardSentAnswers,
  pick: (entry: BoardSentAnswer, item: BoardItem, desk: BoardDesk) => boolean,
): string[] {
  return (data?.desks ?? []).flatMap((desk) =>
    desk.items.flatMap((item) => {
      const key = boardItemKey(desk.slug, item.id);
      const entry = heldAnswer(sent, key);
      return entry !== null && item.turn === undefined && pick(entry, item, desk) ? [key] : [];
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
 * The keys of answers whose ask says `status: working` in a read from after they went out, not
 * marked `seenWorking` yet. A read from before says only what the bot did about an earlier message.
 */
export const boardAnswersSeenWorking = (
  board: Pick<BoardDataSnapshot, "data" | "lastFetchedAt" | "failed">,
  sent: BoardSentAnswers,
) =>
  heldAnswerKeys(
    board.data,
    sent,
    (entry, item, desk) =>
      entry.seenWorking !== true &&
      item.status === "working" &&
      board.lastFetchedAt !== null &&
      Date.parse(board.lastFetchedAt) >= Date.parse(entry.sentAt) &&
      // A failed read leaves its machine's asks as they were.
      !board.failed.includes(desk.environmentId ?? ""),
  );

/** Whether an answer's ask already said `status: working`, so only a later read's time tells. */
export const boardAnswersAwaitRead = (
  board: Pick<BoardDataSnapshot, "data" | "lastFetchedAt">,
  sent: BoardSentAnswers,
): boolean =>
  heldAnswerKeys(
    board.data,
    sent,
    (entry, item) =>
      entry.seenWorking !== true &&
      item.status === "working" &&
      !(Date.parse(board.lastFetchedAt ?? "") >= Date.parse(entry.sentAt)),
  ).length > 0;

/** The keys of answers whose bot has handed their ask back since, not marked `handedBack` yet. */
export const boardAnswersHandedBack = (data: BoardData | null, sent: BoardSentAnswers) =>
  heldAnswerKeys(
    data,
    sent,
    (entry, item) => entry.handedBack !== true && handedBackSince(entry, item),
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
 * Keeps what the Board can stop saying about those answers: a reopened ask leaves its desk's
 * `done`, a snoozed one can lose its start again, a bot can tidy its answered questions away, and
 * it works on an ask only for a while. Every mark but `seenWorking` lets go of them for good.
 */
export function markBoardAnswers(
  keys: ReadonlyArray<string>,
  mark: "closed" | "rescheduled" | "questioned" | "seenWorking" | "handedBack",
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

/** Lets go of asks their bot handed back and shows them as unread, once per answer. */
export function releaseHandedBackAnswers(keys: ReadonlyArray<string>): void {
  const sent = readBoardSentAnswers();
  const fresh = keys.filter((key) => sent[key] !== undefined && sent[key].handedBack !== true);
  if (fresh.length === 0) return;
  markBoardAnswers(fresh, "handedBack");
  forgetInboxOpened(fresh);
}

/** Records an answer that went out from this Mac, outside a component. */
export function rememberBoardSentAnswer(key: string, entry: BoardSentAnswer): void {
  writeBoardSentAnswers((current) => recordBoardSentAnswer(current, key, entry));
}

/** Records a message the Inbox's composer sent on `item`, after those that still stand on it. */
export function rememberBoardMessage(
  key: string,
  item: AnsweredAsk & AskStatus,
  entry: BoardSentAnswer,
): void {
  writeBoardSentAnswers((current) => {
    const standing = findBoardSentAnswer(current, key, item);
    return recordBoardSentAnswer(
      current,
      key,
      standing === null
        ? entry
        : { ...entry, earlier: boardSentMessages(standing).map(sentMessage) },
    );
  });
}

const sentMessage = (message: BoardSentMessage): BoardSentMessage => ({
  answer: message.answer,
  sentAt: message.sentAt,
  environmentId: message.environmentId,
  threadId: message.threadId,
  messageId: message.messageId,
});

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
 * The thread's record of a message this Mac sent (at `sentAt`): its text after a queued edit, or
 * null when it no longer answers the ask, which leaves the ones sent beside it. Not a new answer,
 * so a live Sent bar stays.
 */
export function reviseBoardSentAnswer(key: string, sentAt: string, answer: string | null): void {
  writeLocalStorageValue(
    SENT_ANSWERS_KEY,
    (current: BoardSentAnswers) => {
      const entry = current[key];
      if (entry === undefined) return current;
      const messages = boardSentMessages(entry);
      if (!messages.some((message) => message.sentAt === sentAt && message.answer !== answer)) {
        return current;
      }
      const revised = messages.flatMap((message) =>
        message.sentAt !== sentAt
          ? [sentMessage(message)]
          : answer === null
            ? []
            : [{ ...sentMessage(message), answer }],
      );
      const newest = revised.at(-1);
      if (newest === undefined) {
        return Object.fromEntries(Object.entries(current).filter(([other]) => other !== key));
      }
      return {
        ...current,
        [key]: {
          ...entry,
          ...newest,
          earlier: revised.length > 1 ? revised.slice(0, -1) : undefined,
        },
      };
    },
    NO_SENT_ANSWERS,
    SentAnswersSchema,
  );
}

/** Drops a queued message removed on this Mac from whatever ask it was sent on. */
export function forgetBoardSentMessage(messageId: string): void {
  for (const [key, entry] of Object.entries(readBoardSentAnswers())) {
    for (const message of boardSentMessages(entry)) {
      if (message.messageId === messageId) reviseBoardSentAnswer(key, message.sentAt, null);
    }
  }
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
  if (data === null) return data;
  let changed = false;
  const desks = data.desks.map((desk) => {
    let deskChanged = false;
    const items = desk.items.map((item) => {
      const key = boardItemKey(desk.slug, item.id);
      if (item.turn !== undefined) {
        const pending = pendingAnswer(sent, key, item);
        // The turn decides, whatever a desk also wrote as the ask's status.
        const status = item.turn === "bot" ? "working" : null;
        if (pending === null && item.status === status) return item;
        deskChanged = true;
        return pending === null ? { ...item, status } : withPendingAnswer(item, pending);
      }
      if (item.status === "working") return item;
      if (findBoardSentAnswer(sent, key, item) === null) return item;
      deskChanged = true;
      return { ...item, status: "working" };
    });
    if (!deskChanged) return desk;
    changed = true;
    return { ...desk, items };
  });
  return changed ? { ...data, desks } : data;
}

const answeredBoardData = sharedResult(withAnswersFromHere);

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
  const seenWorking = boardAnswersSeenWorking(board, sent).join("\n");
  const handedBack = boardAnswersHandedBack(board.data, sent).join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records on this device that a desk closed, snoozed, parked, answered a question on, worked on or handed back an answered ask, which the Board can stop saying
  useEffect(() => {
    if (closed !== "") markBoardAnswers(closed.split("\n"), "closed");
    if (rescheduled !== "") markBoardAnswers(rescheduled.split("\n"), "rescheduled");
    if (questioned !== "") markBoardAnswers(questioned.split("\n"), "questioned");
    if (seenWorking !== "") markBoardAnswers(seenWorking.split("\n"), "seenWorking");
    if (handedBack !== "") releaseHandedBackAnswers(handedBack.split("\n"));
  }, [closed, handedBack, questioned, rescheduled, seenWorking]);
  const awaitsRead = boardAnswersAwaitRead(board, sent);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the Board's poller, which publishes only what changed, for its next read's time
  useEffect(() => {
    if (awaitsRead) awaitBoardRead();
  }, [awaitsRead]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fills in on this device what an older build's stored answers lack, from the Board as first read
  useEffect(() => countBoardAnswerQuestions(board.data, sent), [board.data, sent]);
  return { ...board, data: answeredBoardData(board.data, sent), sent };
}

/** useAnsweredBoardData as last read, for a check at send time outside React. */
export function readAnsweredBoardData(): BoardData | null {
  return withAnswersFromHere(readLatestBoardSnapshot().data, readBoardSentAnswers());
}

/** Makes sure an ask's Board was just read (freshenBoard) before an answer goes by what it says. */
export async function freshenAsk(itemKey: string): Promise<boolean> {
  const desk = findBoardItem(readAnsweredBoardData(), itemKey)?.desk;
  if (desk?.environmentId == null || desk.source === undefined) return true;
  return await freshenBoard(desk.environmentId, desk.source);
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
