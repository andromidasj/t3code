import * as Schema from "effect/Schema";

import { requestCustomSnooze } from "~/components/customSnoozeDialogStore";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";

import {
  inboxSnoozeTimes,
  recordInboxMove,
  type InboxMoveRecord,
  type InboxMoveRecords,
} from "./inboxMoves.logic";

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

/** This Mac's snoozes, parks and unparks the Board doesn't show yet (see standingInboxMove). */
export function useInboxMoveRecords(): InboxMoveRecords {
  return useLocalStorage(MOVES_KEY, NO_MOVES, MovesSchema)[0];
}

/** One ask's record, read once before a move replaces it. */
export function readInboxMove(key: string): InboxMoveRecord | null {
  return readLocalStorageValue(MOVES_KEY, NO_MOVES, MovesSchema)[key] ?? null;
}

export function writeInboxMove(key: string, record: InboxMoveRecord | null): void {
  writeLocalStorageValue(
    MOVES_KEY,
    (current) => recordInboxMove(current, key, record),
    NO_MOVES,
    MovesSchema,
  );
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
  return picked?.snoozedUntil ?? null;
}
