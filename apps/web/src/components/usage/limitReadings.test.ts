import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { type LimitAccount, collectLimitPools } from "@t3tools/shared/usageLimits";
import { expect, it } from "vite-plus/test";

import { blockedUntil, limitFamilies, mainWindow, readPool } from "./limitReadings";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");
const iso = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

function account(
  key: string,
  driver: string,
  windows: ReadonlyArray<readonly [id: string, usedPercent: number, resetsInMinutes: number]>,
  readMinutesAgo = 2,
): LimitAccount {
  return {
    key,
    driver: ProviderDriverKind.make(driver),
    displayName: null,
    email: `${key}@example.com`,
    plan: undefined,
    accentColor: undefined,
    environments: [],
    sourceLabel: null,
    redeem: null,
    limits: {
      checkedAt: iso(-readMinutesAgo),
      windows: windows.map(([id, usedPercent, resetsIn]) => ({
        id,
        kind: /hour|5h/.test(id) ? ("session" as const) : ("weekly" as const),
        label: id,
        usedPercent,
        resetsAt: iso(resetsIn),
      })),
    },
  };
}

const poolOf = (...accounts: LimitAccount[]) => collectLimitPools(accounts, NOW)[0]!;

it("counts only current readings in what a pool has left, and dates old ones", () => {
  const pool = poolOf(
    account("fresh", "claudeAgent", [["five_hour", 20, 60]]),
    account("reset", "claudeAgent", [["five_hour", 90, -10]], 40),
    account("old", "claudeAgent", [["five_hour", 50, 60]], 180),
  );
  const { window, uncounted, staleSince } = readPool(mainWindow(pool, "session")!, NOW);
  expect({ left: window.remainingPercent, uncounted, staleSince }).toEqual({
    left: 80,
    uncounted: 2,
    staleSince: null,
  });

  const old = poolOf(account("old", "claudeAgent", [["five_hour", 50, 60]], 180));
  expect(readPool(mainWindow(old, "session")!, NOW).staleSince).toBe(NOW - 180 * 60_000);
});

it("calls a provider used up only on readings from the last hour", () => {
  const spent = (readMinutesAgo: number) =>
    poolOf(account("ada", "claudeAgent", [["seven_day", 100, 120]], readMinutesAgo));
  expect(blockedUntil(spent(2), NOW)).toBe(NOW + 120 * 60_000);
  expect(blockedUntil(spent(120), NOW)).toBeNull();
});

it("does not call Antigravity used up while one of its two allowances is left", () => {
  const pool = poolOf(
    account("ada", "antigravity", [
      ["gemini-5h", 10, 60],
      ["gemini-weekly", 20, 600],
      ["3p-5h", 100, 60],
      ["3p-weekly", 100, 600],
    ]),
  );
  expect(limitFamilies(pool).map((family) => family.windows.map(({ id }) => id))).toEqual([
    ["gemini-5h", "gemini-weekly"],
    ["3p-5h", "3p-weekly"],
  ]);
  expect(blockedUntil(pool, NOW)).toBeNull();
});
