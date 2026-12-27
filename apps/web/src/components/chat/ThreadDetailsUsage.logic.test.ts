import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  UsageLimitSourceSnapshot,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import { describe, expect, it } from "vite-plus/test";

import { readModelLimit } from "./modelPickerLimits";
import {
  limitHasReset,
  mainLimitWindows,
  poolSources,
  resolveThreadDetailsLimits,
} from "./ThreadDetailsUsage.logic";

const now = Date.parse("2026-10-30T12:00:00.000Z");
const checkedAt = "2026-10-30T11:59:00.000Z";
const claude = ProviderDriverKind.make("claudeAgent");
const codex = ProviderDriverKind.make("codex");
const cursor = ProviderDriverKind.make("cursor");
const [own, api] = ["autoPercentUsed", "apiPercentUsed"];
const instanceId = ProviderInstanceId.make("claudeAgent");

function limitsAt(usedPercent: number): ServerProviderUsageLimits {
  return {
    checkedAt,
    windows: [
      {
        id: "five_hour",
        kind: "session",
        label: "Session",
        usedPercent,
        windowDurationMins: 300,
        resetsAt: "2026-10-30T13:17:00.000Z",
      },
    ],
  };
}

const unsupported: ServerProviderUsageLimits = {
  checkedAt,
  windows: [],
  unavailable: { reason: "unsupported" },
};

function claudeInstance(usageLimits: ServerProviderUsageLimits): ServerProvider {
  return {
    instanceId,
    driver: claude,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: {
      status: "authenticated",
      type: "customEndpoint",
      label: "Custom API endpoint",
      endpoint: "http://127.0.0.1:8317",
    },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits,
  };
}

interface HubAccountInput {
  readonly id: string;
  readonly driver?: ProviderDriverKind;
  readonly models?: readonly string[];
  readonly limits: ServerProviderUsageLimits;
}

function hub(
  label: string,
  accounts: readonly HubAccountInput[],
  origin = "http://127.0.0.1:8317",
): UsageLimitSourceSnapshot {
  return {
    id: UsageLimitSourceId.make(label),
    kind: "cliproxy",
    label,
    origin,
    checkedAt,
    accounts: accounts.map((account) => ({
      id: account.id,
      driver: account.driver ?? claude,
      ...(account.models ? { models: account.models } : {}),
      usageLimits: account.limits,
    })),
  };
}

function shown(
  own: ServerProviderUsageLimits,
  sources: readonly UsageLimitSourceSnapshot[],
  model: string | null,
) {
  const resolved = resolveThreadDetailsLimits(
    instanceId,
    model,
    [claudeInstance(own)],
    sources,
    now,
  );
  if (resolved?.kind !== "pool") return resolved;
  return {
    kind: resolved.kind,
    rows: resolved.windows.map((window) => ({
      label: window.label,
      left: window.remainingPercent,
      accounts: window.members.length,
      from: poolSources(window),
    })),
  };
}

describe("resolveThreadDetailsLimits", () => {
  it("pools only the accounts the hub routes the model to, even of another driver", () => {
    const sources = [
      hub("Hub", [
        { id: "a.json", models: ["claude-opus-5-5"], limits: limitsAt(10) },
        { id: "c.json", driver: codex, models: ["gpt-5.6-sol"], limits: limitsAt(30) },
      ]),
    ];
    expect(shown(unsupported, sources, "gpt-5.6-sol[1m]")).toEqual({
      kind: "pool",
      rows: [{ label: "Session", left: 70, accounts: 1, from: { hubs: ["Hub"], signedIn: false } }],
    });
  });
});

