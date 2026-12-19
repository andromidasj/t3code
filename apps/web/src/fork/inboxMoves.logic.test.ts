import { describe, expect, it } from "vite-plus/test";

import {
  inboxMoveAnswer,
  inboxMoveFingerprint,
  inboxSnoozeInstant,
  inboxSnoozeTimes,
  retiredInboxMoves,
  standingInboxMove,
  type InboxMoveRecord,
} from "./inboxMoves.logic";
import { parseBoardPayload } from "./boardData";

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
    // Friday, Dec 18 2026, 4:10:30 PM on this device's clock; the Board writes whole minutes.
    const times = inboxSnoozeTimes(new Date(2026, 11, 18, 16, 10, 30));
    expect(times.laterToday).toBe(local("2026-12-18T19:11:00"));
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

describe("inboxSnoozeInstant", () => {
  it("adds three hours in epoch time across a fall clock change, on a device outside Central", () => {
    const zone = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      // 11:30 PM EDT Oct 31; New York repeats 1 AM three hours on, Chicago not yet.
      const now = new Date("2026-11-01T03:30:00.000Z");
      const { laterToday } = inboxSnoozeTimes(now);
      expect(Date.parse(laterToday) - now.getTime()).toBe(3 * 60 * 60 * 1000);
      expect(inboxMoveAnswer({ kind: "snooze", until: laterToday })).toBe(
        "Snooze until 2026-11-01 1:30 AM",
      );
    } finally {
      process.env.TZ = zone;
    }
  });

  it("names one future whole minute for a picked time with seconds, kept and sent alike", () => {
    const now = Date.parse("2026-12-18T15:10:05.000Z");
    const fifteen = inboxSnoozeInstant(now + 15 * 60 * 1000, now);
    expect(fifteen).toBe("2026-12-18T15:26:00.000Z");
    expect(inboxMoveAnswer({ kind: "snooze", until: fifteen })).toBe(
      "Snooze until 2026-12-18 9:26 AM",
    );
    // Half a minute out never names the minute already under way.
    expect(inboxSnoozeInstant(now + 30 * 1000, now)).toBe("2026-12-18T15:11:00.000Z");
    expect(inboxSnoozeInstant(now - 60 * 1000, now)).toBe("2026-12-18T15:11:00.000Z");
  });
});

