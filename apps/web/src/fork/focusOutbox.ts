import * as Schema from "effect/Schema";
import { create } from "zustand";

import { readLocalStorageValue, writeLocalStorageValue } from "~/hooks/useLocalStorage";

import { useFocusStore } from "./focusView";

/** How long an answer can be taken back before it goes out. */
export const HOLD_MS = 4_000;
/** How long one may take to go out before the next goes ahead of it. */
const PLAIN_LIMIT_MS = 30_000;
/** With files to upload, or a new thread to set up. */
const SLOW_LIMIT_MS = 120_000;

/** Each window keeps its own, so none takes or clears what another can still send. */
const UNSENT_PREFIX = "t3code:fork:r1:unsent:";
const OWN_KEY = `${UNSENT_PREFIX}${Math.random().toString(36).slice(2)}`;
const UnsentSchema = Schema.NullOr(
  Schema.Struct({
    /** Its window holds the lock of the same name for as long as it is open. */
    locked: Schema.Boolean,
    /** Without a lock: by then every one of these has gone out or failed, were its window open. */
    until: Schema.Number,
    answers: Schema.Record(Schema.String, Schema.String),
  }),
);
const readUnsent = (at: string) => readLocalStorageValue(at, null, UnsentSchema);

/** Each with the time by which another window may have brought it back. */
const unsent = new Map<string, { readonly answer: string; readonly until: number }>();
let unsentUntil = 0;
let lock: "none" | "asked" | "held" = "none";

/** Past its time without a lock: another window has it, and this one must not send it. */
const givenUp = (key: string): boolean =>
  lock !== "held" && Date.now() >= (unsent.get(key)?.until ?? Infinity);

const writeUnsent = () => {
  const answers = [...unsent].flatMap(([key, { answer }]) =>
    givenUp(key) ? [] : [[key, answer] as const],
  );
  writeLocalStorageValue(
    OWN_KEY,
    answers.length === 0
      ? null
      : { locked: lock === "held", until: unsentUntil, answers: Object.fromEntries(answers) },
    null,
    UnsentSchema,
  );
};

const forgetUnsent = (key: string) => {
  if (unsent.delete(key)) writeUnsent();
};

function holdWindowLock() {
  // Plain http has no locks.
  if (lock !== "none" || navigator.locks === undefined) return;
  lock = "asked";
  navigator.locks
    .request(OWN_KEY, () => {
      lock = "held";
      writeUnsent();
      return new Promise<never>(() => {});
    })
    .catch(() => (lock = "none"));
}

export interface OutboxEntry {
  /** The ask's or the request's key; it has one at a time. */
  readonly key: string;
  readonly answer: string;
  /** Its card is left behind at the press, so its row is done until it fails. */
  readonly left: boolean;
  /** `held` can still be taken back; only the last one is. */
  readonly stage: "held" | "queued" | "sending";
}

interface OutboxState {
  /** What was decided here and hasn't gone out yet, in the order given. */
  readonly entries: ReadonlyArray<OutboxEntry>;
}

export const useFocusOutbox = create<OutboxState>(() => ({ entries: [] }));

/** One decision's place in line. */
export interface OutboxTurn {
  /** Resolves once everything before it is over; false when it was taken back or ran out of time. */
  readonly ready: Promise<boolean>;
  /** Called as it goes out, after the last check; false when its time ran out, so it must not. */
  readonly start: () => boolean;
  /** It went out or failed: the next one's turn. */
  readonly end: (sent: boolean) => void;
}

