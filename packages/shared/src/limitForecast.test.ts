import { expect, it } from "vite-plus/test";

import {
  forecastLimits,
  limitValueAt,
  type ForecastAccount,
  usageMatters,
} from "./limitForecast.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = 100 * DAY;
const account = (
  key: string,
  remaining: number,
  resetsIn: number | null,
  samples: ForecastAccount["samples"] = [],
): ForecastAccount => ({
  key,
  now: { at: now, remaining, resetsAt: resetsIn === null ? null : now + resetsIn },
  periodMs: 7 * DAY,
  samples,
});
const forecast = (
  accounts: readonly ForecastAccount[],
  usage = [{ from: now - 9 * DAY, to: now, amount: 9 }],
) =>
  forecastLimits({
    accounts,
    usage,
    now,
    since: now - 4 * DAY,
    until: now + 7 * DAY,
    burnHours: 6,
    factor: 1,
  });

it("spends the account that resets first, then refills it, and says when all are empty", () => {
  // 40% over two days is 20% a day; the other account adds 10% over five.
  const pool = forecast([account("late", 90, 2 * DAY), account("soon", 60, 5 * DAY)]);
  expect(pool.capacity).toBe(200);
  expect(pool.current).toBe(150);
  expect(pool.burnPerHour! * 24).toBeCloseTo(22);
  expect(pool.burnIsEstimate).toBe(true);
  // "late" resets first, so it alone is spent until then and gets all of that back.
  expect(pool.nextReset?.at).toBe(now + 2 * DAY);
  expect(pool.nextReset?.restores).toBeCloseTo(54);
  expect(limitValueAt(pool.projected, now + 2 * DAY, "before")).toBeCloseTo(106);
  expect(limitValueAt(pool.projected, now + 2 * DAY, "after")).toBeCloseTo(160);
  expect(pool.emptyAt).toBeNull();

  const alone = forecast([account("only", 22, 5 * DAY)]);
  expect(alone.burnPerHour! * 24).toBeCloseTo(39);
  expect((alone.emptyAt! - now) / DAY).toBeCloseTo(22 / 39);
  expect(limitValueAt(alone.projected, now + 4 * DAY)).toBe(0);
});

it("follows readings where there are any and estimates only what came before them", () => {
  const readings = [
    { at: now - 2 * DAY, remaining: 80, resetsAt: now - DAY },
    { at: now - DAY / 2, remaining: 95, resetsAt: now + 6 * DAY },
  ];
  const pool = forecast([account("a", 90, 6 * DAY, readings)]);
  expect(pool.measuredFrom).toBe(now - 2 * DAY);
  expect(pool.burnIsEstimate).toBe(false);
  // Each point of the rate looks back six hours.
  expect(pool.rateMeasuredFrom).toBe(now - 2 * DAY + 6 * HOUR);
  expect(limitValueAt(pool.history, now - DAY, "before")).toBe(80);
  expect(limitValueAt(pool.history, now - DAY, "after")).toBe(100);
  // Its window began six days earlier, so a third of that spend lay ahead of the view's start.
  expect(limitValueAt(pool.history, now - 4 * DAY)).toBeCloseTo(100 - (20 * 4) / 6);
});

it("does not take a limit blocked by another one for spending", () => {
  const readings = [{ at: now - DAY, remaining: 81, resetsAt: now + 6 * DAY }];
  const blocked = {
    ...account("a", 80, 6 * DAY, readings),
    usable: { remaining: 0, resetsAt: now + DAY },
  };
  const pool = forecast([blocked]);
  expect(pool.current).toBe(0);
  expect(pool.emptyAt).toBe(now);
  expect(pool.burnPerHour).toBeCloseTo(1 / 24);
  expect(limitValueAt(pool.projected, now + DAY)).toBe(100);
});

it("claims nothing about earlier windows when the current one says too little", () => {
  const starts = (remaining: number, resetsIn: number) =>
    (now - forecast([account("a", remaining, resetsIn)]).history[0]!.at) / DAY;
  // Hours into a window, and at a pace that would have emptied the one before.
  expect(starts(70, 6.7 * DAY)).toBeCloseTo(0.3);
  expect(starts(30, 5 * DAY)).toBeCloseTo(2);
  // Two days at 10% a day hold for the week before as well.
  expect(starts(80, 5 * DAY)).toBeCloseTo(4);
});

it("does not call a pool idle when it was only just read", () => {
  const pool = forecast([account("new", 60, 7 * DAY - 5 * 60_000)], []);
  expect(pool).toMatchObject({ burnPerHour: null, emptyAt: null, current: 60, historyRate: [] });
});

it("keeps a pool with no spending flat", () => {
  const pool = forecast([account("fresh", 100, null)], []);
  expect(pool).toMatchObject({ burnPerHour: 0, emptyAt: null, nextReset: null });
  expect(pool.projected.every(({ value }) => value === 100)).toBe(true);
});

it.each([
  // Read long ago and again just now, beside an account first read half a day ago.
  [
    6,
    3 * DAY,
    [
      [22, 3 * DAY, 84, 1],
      [44, 3 * DAY, 12],
    ],
  ],
  // An hour's choice longer than the chart looks back.
  [24, 12 * HOUR, [[5, 2 * HOUR, 13, 2]]],
] as const)(
  "estimates the same with or without a chart, burning for %ih",
  (burnHours, look, given) => {
    const accounts = given.map(([remaining, resetsIn, ...hoursAgo], index) =>
      account(
        String(index),
        remaining,
        resetsIn,
        hoursAgo.map((hours) => ({
          at: now - hours * HOUR,
          remaining: Math.min(100, remaining + hours * 3),
          resetsAt: now + resetsIn,
        })),
      ),
    );
    const input = { accounts, now, since: now - look, burnHours };
    const [plain, charted] = [false, true].map(
      (hasHistory) =>
        forecastLimits({
          ...input,
          usage: usageMatters(input, hasHistory)
            ? [21, 16, 15, 5].map((hours) => ({
                from: now - hours * HOUR,
                to: now - (hours - 1) * HOUR,
                amount: 9,
              }))
            : [],
          until: now + 7 * DAY,
          factor: 1,
        }).emptyAt,
    );
    expect(plain).not.toBeNull();
    expect(plain).toBe(charted);
  },
);

it("asks for usage only where it can fill something in", () => {
  const matters = (one: ForecastAccount, hasHistory = false) =>
    usageMatters({ accounts: [one], now, since: now - 4 * DAY, burnHours: 6 }, hasHistory);
  expect(matters(account("new", 60, DAY))).toBe(true);
  expect(matters(account("undated", 60, null))).toBe(false);
  expect(matters({ ...account("no period", 60, DAY), periodMs: null })).toBe(false);
  const read = account("read", 60, DAY, [{ at: now - DAY, remaining: 70, resetsAt: now + DAY }]);
  expect([matters(read), matters(read, true)]).toEqual([false, true]);
});
