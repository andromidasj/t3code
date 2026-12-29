import * as Schema from "effect/Schema";
import { create } from "zustand";

import { readLocalStorageValue, writeLocalStorageValue } from "~/hooks/useLocalStorage";

import { useFocusStore } from "./focusView";

/** How long an answer can be taken back before it goes out. */
export const HOLD_MS = 4_000;

/** Each window keeps its own held answer, so one never clears or sends another's. */
const HELD_PREFIX = "t3code:fork:r1:held-answer:";
const OWN_KEY = `${HELD_PREFIX}${Math.random().toString(36).slice(2)}`;
const HeldRecord = Schema.NullOr(
  Schema.Struct({ key: Schema.String, answer: Schema.String, until: Schema.Number }),
);

interface FocusHoldState {
  /** The one answer that can still be taken back. */
  readonly held: { readonly key: string; readonly answer: string } | null;
  /** Asks whose answer is on its way, so none is offered again meanwhile. */
  readonly going: ReadonlyArray<string>;
}

export const useFocusHold = create<FocusHoldState>(() => ({ held: null, going: [] }));

/** The held answer's send, true once it went out, and the timer that starts it. */
let waiting: {
  readonly send: () => Promise<boolean>;
  /** Its record reached the disk, so one missing later was taken by another window. */
  readonly recorded: boolean;
  readonly timer: ReturnType<typeof setTimeout>;
} | null = null;

const writeRecord = (record: typeof HeldRecord.Type) =>
  writeLocalStorageValue(OWN_KEY, record, null, HeldRecord);
const readRecord = (key: string) => readLocalStorageValue(key, null, HeldRecord);

/** One window at a time sends for an ask; the next then finds it answered. */
export const sendAlone = <Result>(key: string, send: () => Promise<Result>): Promise<Result> =>
  // Plain http has no locks.
  navigator.locks === undefined
    ? send()
    : navigator.locks.request(`t3code:fork:r1:answer:${key}`, send);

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

/** A machine that takes longer than this over an answer holds up no other decision. */
const ORDER_MS = 2_000;
/** Over once every answer let go so far went out, or had its time to. */
let released: Promise<unknown> = Promise.resolve();

/** Sends the held answer now. One that doesn't go out puts its ask back. */
export function releaseHeldAnswer(): void {
  const { held } = useFocusHold.getState();
  if (held === null || waiting === null) return;
  const { send, timer, recorded } = waiting;
  clearTimeout(timer);
  waiting = null;
  if (recorded && readRecord(OWN_KEY) === null) {
    // This window slept through the moment, and another one took the answer back as a draft.
    reopenFocusRow(held.key);
    useFocusHold.setState({ held: null });
    return;
  }
  // Gone from the disk before it goes out: a reload must never offer what may have been sent.
  writeRecord(null);
  useFocusHold.setState((state) => ({ held: null, going: [...state.going, held.key] }));
  const out = sendAlone(held.key, send)
    .catch(() => false)
    .then((sent) => {
      if (!sent) reopenFocusRow(held.key);
      useFocusHold.setState((state) => ({
        going: state.going.filter((key) => key !== held.key),
      }));
    });
  const late = new Promise((resolve) => setTimeout(resolve, ORDER_MS));
  released = Promise.all([released, Promise.race([out, late])]);
}

/** Lets the held answer go and waits for it, so what is decided after it also arrives after it. */
export function heldAnswerOut(): Promise<unknown> {
  releaseHeldAnswer();
  return released;
}

/** Answers go out in the order given: the held one before `key`'s, unless that one was itself held. */
export function releaseHeldBefore(key: string): void {
  if (!useFocusHold.getState().going.includes(key)) releaseHeldAnswer();
}

/** Holds an answer for a moment before `send`; the one before it goes out now. */
export function holdAnswer(key: string, answer: string, send: () => Promise<boolean>): void {
  releaseHeldAnswer();
  writeRecord({ key, answer, until: Date.now() + HOLD_MS });
  waiting = {
    send,
    recorded: readRecord(OWN_KEY) !== null,
    timer: setTimeout(releaseHeldAnswer, HOLD_MS),
  };
  useFocusHold.setState({ held: { key, answer } });
}

/** Takes the held answer back; its ask's key, to open it again. */
export function undoHeldAnswer(): string | null {
  const { held } = useFocusHold.getState();
  if (held === null || waiting === null) return null;
  clearTimeout(waiting.timer);
  waiting = null;
  writeRecord(null);
  reopenFocusRow(held.key);
  useFocusHold.setState({ held: null });
  return held.key;
}

type HeldRecord = NonNullable<typeof HeldRecord.Type>;

/** The answers other windows hold, or left unsent when they closed. */
function otherRecords(): ReadonlyArray<{ readonly at: string; readonly record: HeldRecord }> {
  let keys: ReadonlyArray<string>;
  try {
    keys = Object.keys(window.localStorage);
  } catch {
    return [];
  }
  return keys.flatMap((at) => {
    const record = at.startsWith(HELD_PREFIX) && at !== OWN_KEY ? readRecord(at) : null;
    return record === null ? [] : [{ at, record }];
  });
}

/** An open window's answer goes out, and off the disk, by this long after its moment. */
const LEFT_MS = 1_000;

/** When to look for answers closed windows left unsent; null with none. */
export function leftAnswerDelay(): number | null {
  const others = otherRecords();
  if (others.length === 0) return null;
  const last = Math.max(...others.map(({ record }) => record.until));
  return Math.max(0, last + LEFT_MS - Date.now());
}

/** Takes the answers closed windows left unsent, each once. */
export function takeLeftAnswers(): ReadonlyArray<{
  readonly key: string;
  readonly answer: string;
}> {
  const left = otherRecords().filter(({ record }) => record.until + LEFT_MS <= Date.now());
  for (const { at } of left) writeLocalStorageValue(at, null, null, HeldRecord);
  return left.map(({ record }) => ({ key: record.key, answer: record.answer }));
}
