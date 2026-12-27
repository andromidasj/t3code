import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { LimitAccount } from "@t3tools/shared/usageLimits";
import { expect, it } from "vite-plus/test";

import { recordLimits } from "./limitHistory";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.parse("2026-12-01T00:00:00.000Z");
const iso = (at: number) => new Date(at).toISOString();

/** An account at `now` whose limits fill evenly and come back at their reset. */
function accountAt(now: number, name: string, key = name): LimitAccount {
  const window = (id: string, kind: "session" | "weekly", length: number) => {
    const elapsed = (now - START) % length;
    return {
      id,
      kind,
      label: id,
      usedPercent: (elapsed / length) * 100,
      windowDurationMins: length / MINUTE,
      resetsAt: iso(now - elapsed + length),
    };
  };
  return {
    key,
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: null,
    email: `${name}@example.com`,
    plan: undefined,
    accentColor: undefined,
    environments: [],
    sourceLabel: null,
    redeem: null,
    limits: {
      checkedAt: iso(now),
      windows: [
        window("five_hour", "session", 5 * HOUR),
        window("seven_day", "weekly", 7 * DAY),
        window("seven_day_opus", "weekly", 7 * DAY),
      ],
    },
  };
}

it("stays small however long it runs and however many accounts come and go", () => {
  let history = {};
  for (let now = START; now < START + 30 * DAY; now += 10 * MINUTE) {
    // Every day one of the eight accounts is replaced by a new one.
    const day = Math.floor((now - START) / DAY);
    const accounts = Array.from({ length: 8 }, (_, index) =>
      accountAt(now, `person${day + index}`),
    );
    history = recordLimits(history, accounts, now) ?? history;
  }
  expect(Object.keys(history).length).toBeLessThanOrEqual(64);
  // Browsers give a page about 5 MB for everything it keeps.
  expect(JSON.stringify(history).length).toBeLessThan(400_000);
});

it("keeps one history for an account whichever computer reports it first", () => {
  const first = recordLimits({}, [accountAt(START, "ada", "environment-a:claude")], START) ?? {};
  const now = START + HOUR;
  const second = recordLimits(first, [accountAt(now, "ada", "environment-b:claude")], now) ?? {};
  expect(Object.keys(second)).toEqual(Object.keys(first));
  expect(Object.values(second).map((readings) => readings.length)).toEqual([2, 2, 2]);
});

it.each([
  ["an e-mail", (workspaceId: string) => ({ workspaceId })],
  [
    "no e-mail",
    (workspaceId: string, { limits }: LimitAccount) => ({
      email: undefined,
      limits: { ...limits, credentialFingerprint: `workspace:${workspaceId}` },
    }),
  ],
])("starts another history when a login with %s switches workspace", (_, change) => {
  const inWorkspace = (now: number, workspaceId: string) => {
    const account = accountAt(now, "ada");
    return { ...account, ...change(workspaceId, account) };
  };
  const first = recordLimits({}, [inWorkspace(START, "personal")], START) ?? {};
  const now = START + HOUR;
  const second = recordLimits(first, [inWorkspace(now, "team")], now) ?? {};
  expect(Object.values(second).map((readings) => readings.length)).toEqual([1, 1, 1, 1, 1, 1]);
});
