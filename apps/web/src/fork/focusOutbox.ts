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

const UNSENT_KEY = "t3code:fork:r1:unsent-answers";
const UnsentSchema = Schema.Record(Schema.String, Schema.String);
const NO_UNSENT: typeof UnsentSchema.Type = {};

const writeUnsent = (update: (current: typeof UnsentSchema.Type) => typeof UnsentSchema.Type) =>
  writeLocalStorageValue(UNSENT_KEY, update, NO_UNSENT, UnsentSchema);

const forgetUnsent = (key: string) =>
  writeUnsent((current) => {
    if (current[key] === undefined) return current;
    const rest = { ...current };
    delete rest[key];
    return rest;
  });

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
  if (hold) writeUnsent((current) => ({ ...current, [key]: answer }));
  useFocusOutbox.setState((state) => ({
    entries: [...state.entries, { key, answer, left: hold, stage: hold ? "held" : "queued" }],
  }));
  advanceOutbox();
  const mine = () => waiting.get(key) === record;
  return {
    ready: promise,
    start: () => {
      if (!mine()) return false;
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

/** Takes the answers that never went out before the app last closed, each once. */
export function takeUnsentAnswers(): ReadonlyArray<{
  readonly key: string;
  readonly answer: string;
}> {
  const unsent = Object.entries(readLocalStorageValue(UNSENT_KEY, NO_UNSENT, UnsentSchema));
  const left = unsent.filter(([key]) => !waiting.has(key));
  for (const [key] of left) forgetUnsent(key);
  return left.map(([key, answer]) => ({ key, answer }));
}

export function __resetFocusOutboxForTests(): void {
  for (const { timer, resolve } of waiting.values()) {
    clearTimeout(timer);
    resolve(false);
  }
  waiting.clear();
  useFocusOutbox.setState({ entries: [] });
}
