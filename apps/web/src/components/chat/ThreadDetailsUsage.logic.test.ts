import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  UsageLimitSourceSnapshot,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import { describe, expect, it } from "vite-plus/test";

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
