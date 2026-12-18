import { boardItemKey } from "./board.logic";
import type { BoardData, BoardItem } from "./boardData";
import type { BoardSentAnswers } from "./boardSentAnswers";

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

const MINUTE_MS = 60 * 1000;

/**
 * The instant a snooze to `at` wakes, as the Board can write it: rounded up to a whole minute,
 * and never a minute that has already begun. Kept and sent alike, so both name the same time.
 */
export function inboxSnoozeInstant(at: number, now: number): string {
  const wake = Math.max(Math.ceil(at / MINUTE_MS), Math.floor(now / MINUTE_MS) + 1);
  return new Date(wake * MINUTE_MS).toISOString();
}

const atNine = (date: Date) => {
  date.setHours(9, 0, 0, 0);
  return date.getTime();
};

/** The Snooze menu's times: three hours ahead, and 9 AM on this device's clock. */
export function inboxSnoozeTimes(now: Date) {
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  // The next Monday; a week ahead on a Monday.
  const monday = new Date(now);
  monday.setDate(now.getDate() + ((8 - now.getDay()) % 7 || 7));
  const at = now.getTime();
  return {
    laterToday: inboxSnoozeInstant(at + 3 * 60 * MINUTE_MS, at),
    tomorrow: inboxSnoozeInstant(atNine(tomorrow), at),
    monday: inboxSnoozeInstant(atNine(monday), at),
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
  /** The ask as the Board had it when moved (see inboxMoveFingerprint). */
  readonly fingerprint: string;
  readonly at: string;
};

export type InboxMoveRecords = Readonly<Record<string, InboxMoveRecord>>;

type MovedItem = Pick<
  BoardItem,
  | "ask"
  | "summary"
  | "details"
  | "body"
  | "options"
  | "labels"
  | "domain"
  | "type"
  | "when"
  | "startsAt"
  | "banner"
  | "status"
  | "thread"
  | "checked"
>;

const instant = (iso: string | null) => (iso === null ? null : Date.parse(iso));

/**
 * The Board's revision of the ask: what it says, where it sits and where its answers go, and
 * the bot's last check to the exact instant (a desk writes it to the minute, so a recheck within
 * the minute of a move still counts).
 */
export const inboxMoveFingerprint = (item: MovedItem) =>
  JSON.stringify([
    item.ask,
    item.summary,
    item.details,
    item.body,
    item.options.map((option) => option.label),
    item.labels,
    item.domain,
    item.type,
    item.when,
    instant(item.startsAt),
    item.banner,
    item.status,
    item.thread,
    instant(item.checked),
  ]);

/**
 * The move still standing for this ask: the Board's revision of it is the one the move was made
 * on, no answer went out for it since, and a snooze hasn't woken yet. Any other record is
 * retired for good (see retiredInboxMoves).
 */
export function standingInboxMove(
  records: InboxMoveRecords,
  key: string,
  item: MovedItem,
  now: number,
  answeredAt: string | null = null,
): InboxMoveRecord | null {
  const record = records[key];
  if (record === undefined || record.fingerprint !== inboxMoveFingerprint(item)) return null;
  if (answeredAt !== null && Date.parse(answeredAt) >= Date.parse(record.at)) return null;
  return record.kind === "snooze" && !(Date.parse(record.until) > now) ? null : record;
}

/** The asks on this Board whose records no longer stand, to delete from this device. */
export function retiredInboxMoves(
  records: InboxMoveRecords,
  data: BoardData | null,
  sent: BoardSentAnswers,
  now: number,
): string[] {
  if (data === null || Object.keys(records).length === 0) return [];
  return data.desks.flatMap((desk) =>
    desk.items.flatMap((item) => {
      const key = boardItemKey(desk.slug, item.id);
      if (records[key] === undefined) return [];
      return standingInboxMove(records, key, item, now, sent[key]?.sentAt ?? null) === null
        ? [key]
        : [];
    }),
  );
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
