import * as Schema from "effect/Schema";
import { create } from "zustand";

import { requestCustomSnooze } from "~/components/customSnoozeDialogStore";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";

import { retireSentNotice } from "./inboxUiStore";
import {
  inboxSnoozeInstant,
  inboxSnoozeTimes,
  recordInboxMove,
  type InboxMoveRecord,
  type InboxMoveRecords,
} from "./inboxMoves.logic";
import { sharedResult, sharedValue } from "./sharedResult";

const MOVES_KEY = "t3code:fork:inbox-moves";
const MovesSchema = Schema.Record(
  Schema.String,
  Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("snooze"),
      until: Schema.String,
      fingerprint: Schema.String,
      at: Schema.String,
    }),
    Schema.Struct({
      kind: Schema.Literals(["park", "unpark"]),
      fingerprint: Schema.String,
      at: Schema.String,
    }),
  ]),
);
const NO_MOVES: InboxMoveRecords = {};

// A move while its answer goes out: shown at once, but stored only once it has gone, so a
// reload mid-send shows the Board's own placement.
const usePendingMoves = create<{ readonly moves: InboxMoveRecords }>(() => ({ moves: NO_MOVES }));

const sharedMoves = sharedValue<InboxMoveRecords>();
const movesShown = sharedResult(
  (stored: InboxMoveRecords, pending: InboxMoveRecords): InboxMoveRecords =>
    pending === NO_MOVES ? stored : { ...stored, ...pending },
);

/**
 * This Mac's snoozes, parks and unparks the Board doesn't show yet (see standingInboxMove):
 * `stored` once sent, `shown` with the ones still going out laid over them.
 */
export function useInboxMoveRecords(): {
  readonly stored: InboxMoveRecords;
  readonly shown: InboxMoveRecords;
} {
  const stored = sharedMoves(useLocalStorage(MOVES_KEY, NO_MOVES, MovesSchema)[0]);
  const pending = usePendingMoves((state) => state.moves);
  return { stored, shown: movesShown(stored, pending) };
}

/** When this Mac last moved an ask, counting a move still going out; null for never. */
export const readInboxMoveAt = (key: string): string | null =>
  (
    usePendingMoves.getState().moves[key] ??
    readLocalStorageValue(MOVES_KEY, NO_MOVES, MovesSchema)[key]
  )?.at ?? null;

/** Shows a move while its answer goes out; `sent` then stores it, or drops it on failure. */
export function holdInboxMove(key: string, record: InboxMoveRecord): (sent: boolean) => void {
  usePendingMoves.setState((state) => ({ moves: { ...state.moves, [key]: record } }));
  return (sent) => {
    if (sent) {
      retireSentNotice();
      writeInboxMoves((current) => recordInboxMove(current, key, record));
    }
    usePendingMoves.setState((state) => {
      const rest = { ...state.moves };
      delete rest[key];
      return { moves: Object.keys(rest).length === 0 ? NO_MOVES : rest };
    });
  };
}

/** Deletes records that no longer stand (see retiredInboxMoves). */
export function forgetInboxMoves(keys: ReadonlyArray<string>): void {
  writeInboxMoves((current) => {
    const next = { ...current };
    for (const key of keys) delete next[key];
    return next;
  });
}

function writeInboxMoves(update: (current: InboxMoveRecords) => InboxMoveRecords): void {
  writeLocalStorageValue(MOVES_KEY, update, NO_MOVES, MovesSchema);
}

export type InboxSnoozeChoice = "laterToday" | "tomorrow" | "monday" | "pick";

/** The time a Snooze or Change time choice names, or null when the date picker is dismissed. */
export async function resolveInboxSnooze(
  choice: InboxSnoozeChoice,
  description: string,
): Promise<string | null> {
  const times = inboxSnoozeTimes(new Date());
  if (choice !== "pick") return times[choice];
  const picked = await requestCustomSnooze({ initial: new Date(times.tomorrow), description });
  return picked === null ? null : inboxSnoozeInstant(Date.parse(picked.snoozedUntil), Date.now());
}
