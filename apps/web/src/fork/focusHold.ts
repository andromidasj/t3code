import * as Schema from "effect/Schema";
import { create } from "zustand";

import { readLocalStorageValue, writeLocalStorageValue } from "~/hooks/useLocalStorage";

import { useFocusStore } from "./focusView";

/** How long an answer can be taken back before it goes out. */
export const HOLD_MS = 4_000;

const HELD_KEY = "t3code:fork:r1:held-answer";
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
  readonly timer: ReturnType<typeof setTimeout>;
} | null = null;

const writeRecord = (record: typeof HeldRecord.Type) =>
  writeLocalStorageValue(HELD_KEY, record, null, HeldRecord);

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

/** Sends the held answer now. One that doesn't go out puts its ask back. */
export function releaseHeldAnswer(): void {
  const { held } = useFocusHold.getState();
  if (held === null || waiting === null) return;
  const { send, timer } = waiting;
  clearTimeout(timer);
  waiting = null;
  // Gone from the disk before it goes out: a reload must never offer what may have been sent.
  writeRecord(null);
  useFocusHold.setState((state) => ({ held: null, going: [...state.going, held.key] }));
  void send()
    .catch(() => false)
    .then((sent) => {
      if (!sent) reopenFocusRow(held.key);
      useFocusHold.setState((state) => ({
        going: state.going.filter((key) => key !== held.key),
      }));
    });
}

/** Holds an answer for a moment before `send`; the one before it goes out now. */
export function holdAnswer(key: string, answer: string, send: () => Promise<boolean>): void {
  releaseHeldAnswer();
  waiting = { send, timer: setTimeout(releaseHeldAnswer, HOLD_MS) };
  writeRecord({ key, answer, until: Date.now() + HOLD_MS });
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

const readRecord = () => readLocalStorageValue(HELD_KEY, null, HeldRecord);

/** When to look for an answer a closed window left unsent; null with none. Another window's own
 * answer goes out, and off the disk, by then. */
export function leftAnswerDelay(): number | null {
  const record = useFocusHold.getState().held === null ? readRecord() : null;
  return record === null ? null : Math.max(0, record.until + 1_000 - Date.now());
}

/** Takes the answer a closed window left unsent, once. */
export function takeLeftAnswer(): { readonly key: string; readonly answer: string } | null {
  const record = leftAnswerDelay() === 0 ? readRecord() : null;
  if (record !== null) writeRecord(null);
  return record;
}
