import { describe, expect, it } from "vite-plus/test";

import {
  inboxMoveAnswer,
  inboxMoveFingerprint,
  inboxSnoozeTimes,
  standingInboxMove,
  type InboxMoveRecord,
} from "./inboxMoves.logic";

describe("inboxMoveAnswer", () => {
  it("writes a snooze's time on Central Time, whatever this device's zone", () => {
    expect(inboxMoveAnswer({ kind: "snooze", until: "2026-12-21T15:00:00.000Z" })).toBe(
      "Snooze until 2026-12-21 9:00 AM",
    );
    // Still the evening before in Chicago, and a daylight-saving summer afternoon.
    expect(inboxMoveAnswer({ kind: "snooze", until: "2026-12-19T05:30:00.000Z" })).toBe(
      "Snooze until 2026-12-18 11:30 PM",
    );
    expect(inboxMoveAnswer({ kind: "snooze", until: "2026-07-01T17:05:00.000Z" })).toBe(
      "Snooze until 2026-07-01 12:05 PM",
    );
    expect(inboxMoveAnswer({ kind: "park" })).toBe("Park");
    expect(inboxMoveAnswer({ kind: "unpark" })).toBe("Unpark");
  });
});

describe("inboxSnoozeTimes", () => {
  const local = (iso: string) => new Date(iso).toISOString();

  it("offers three hours from now, tomorrow at 9 and the next Monday at 9", () => {
    // Friday, Dec 18 2026, 4:10 PM on this device's clock.
    const times = inboxSnoozeTimes(new Date(2026, 11, 18, 16, 10, 30));
    expect(times.laterToday).toBe(local("2026-12-18T19:10:00"));
    expect(times.tomorrow).toBe(local("2026-12-19T09:00:00"));
    expect(times.monday).toBe(local("2026-12-21T09:00:00"));
  });

  it("reads Monday on a Sunday as the next day, and on a Monday as a week ahead", () => {
    expect(inboxSnoozeTimes(new Date(2026, 11, 20, 8, 0)).monday).toBe(
      local("2026-12-21T09:00:00"),
    );
    expect(inboxSnoozeTimes(new Date(2026, 11, 21, 8, 0)).monday).toBe(
      local("2026-12-28T09:00:00"),
    );
  });
});

describe("standingInboxMove", () => {
  const NOW = Date.parse("2026-12-18T22:00:00.000Z");
  const item: Parameters<typeof standingInboxMove>[2] = {
    ask: "Renew the domain?",
    summary: "",
    options: [],
    when: "now",
    startsAt: null,
    banner: null,
    checked: "2026-12-18T10:00:00.000Z",
  };
  const record = (move: Partial<InboxMoveRecord> = {}): InboxMoveRecord =>
    ({
      kind: "park",
      fingerprint: inboxMoveFingerprint(item),
      at: "2026-12-18T21:00:00.000Z",
      ...move,
    }) as InboxMoveRecord;
  const stands = (entry: InboxMoveRecord, board: Partial<typeof item> = {}) =>
    standingInboxMove({ "desk/renew": entry }, "desk/renew", { ...item, ...board }, NOW) !== null;

  it("stands until the Board moves the ask, rewrites it, or checks it again", () => {
    expect(stands(record())).toBe(true);
    expect(stands(record(), { when: "later" })).toBe(false);
    expect(stands(record(), { ask: "Renew both domains?" })).toBe(false);
    expect(stands(record(), { checked: "2026-12-18T21:30:00.000Z" })).toBe(false);
  });

  it("drops a snooze once it wakes, or once the Board holds the ask until then", () => {
    const snooze = record({ kind: "snooze", until: "2026-12-19T15:00:00.000Z" });
    expect(stands(snooze)).toBe(true);
    expect(stands(snooze, { startsAt: "2026-12-19T15:00:00.000Z" })).toBe(false);
    expect(stands(record({ kind: "snooze", until: "2026-12-18T21:59:00.000Z" }))).toBe(false);
  });
});