describe("standingInboxMove", () => {
  const NOW = Date.parse("2026-12-18T22:00:00.000Z");
  const item: Parameters<typeof standingInboxMove>[2] = {
    ask: "Renew the domain?",
    summary: "",
    details: "The card expires Friday.",
    body: "",
    options: [],
    labels: [],
    domain: null,
    type: "do",
    when: "now",
    startsAt: null,
    unblocks: [],
    reach: 0,
    banner: null,
    status: null,
    thread: null,
    folds: [],
    checked: "2026-12-18T10:00:00.000Z",
  };
  // `item`'s fingerprint as builds before folds counted wrote it.
  const LEGACY_FINGERPRINT = JSON.stringify([
    JSON.stringify([
      "Renew the domain?",
      "",
      "The card expires Friday.",
      "",
      "do",
      [],
      null,
      [],
      "now",
      null,
      [],
      0,
      null,
      null,
      null,
    ]),
    Date.parse("2026-12-18T10:00:00.000Z"),
  ]);
  const record = (move: Partial<InboxMoveRecord> = {}): InboxMoveRecord =>
    ({
      kind: "park",
      fingerprint: inboxMoveFingerprint(item),
      at: "2026-12-18T21:00:00.000Z",
      ...move,
    }) as InboxMoveRecord;
  const stands = (
    entry: InboxMoveRecord,
    board: Partial<typeof item> = {},
    answeredAt: string | null = null,
  ) =>
    standingInboxMove(
      { "desk/renew": entry },
      "desk/renew",
      { ...item, ...board },
      NOW,
      answeredAt,
    ) !== null;

  it("stands until the Board moves the ask, rewrites it, or checks it again", () => {
    expect(stands(record())).toBe(true);
    expect(stands(record(), { when: "later" })).toBe(false);
    expect(stands(record(), { ask: "Renew both domains?" })).toBe(false);
    expect(stands(record(), { checked: "2026-12-18T21:30:00.000Z" })).toBe(false);
    // Same instant written another way still stands.
    expect(stands(record(), { checked: "2026-12-18T04:00:00-06:00" })).toBe(true);
  });

  it("drops a move once the bot rewrites the ask or rechecks it within the move's minute", () => {
    // Moved at 21:00:20; the desk writes its 21:00:50 recheck as 21:00.
    const moved = record({ at: "2026-12-18T21:00:20.000Z" });
    expect(stands(moved, { details: "A new draft." })).toBe(false);
    expect(stands(moved, { labels: ["urgent"] })).toBe(false);
    expect(stands(moved, { checked: "2026-12-18T21:00:00.000Z" })).toBe(false);
    expect(stands(moved, { status: "working" })).toBe(false);
  });

  it("drops a Park once the bot changes its recommendation or what the ask unblocks", () => {
    const decision = {
      ...item,
      options: [
        { label: "Approve", recommended: true },
        { label: "Wait", recommended: false },
      ],
    };
    const parked = { "desk/renew": { ...record(), fingerprint: inboxMoveFingerprint(decision) } };
    const standsOn = (board: Partial<typeof item>) =>
      standingInboxMove(parked, "desk/renew", { ...decision, ...board }, NOW) !== null;
    expect(standsOn({})).toBe(true);
    expect(
      standsOn({
        options: [
          { label: "Approve", recommended: false },
          { label: "Wait", recommended: true },
        ],
      }),
    ).toBe(false);
    expect(standsOn({ unblocks: ["launch"], reach: 1 })).toBe(false);
    expect(standsOn({ reach: 1 })).toBe(false);
  });

  it("drops a Park once a folded section the card shows is rewritten", () => {
    const folded = { ...item, folds: [{ title: "History", text: "Raised twice last month." }] };
    const parked = { "desk/renew": { ...record(), fingerprint: inboxMoveFingerprint(folded) } };
    const standsOn = (board: Partial<typeof item>) =>
      standingInboxMove(parked, "desk/renew", { ...folded, ...board }, NOW) !== null;
    expect(standsOn({})).toBe(true);
    expect(standsOn({ folds: [{ title: "History", text: "New pricing terms" }] })).toBe(false);
    expect(standsOn({ folds: [{ title: "Background", text: "Raised twice last month." }] })).toBe(
      false,
    );
    // A Park stored before folds counted still stands on the unchanged ask, folds and all.
    const legacy = record({ fingerprint: LEGACY_FINGERPRINT });
    expect(stands(legacy)).toBe(true);
    expect(stands(legacy, { folds: folded.folds })).toBe(true);
    expect(stands(legacy, { folds: folded.folds, ask: "Renew both domains?" })).toBe(false);
  });

  it("drops a move once an answer for the ask goes out after it", () => {
    expect(stands(record(), {}, "2026-12-18T20:59:00.000Z")).toBe(true);
    expect(stands(record(), {}, "2026-12-18T21:00:30.000Z")).toBe(false);
  });

  it("drops a snooze once it wakes, or once the Board holds the ask until then", () => {
    const snooze = record({ kind: "snooze", until: "2026-12-19T15:00:00.000Z" });
    expect(stands(snooze)).toBe(true);
    expect(stands(snooze, { startsAt: "2026-12-19T15:00:00.000Z" })).toBe(false);
    expect(stands(record({ kind: "snooze", until: "2026-12-18T21:59:00.000Z" }))).toBe(false);
  });
});

describe("retiredInboxMoves", () => {
  it("lists the Board's asks whose stored move no longer stands", () => {
    const data = parseBoardPayload({
      built: "2026-12-18T09:00:00-06:00",
      desks: [
        {
          name: "Desk",
          slug: "desk",
          items: [
            { id: "kept", type: "do", ask: "Kept", when: "now" },
            { id: "changed", type: "do", ask: "Changed", when: "now" },
            { id: "answered", type: "do", ask: "Answered", when: "now" },
          ],
        },
      ],
    });
    const row = (id: string) => data!.desks[0]!.items.find((entry) => entry.id === id)!;
    const park = (id: string): InboxMoveRecord => ({
      kind: "park",
      fingerprint: inboxMoveFingerprint(row(id)),
      at: "2026-12-18T15:00:00.000Z",
    });
    const records = {
      "desk/kept": park("kept"),
      "desk/changed": { ...park("changed"), fingerprint: "old" },
      "desk/answered": park("answered"),
      "desk/gone": park("kept"),
    };
    const sent = {
      "desk/answered": {
        answer: "Yes",
        fingerprint: "",
        sentAt: "2026-12-18T15:05:00.000Z",
        environmentId: "env",
        threadId: "thread",
      },
    };
    expect(retiredInboxMoves(records, data, sent, Date.parse("2026-12-18T16:00:00.000Z"))).toEqual([
      "desk/changed",
      "desk/answered",
    ]);
  });
});