interface Waiting {
  readonly limit: number;
  readonly onLate: (started: boolean) => void;
  readonly resolve: (ready: boolean) => void;
  started: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

const waiting = new Map<OutboxEntry["key"], Waiting>();

export const inFocusOutbox = (key: string): boolean => waiting.has(key);

export const heldEntry = (state: OutboxState): OutboxEntry | null =>
  state.entries.find((entry) => entry.stage === "held") ?? null;

export const useOutboxEntry = (key: string): OutboxEntry | null =>
  useFocusOutbox((state) => state.entries.find((entry) => entry.key === key) ?? null);

const setStage = (key: string, stage: OutboxEntry["stage"]) =>
  useFocusOutbox.setState((state) => ({
    entries: state.entries.map((entry) => (entry.key === key ? { ...entry, stage } : entry)),
  }));

/** Offers a finished ask again, in the place it had. */
function reopenFocusRow(key: string) {
  useFocusStore.setState((state) => ({
    queues: Object.fromEntries(
      Object.entries(state.queues).map(([space, queue]) => [
        space,
        queue.done.includes(key)
          ? { ...queue, done: queue.done.filter((done) => done !== key) }
          : queue,
      ]),
    ),
  }));
}

function remove(key: string, sent: boolean) {
  const record = waiting.get(key);
  const entry = useFocusOutbox.getState().entries.find((candidate) => candidate.key === key);
  if (record === undefined || entry === undefined) return;
  clearTimeout(record.timer);
  waiting.delete(key);
  forgetUnsent(key);
  if (entry.left && !sent) reopenFocusRow(key);
  useFocusOutbox.setState((state) => ({
    entries: state.entries.filter((candidate) => candidate.key !== key),
  }));
  record.resolve(false);
}

/** Gives the first in line its turn, once nothing is going out. */
function advanceOutbox() {
  const next = useFocusOutbox.getState().entries[0];
  if (next === undefined || next.stage !== "queued") return;
  const record = waiting.get(next.key)!;
  setStage(next.key, "sending");
  record.timer = setTimeout(() => {
    remove(next.key, false);
    record.onLate(record.started);
    advanceOutbox();
  }, record.limit);
  record.resolve(true);
}

/** Lets the held answer go: its moment is over, or the user went on to something else. */
export function releaseHeldAnswer(): void {
  const held = heldEntry(useFocusOutbox.getState());
  if (held === null) return;
  clearTimeout(waiting.get(held.key)!.timer);
  setStage(held.key, "queued");
  advanceOutbox();
}

/**
 * Puts a decision in line at the press, before anything is awaited, and lets the held one before
 * it go. Null while its ask has one here already.
 */
export function enterOutbox(input: {
  readonly key: string;
  readonly answer: string;
  /** Waits its moment first, with its card left behind. */
  readonly hold?: boolean;
  readonly slow?: boolean;
  /** Its time ran out; `started` when it may have gone out all the same. */
  readonly onLate: (started: boolean) => void;
}): OutboxTurn | null {
  const { key, answer, hold = false } = input;
  if (waiting.has(key)) return null;
  releaseHeldAnswer();
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const record: Waiting = {
    limit: input.slow === true ? SLOW_LIMIT_MS : PLAIN_LIMIT_MS,
    onLate: input.onLate,
    resolve,
    started: false,
    timer: hold ? setTimeout(releaseHeldAnswer, HOLD_MS) : undefined,
  };
  waiting.set(key, record);
  // A typed reply is its own draft; a picked option has no other copy if the app closes.
  if (hold) {
    holdWindowLock();
    const longest = [...waiting.values()].reduce((ms, { limit }) => ms + limit, HOLD_MS);
    unsentUntil = Math.max(unsentUntil, Date.now() + longest);
    unsent.set(key, { answer, until: unsentUntil });
    writeUnsent();
  }
  useFocusOutbox.setState((state) => ({
    entries: [...state.entries, { key, answer, left: hold, stage: hold ? "held" : "queued" }],
  }));
  advanceOutbox();
  const mine = () => waiting.get(key) === record;
  return {
    ready: promise,
    start: () => {
      if (!mine()) return false;
      if (givenUp(key)) {
        remove(key, false);
        record.onLate(false);
        advanceOutbox();
        return false;
      }
      record.started = true;
      forgetUnsent(key);
      return true;
    },
    end: (sent) => {
      if (!mine()) return;
      remove(key, sent);
      advanceOutbox();
    },
  };
}

/** Takes the held answer back; its ask's key, to open it again. */
export function undoHeldAnswer(): string | null {
  const held = heldEntry(useFocusOutbox.getState());
  if (held === null) return null;
  remove(held.key, false);
  return held.key;
}

export interface UnsentAnswer {
  readonly key: string;
  readonly answer: string;
}

function takeUnsent(at: string, bringBack: (unsent: UnsentAnswer) => void) {
  const record = readUnsent(at);
  if (record === null) return;
  const answers = Object.entries(record.answers);
  const left = answers.filter(([key]) => waiting.has(key));
  writeLocalStorageValue(
    at,
    left.length === 0 ? null : { ...record, answers: Object.fromEntries(left) },
    null,
    UnsentSchema,
  );
  for (const [key, answer] of answers) if (!waiting.has(key)) bringBack({ key, answer });
}

function recoverUnsent(
  at: string,
  bringBack: (unsent: UnsentAnswer) => void,
  signal: AbortSignal,
): void {
  const record = signal.aborted ? null : readUnsent(at);
  if (record === null) return;
  if (record.locked && navigator.locks !== undefined) {
    // Granted once its window is gone; refused when `signal` ends the wait.
    navigator.locks.request(at, { signal }, () => takeUnsent(at, bringBack)).catch(() => {});
    return;
  }
  const left = record.until - Date.now();
  if (left > 0) setTimeout(() => recoverUnsent(at, bringBack, signal), left);
  else takeUnsent(at, bringBack);
}

/**
 * Hands over the answers that never went out before their window closed, each once. Those of a
 * window still open are waited for until `signal`, as it may yet send them.
 */
export function recoverUnsentAnswers(
  bringBack: (unsent: UnsentAnswer) => void,
  signal: AbortSignal,
): void {
  let keys: ReadonlyArray<string>;
  try {
    keys = Object.keys(window.localStorage);
  } catch {
    return;
  }
  for (const at of keys) {
    if (at.startsWith(UNSENT_PREFIX) && at !== OWN_KEY) recoverUnsent(at, bringBack, signal);
  }
}

export function __resetFocusOutboxForTests(): void {
  for (const { timer, resolve } of waiting.values()) {
    clearTimeout(timer);
    resolve(false);
  }
  waiting.clear();
  unsent.clear();
  writeUnsent();
  useFocusOutbox.setState({ entries: [] });
}
