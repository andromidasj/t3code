import type { BoardItem } from "./boardData";
import { boardAnswerFingerprint } from "./boardSentAnswers";

/** A Board answer that moves an ask in time rather than answering it. */
export type InboxMove =
  | { readonly kind: "snooze"; readonly until: string }
  | { readonly kind: "park" }
  /** Wake now sends this too: the bot brings the ask back either way. */
  | { readonly kind: "unpark" };

/** The bot desks' own clock, which their start times are written in. */
const BOARD_TIME_ZONE = "America/Chicago";

const boardTimeParts = new Intl.DateTimeFormat("en-US", {
  timeZone: BOARD_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** `Snooze until 2026-12-19 9:00 AM` (Central Time), `Park` or `Unpark`, after `Board <id>: `. */
export function inboxMoveAnswer(move: InboxMove): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- the bot desks' Board protocol, never shown
  if (move.kind === "park") return "Park";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- the bot desks' Board protocol, never shown
  if (move.kind === "unpark") return "Unpark";
  const parts = Object.fromEntries(
    boardTimeParts.formatToParts(new Date(move.until)).map((part) => [part.type, part.value]),
  );
  // oxlint-disable-next-line t3code/no-untranslated-copy -- the bot desks' Board protocol, never shown
  return `Snooze until ${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} ${parts.dayPeriod}`;
}

const atNine = (date: Date) => {
  date.setHours(9, 0, 0, 0);
  return date;
};

/** The Snooze menu's times, on this device's clock. */
export function inboxSnoozeTimes(now: Date) {
  const laterToday = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  laterToday.setSeconds(0, 0);
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  // The next Monday; a week ahead on a Monday.
  const monday = new Date(now);
  monday.setDate(now.getDate() + ((8 - now.getDay()) % 7 || 7));
  return {
    laterToday: laterToday.toISOString(),
    tomorrow: atNine(tomorrow).toISOString(),
    monday: atNine(monday).toISOString(),
  };
}

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When a snoozed ask wakes, for its row: "Today 5:00 PM", "Tomorrow 9:00 AM", "Mon 9:00 AM"
 * within the week, else "Dec 22 9:00 AM". `day` names today and tomorrow in the UI's language.
 */
export function inboxWakeLabel(
  wakeAt: string,
  now: Date,
  locale: string | undefined,
  day: { readonly today: string; readonly tomorrow: string },
): string {
  const wake = new Date(wakeAt);
  const time = wake.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  const days = Math.round((startOfDay(wake).getTime() - startOfDay(now).getTime()) / DAY_MS);
  if (days <= 0) return `${day.today} ${time}`;
  if (days === 1) return `${day.tomorrow} ${time}`;
  if (days < 7) return `${wake.toLocaleDateString(locale, { weekday: "short" })} ${time}`;
  const date = wake.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    ...(wake.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
  return `${date} ${time}`;
}

/** A move sent from this Mac that the Board doesn't show yet, by ask key. */
export type InboxMoveRecord = InboxMove & {
  /** The ask and where the Board had it when moved; any change there drops the record. */
  readonly fingerprint: string;
  readonly at: string;
};

export type InboxMoveRecords = Readonly<Record<string, InboxMoveRecord>>;

type MovedItem = Pick<
  BoardItem,
  "ask" | "summary" | "options" | "when" | "startsAt" | "banner" | "checked"
>;

/** The ask's text and its place on the Board: the Board reflecting a move changes it. */
export const inboxMoveFingerprint = (item: MovedItem) =>
  JSON.stringify([boardAnswerFingerprint(item), item.when, item.startsAt, item.banner]);

/**
 * The move still standing for this ask: the Board hasn't touched the ask since (its place, its
 * text, or the bot's check of it), and a snooze hasn't woken yet. A bot that checked the ask
 * after the move has read it, so a later return to the old place is the bot's own call.
 */
export function standingInboxMove(
  records: InboxMoveRecords,
  key: string,
  item: MovedItem,
  now: number,
): InboxMoveRecord | null {
  const record = records[key];
  if (record === undefined || record.fingerprint !== inboxMoveFingerprint(item)) return null;
  if (item.checked !== null && Date.parse(item.checked) > Date.parse(record.at)) return null;
  return record.kind === "snooze" && !(Date.parse(record.until) > now) ? null : record;
}

const KEPT_MOVES = 100;

/** Sets or clears one ask's record, keeping only the newest ones. */
export function recordInboxMove(
  records: InboxMoveRecords,
  key: string,
  record: InboxMoveRecord | null,
): InboxMoveRecords {
  const next = { ...records };
  if (record === null) delete next[key];
  else next[key] = record;
  return Object.fromEntries(
    Object.entries(next)
      .toSorted(([, a], [, b]) => b.at.localeCompare(a.at))
      .slice(0, KEPT_MOVES),
  );
}
