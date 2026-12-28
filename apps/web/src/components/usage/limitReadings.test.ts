import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { UsageLimitSourceSnapshot } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import {
  type LimitAccount,
  collectLimitAccounts,
  collectLimitPools,
} from "@t3tools/shared/usageLimits";
import { expect, it } from "vite-plus/test";

import { accountLabel } from "./accountLabel";
import { blockedUntil, limitFamilies, mainWindow, readPool, visibleLimits } from "./limitReadings";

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
  // Its session comes back first, but nobody knows when its week does.
  const pool = poolOf(
    account("bob", "claudeAgent", [
      ["five_hour", 100, 60],
      ["seven_day", 100, 0],
    ]),
  );
  const [session, weekly] = pool.accounts[0]!.limits.windows;
  const limits = {
    ...pool.accounts[0]!.limits,
    windows: [session!, { ...weekly!, resetsAt: undefined }],
  };
  const unknown = { ...pool, accounts: [{ ...pool.accounts[0]!, limits }] };
  expect(blockedUntil(unknown, NOW)).toBe(Number.POSITIVE_INFINITY);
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

it("names an account by as much as tells it from the ones beside it", () => {
  const base = account("ada", "claudeAgent", []);
  const label = (...accounts: LimitAccount[]) => accounts.map((one) => accountLabel(one, accounts));
  expect(label(base, account("bob", "claudeAgent", []))).toEqual([
    "ada@example.com",
    "bob@example.com",
  ]);
  // A login still named after its provider goes by its e-mail.
  expect(
    label({ ...base, displayName: "Claude" }, { ...base, key: "b", displayName: "Work" }),
  ).toEqual(["ada@example.com", "Work"]);
  // One name twice, and one e-mail in two workspaces.
  expect(
    label(
      { ...base, displayName: "Work" },
      { ...base, key: "b", displayName: "Work", email: "bob@example.com" },
    ),
  ).toEqual(["Work · ada@example.com", "Work · bob@example.com"]);
  expect(label({ ...base, plan: "Max" }, { ...base, key: "b", plan: "Team" })).toEqual([
    "ada@example.com · Max",
    "ada@example.com · Team",
  ]);

  const work = { ...base, workspaceId: "org-111111" };
  expect(label(work, { ...work, key: "b", workspaceId: "org-222222" })).toEqual([
    "ada@example.com · #111111",
    "ada@example.com · #222222",
  ]);
  // Hidden, two addresses that look alike still get told apart by what follows.
  const hidden = [work, { ...work, key: "b", email: "ann@example.com", plan: "Team" }].map(
    (one, _, all) => accountLabel(one, all, () => "Account AE"),
  );
  expect(hidden).toEqual(["Account AE · #111111", "Account AE · Team"]);
});

it("shows a chosen computer only the accounts its agents can spend", () => {
  const laptop = EnvironmentId.make("laptop");
  const server = EnvironmentId.make("server");
  const agent = (
    driver: string,
    auth: Partial<ServerProvider["auth"]>,
    own?: string,
  ): ServerProvider => ({
    instanceId: ProviderInstanceId.make(driver),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", ...(own ? { email: `${own}@example.com` } : {}), ...auth },
    checkedAt: iso(-2),
    models: [],
    slashCommands: [],
    skills: [],
    ...(own ? { usageLimits: account(own, driver, [["weekly", 20, 600]]).limits } : {}),
  });
  const hub = (
    origin: string,
    ...accounts: ReadonlyArray<readonly [name: string, driver: string]>
  ): UsageLimitSourceSnapshot => ({
    id: UsageLimitSourceId.make(new URL(origin).hostname),
    kind: "cliproxy",
    label: origin,
    origin,
    endpoint: origin,
    checkedAt: iso(-2),
    accounts: accounts.map(([name, driver]) => ({
      id: `${name}.json`,
      driver: ProviderDriverKind.make(driver),
      email: `${name}@example.com`,
      usageLimits: account(name, driver, [["weekly", 20, 600]]).limits,
    })),
  });
  const work = hub("https://work.example", ["office", "claudeAgent"], ["spare", "claudeAgent"]);
  const shared = hub("https://shared.example", ["home", "claudeAgent"], ["personal", "codex"]);
  const computer = (label: string, providers: ServerProvider[]) => ({
    entry: { target: { label } },
    serverConfig: { providers, usageLimitSources: [work, shared] },
  });
  const shown = (claude: Partial<ServerProvider["auth"]>, chosen: EnvironmentId | null) =>
    collectLimitAccounts(
      visibleLimits(
        new Map([
          [laptop, computer("Laptop", [agent("claudeAgent", claude), agent("codex", {}, "job")])],
          [server, computer("Server", [])],
        ]),
        chosen && new Set([chosen]),
        new Set(),
      ),
    )
      .map(({ email }) => email?.split("@")[0])
      .sort();

  const routed = { endpoint: "https://work.example" };
  expect(shown(routed, laptop)).toEqual(["job", "office", "spare"]);
  expect(shown(routed, server)).toEqual([]);
  expect(shown(routed, null)).toEqual(["home", "job", "office", "personal", "spare"]);
  // Routing that could not be read hides none of that agent's accounts.
  expect(shown({ endpointUnknown: true }, laptop)).toEqual(["home", "job", "office", "spare"]);
});