describe("mainLimitWindows", () => {
  const antigravity = ProviderDriverKind.make("antigravity");
  const cursor = ProviderDriverKind.make("cursor");
  const opencode = ProviderDriverKind.make("opencode");
  const window = (id: string, kind: "session" | "weekly" | "monthly") => ({
    id,
    kind,
    label: id,
    usedPercent: 0,
  });
  const families = [
    window("gemini-5h", "session"),
    window("gemini-weekly", "weekly"),
    window("3p-5h", "session"),
    window("3p-weekly", "weekly"),
  ];
  const claudeWindows = [
    window("five_hour", "session"),
    window("seven_day_sonnet", "weekly"),
    window("seven_day", "weekly"),
  ];
  const cursorWindows = ["totalPercentUsed", "autoPercentUsed", "apiPercentUsed"].map((id) =>
    window(id, "monthly"),
  );
  const openCodeWindows = [
    window("go_5h", "session"),
    window("go_weekly", "weekly"),
    { ...window("budget", "monthly"), providerIds: ["opencode"] },
  ];

  it.each([
    [antigravity, "gemini-3-pro", families, ["gemini-5h", "gemini-weekly"]],
    [antigravity, "claude-opus-5-6", families, ["3p-5h", "3p-weekly"]],
    [antigravity, "default", families, families.map(({ id }) => id)],
    [claude, "claude-sonnet-5-6", claudeWindows, ["five_hour", "seven_day"]],
    [cursor, "claude-opus-5-6", cursorWindows, ["totalPercentUsed", "apiPercentUsed"]],
    [cursor, "composer-2", cursorWindows, ["totalPercentUsed", "autoPercentUsed"]],
    [opencode, "opencode/big-pickle", openCodeWindows, ["budget"]],
    [opencode, "opencode-go/glm-5", openCodeWindows, ["go_5h", "go_weekly"]],
  ])("picks what %s spends on %s", (driver, model, windows, main) => {
    const provider = { ...claudeInstance(limitsAt(0)), driver };
    expect(mainLimitWindows(windows, provider, driver, model).map(({ id }) => id)).toEqual(main);
  });
});

describe("limitHasReset", () => {
  it("holds for a login's own reading and the same reading through a hub", () => {
    const afterReset = Date.parse("2026-10-30T13:18:00.000Z");
    const sources = [hub("Hub", [{ id: "a.json", limits: limitsAt(96) }])];
    const own = resolveThreadDetailsLimits(
      instanceId,
      null,
      [claudeInstance(limitsAt(96))],
      [],
      afterReset,
    );
    const pooled = resolveThreadDetailsLimits(
      instanceId,
      null,
      [claudeInstance(unsupported)],
      sources,
      afterReset,
    );
    if (own?.kind !== "instance" || pooled?.kind !== "pool") throw new Error("wrong kinds");
    for (const limit of [own.limits.windows[0]!, pooled.windows[0]!]) {
      expect(limitHasReset(limit, now)).toBe(false);
      expect(limitHasReset(limit, afterReset)).toBe(true);
    }
  });
});

