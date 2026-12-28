import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts/providerUsageLimits";
import { isProviderAvailable, type ServerProvider } from "@t3tools/contracts/server";
import {
  collectLimitPools,
  displayLimitWindows,
  exhaustedUsageWindow,
  instanceHubs,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
  type LimitPresentations,
  windowLimitsModel,
} from "@t3tools/shared/usageLimits";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import * as Arr from "effect/Array";

import { PROVIDER_PRESENTATION } from "./usageProviders";

const HOUR = 3_600_000;
/** Servers read limits every few minutes, so an hour without a reading means something stopped. */
const STALE_AFTER = HOUR;

/**
 * What a reading still says: how much is left, how much was left when it was last read, or, once
 * its limit has reset, nothing.
 */
export type ReadingState = "current" | "stale" | "reset";

const parseTime = (value: string | undefined) => Date.parse(value ?? "");

/** When a reading was taken, once that is too long ago for it to pass for what is left now. */
export function staleReadAt(checkedAt: string, now: number): number | null {
  const at = parseTime(checkedAt);
  return now - at > STALE_AFTER ? at : null;
}

/** The reported limit a pool member stands for: its own, or the spent weekly one that blocks it. */
function deciding({ account, window }: Pick<LimitPoolMember, "account" | "window">) {
  if (account.limits.windows.includes(window)) return window;
  return (
    account.limits.windows.find(
      (limit) =>
        limit.kind === "weekly" && limit.usedPercent >= 100 && windowLimitsModel(limit, null),
    ) ?? window
  );
}

export function readingState(
  member: Pick<LimitPoolMember, "account" | "window">,
  now: number,
): ReadingState {
  if (parseTime(deciding(member).resetsAt) <= now) return "reset";
  return staleReadAt(member.account.limits.checkedAt, now) === null ? "current" : "stale";
}

/**
 * A pool as its current readings tell it. An account past its reset or not read lately would skew
 * the total, so it is left out while any other one is current. With only old readings those stand,
 * and `staleSince` dates them.
 */
export function readPool(window: LimitPoolWindow, now: number) {
  const inState = (state: ReadingState) =>
    window.members.filter((member) => readingState(member, now) === state);
  const current = inState("current");
  const read = current.length > 0 ? current : inState("stale");
  const uncounted = window.members.length - read.length;
  return {
    read,
    uncounted,
    window:
      uncounted === 0 || read.length === 0
        ? window
        : (collectLimitPools(
            read.map(({ account }) => account),
            now,
          )[0]?.windows.find(({ kind, id }) => kind === window.kind && id === window.id) ?? window),
    staleSince:
      current.length > 0 || read.length === 0
        ? null
        : Math.min(...read.map(({ account }) => parseTime(account.limits.checkedAt))),
  };
}

type LimitPresentation = LimitPresentations extends ReadonlyMap<EnvironmentId, infer P> ? P : never;

export interface LimitRead {
  readonly checkedAt: string;
  readonly windows: ReadonlyArray<{ readonly resetsAt?: string | undefined }>;
}

/** When a reading turns stale, and when each of its limits resets. */
export const readingChanges = ({ checkedAt, windows }: LimitRead) => [
  // One past the hour, as a reading is stale only after it.
  parseTime(checkedAt) + STALE_AFTER + 1,
  ...windows.map(({ resetsAt }) => parseTime(resetsAt)),
];

/** Every quota an HTTP source reports, dated by the source's own check. */
export const httpReads = (sources: UsageLimitSourceSnapshots): readonly LimitRead[] =>
  sources.flatMap(({ checkedAt, quotaAccounts }) =>
    (quotaAccounts ?? []).map(({ windows }) => ({ checkedAt, windows })),
  );

/**
 * Fork: a hub lists every account it holds, whichever computer asks. Only the ones an agent on the
 * computer is sent through that hub for are its own to spend.
 */
const spendableSources = (
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
): UsageLimitSourceSnapshots => {
  const usable = providers.filter(
    (provider) => provider.enabled && provider.installed && isProviderAvailable(provider),
  );
  return sources.flatMap((source) => {
    // HTTP quota sources route no agents, so nothing tells whose they are.
    if (source.kind !== "cliproxy") return [source];
    const drivers = new Set(
      usable
        // An agent whose routing could not be read may use any hub.
        .filter(
          (provider) =>
            provider.auth.endpointUnknown === true || instanceHubs(provider, [source]).length > 0,
        )
        .map(({ driver }) => driver),
    );
    if (drivers.size === 0) return [];
    const accounts = source.accounts.filter(({ driver }) => drivers.has(driver));
    return accounts.length === 0 && source.accounts.length > 0 ? [] : [{ ...source, accounts }];
  });
};

/** The computers and providers the page's filters leave. */
export function visibleLimits<Presentation extends LimitPresentation>(
  presentations: ReadonlyMap<EnvironmentId, Presentation>,
  environmentIds: ReadonlySet<EnvironmentId> | null,
  hiddenProviders: ReadonlySet<UsageProviderKind>,
): ReadonlyMap<EnvironmentId, Presentation> {
  const hidden = new Set(
    [...hiddenProviders].map((provider) => PROVIDER_PRESENTATION[provider].driverKind),
  );
  const isVisible = ({ driver }: { readonly driver: LimitPool["driver"] }) => !hidden.has(driver);
  return new Map(
    [...presentations].flatMap(([id, presentation]) => {
      if (environmentIds !== null && !environmentIds.has(id)) return [];
      const config = presentation.serverConfig;
      if (config === null || (hidden.size === 0 && environmentIds === null)) {
        return [[id, presentation] as const];
      }
      const sources =
        environmentIds === null || !config.usageLimitSources
          ? config.usageLimitSources
          : spendableSources(config.providers, config.usageLimitSources);
      const serverConfig = {
        ...config,
        providers: config.providers.filter(isVisible),
        usageLimitSources: sources?.flatMap((source) => {
          const accounts = source.accounts.filter(isVisible);
          // A hub left without accounts by the filter has nothing to report missing.
          return accounts.length === 0 && source.accounts.length > 0
            ? []
            : [{ ...source, accounts }];
        }),
      };
      return [[id, { ...presentation, serverConfig }] as const];
    }),
  );
}

/** The next moment a reading changes meaning, so the page can wait for just that. */
export function nextReadingChange(reads: readonly LimitRead[], now: number): number | null {
  const times = reads.flatMap(readingChanges).filter((at) => at > now);
  return times.length === 0 ? null : Math.min(...times);
}

/** A budget for some models only, which says nothing about the rest of its provider. */
const isBudget = (window: Pick<ServerProviderUsageWindow, "modelIds" | "providerIds">) =>
  window.modelIds !== undefined || window.providerIds !== undefined;

/** Whether running out of this limit leaves the provider's other models usable. */
export const isScopedLimit = (window: LimitPoolWindow) =>
  !windowLimitsModel(window, null) || window.members.some((member) => isBudget(member.window));

function familyOf(driver: LimitPool["driver"], window: LimitPoolWindow) {
  const { id } = window;
  if (window.members.some((member) => isBudget(member.window))) return id;
  if (driver === "antigravity") return id.replace(/-[^-]+$/, "");
  return driver === "cursor" ? id : "";
}

/**
 * Splits a provider into allowances that do not cover for each other: Antigravity meters Gemini
 * apart from Claude and GPT, Cursor its own models apart from the rest, and OpenCode each budget.
 */
export function limitFamilies(pool: LimitPool): readonly LimitPool[] {
  const families = Object.values(
    Arr.groupBy(displayLimitWindows(pool), (window) => familyOf(pool.driver, window)),
  );
  if (families.length < 2) return [pool];
  return families.map((windows) => ({
    ...pool,
    windows,
    accounts: pool.accounts.filter((account) =>
      windows.some(({ members }) => members.some((member) => member.account.key === account.key)),
    ),
  }));
}

/** The provider's limit of the wanted length, or the closest it has. */
export function mainWindow(pool: LimitPool, wanted: "weekly" | "session") {
  const windows = displayLimitWindows(pool);
  const order =
    wanted === "session"
      ? (["session", "weekly", "monthly", "other"] as const)
      : (["weekly", "monthly", "other", "session"] as const);
  for (const kind of order) {
    const ofKind = windows.filter((window) => window.kind === kind);
    // A limit on some models only does not speak for the provider.
    const found = ofKind.find((window) => !isScopedLimit(window)) ?? ofKind[0];
    if (found) return found;
  }
  return undefined;
}

/** The pool without the accounts whose last reading is too old to say what is left now. */
export const readLately = (pool: LimitPool, now: number): LimitPool => ({
  ...pool,
  accounts: pool.accounts.filter(({ limits }) => staleReadAt(limits.checkedAt, now) === null),
});

/** Stands in for a reset nobody knows, which sorts it behind every known one. */
const UNKNOWN_RESET = "9999-12-31T00:00:00.000Z";

/**
 * When a provider with nothing usable comes back, or null while any account can still work or was
 * not read lately enough to say.
 */
export function blockedUntil({ driver, accounts }: LimitPool, now: number): number | null {
  if (accounts.length === 0) return null;
  const returns = accounts.map(({ limits }) => {
    if (staleReadAt(limits.checkedAt, now) !== null || limits.windows.some(isBudget)) return now;
    const windows = limits.windows.map((window) =>
      Number.isFinite(parseTime(window.resetsAt)) ? window : { ...window, resetsAt: UNKNOWN_RESET },
    );
    const usageLimits = { ...limits, windows };
    const spent = exhaustedUsageWindow({ driver, models: [], usageLimits }, now, null);
    if (!spent) return now;
    return spent.resetsAt === UNKNOWN_RESET ? Number.POSITIVE_INFINITY : parseTime(spent.resetsAt);
  });
  const first = Math.min(...returns);
  return first > now ? first : null;
}