describe("readModelLimit", () => {
  const reading = (used: Record<string, number>, minutesAgo = 1): ServerProviderUsageLimits => ({
    checkedAt: new Date(now - minutesAgo * 60_000).toISOString(),
    windows: Object.entries(used).map(([id, usedPercent]) => ({
      id,
      kind: id === "five_hour" || id === "primary" ? ("session" as const) : ("weekly" as const),
      label: id,
      usedPercent,
      resetsAt: "2026-10-31T12:00:00.000Z",
    })),
  });

  it.each([
    [claude, "sonnet", { five_hour: 20, seven_day: 30, monthly_spend: 100 }, "seven_day", "70"],
    [codex, "gpt-5", { primary: 20, secondary: 30, individual: 100 }, "secondary", "70"],
    [cursor, "auto", { totalPercentUsed: 72, autoPercentUsed: 40, apiPercentUsed: 10 }, own, "60"],
    [cursor, "auto", { totalPercentUsed: 72, autoPercentUsed: 100, apiPercentUsed: 10 }, api, "90"],
    [
      cursor,
      "sonnet",
      { totalPercentUsed: 72, autoPercentUsed: 99, apiPercentUsed: 10 },
      api,
      "90",
    ],
  ])("shows %s %s only what would stop it", (driver, model, used, label, percent) => {
    const provider = { ...claudeInstance(reading(used)), driver };
    expect(readModelLimit(instanceId, model, [provider], [], now, false)).toMatchObject({
      label,
      percent,
      uncounted: 0,
    });
  });

  it("marks a hub's number as partial while one of its accounts is unread", () => {
    const spent = { id: "a", limits: reading({ seven_day: 100 }) };
    const read = (limits: ServerProviderUsageLimits) =>
      readModelLimit(
        instanceId,
        "sonnet",
        [claudeInstance(unsupported)],
        [hub("Hub", [spent, { id: "b", limits }])],
        now,
        false,
      );
    const partial = { percent: "~0", tone: null, uncounted: 1 };
    expect(read(reading({ seven_day: 10 }, 95))).toMatchObject(partial);
    expect(read({ checkedAt, windows: [], unavailable: { reason: "probeFailed" } })).toMatchObject(
      partial,
    );
    expect(read({ checkedAt, windows: [] })).toMatchObject(partial);
    expect(read(reading({ seven_day: 10 }))).toMatchObject({ percent: "45", uncounted: 0 });
  });

  it.each([
    ["0", 100],
    ["30", 40],
  ])(
    "shows %s when one hub account is out of its session and one used %s of its Fable",
    (percent, fable) => {
      const session = reading({ five_hour: 100, seven_day_fable: 0 });
      const resetsAt = "2026-10-30T14:00:00.000Z";
      const [spent, ...others] = session.windows;
      const accounts = [
        { id: "a", limits: { ...session, windows: [{ ...spent!, resetsAt }, ...others] } },
        { id: "b", limits: reading({ five_hour: 0, seven_day_fable: fable }) },
      ];
      expect(
        readModelLimit(
          instanceId,
          "claude-fable-5",
          [claudeInstance(unsupported)],
          [hub("Hub", accounts)],
          now,
          false,
        ),
      ).toMatchObject({ percent, label: null, resetsAt: Date.parse(resetsAt) });
    },
  );

  it("dates a mixed number by the next reset that changes it", () => {
    const minutes = (count: number) => new Date(now + count * 60_000).toISOString();
    const login = (
      id: string,
      session: number,
      sessionIn: number,
      week: number,
      weekIn: number,
    ) => {
      const read = reading({ five_hour: session, seven_day: week });
      const resets = [minutes(sessionIn), minutes(weekIn)];
      const windows = read.windows.map((window, at) => ({ ...window, resetsAt: resets[at]! }));
      return { id, limits: { ...read, windows } };
    };
    // The third is closest to its session limit, but it is its week that the number counts.
    const accounts = [
      login("a", 100, 120, 20, 2000),
      login("b", 10, 170, 60, 2500),
      login("c", 70, 160, 50, 10),
    ];
    expect(
      readModelLimit(
        instanceId,
        "sonnet",
        [claudeInstance(unsupported)],
        [hub("Hub", accounts)],
        now,
        false,
      ),
    ).toMatchObject({ percent: "30", label: null, resetsAt: now + 10 * 60_000 });
  });

  it("does not take a hub's number for exact while another hub there cannot list its accounts", () => {
    const failed = { ...hub("Other", []), error: "The hub did not answer." };
    const read = (sources: readonly UsageLimitSourceSnapshot[]) =>
      readModelLimit(instanceId, "sonnet", [claudeInstance(unsupported)], sources, now, false);
    const spent = hub("Hub", [{ id: "a", limits: reading({ seven_day: 100 }) }]);
    expect(read([spent])).toMatchObject({ percent: "0", tone: "error" });
    expect(read([spent, failed])).toMatchObject({ percent: "~0", tone: null, uncounted: 0 });
  });

  it("covers accounts of one hub that have different limits, and Grok's own", () => {
    const read = (model: string, accounts: readonly HubAccountInput[]) =>
      readModelLimit(
        instanceId,
        model,
        [claudeInstance(unsupported)],
        [hub("Hub", accounts)],
        now,
        false,
      );
    const gpt = { driver: codex, models: ["gpt-5"] };
    expect(
      read("gpt-5", [
        { id: "a", ...gpt, limits: reading({ primary: 20, secondary: 100 }) },
        { id: "b", ...gpt, limits: reading({ monthly: 10 }) },
      ]),
    ).toMatchObject({ percent: "45", label: null });
    expect(
      read("grok-4", [
        { id: "x", driver: cursor, models: ["grok-4"], limits: reading({ subscription: 40 }) },
      ]),
    ).toMatchObject({ percent: "60", label: "subscription" });
  });
});
