import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  collectLimitAccounts,
  collectLimitPools,
  collectProviderUsageLimits,
  displayLimitWindows,
  exhaustedUsageWindow,
  hubRoutes,
  instanceHubs,
  sortUsageWindows,
  type LimitPoolWindow,
  hasUnreadHub,
  unreadLimitAccounts,
} from "@t3tools/shared/usageLimits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";

import { readingState } from "../usage/limitReadings";

export type ThreadDetailsLimits =
  | { readonly kind: "instance"; readonly limits: ServerProviderUsageLimits }
  | {
      readonly kind: "pool";
      readonly windows: readonly LimitPoolWindow[];
      /** Accounts the hub routes to that it could not read, so no window counts them. */
      readonly unread: number;
      /** Whether one of its hubs did not even list its accounts, so there may be more. */
      readonly hubUnread: boolean;
    };

// collectLimitAccounts keys its input by environment; the card reads one, so any id serves.
const CARD_ENVIRONMENT = EnvironmentId.make("thread-details");

export function resolveThreadDetailsLimits(
  providerInstanceId: ProviderInstanceId | null,
  model: string | null,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
): ThreadDetailsLimits | null {
  const provider = providers.find((entry) => entry.instanceId === providerInstanceId);
  if (!provider) return null;
  const report = collectProviderUsageLimits(provider.instanceId, providers, sources, now, model);
  // Only this instance's data: the report keeps one instance per login, and any other entry may be
  // a different login or workspace, so fall back to the instance's own snapshot.
  const fallbackOwn = provider.usageLimits;
  const fallbackWindows = fallbackOwn
    ? sortUsageWindows(provider.driver, fallbackOwn.windows)
    : undefined;
  const own =
    report?.accounts.find((entry) => entry.instanceId === provider.instanceId)?.limits ??
    (fallbackOwn && fallbackWindows !== fallbackOwn.windows
      ? { ...fallbackOwn, windows: fallbackWindows! }
      : fallbackOwn);
  if (!own) return null;
  const hubs = instanceHubs(provider, sources);
  if (limitsNotice(own) === null || hubs.length === 0) return { kind: "instance", limits: own };
  // An instance sent to a hub reads no limits of its own; its hub pools the accounts it spends.
  return hubPool(provider.driver, model, providers, hubs, now) ?? { kind: "instance", limits: own };
}

type LimitWindow = ServerProviderUsageWindow | LimitPoolWindow;

const memberWindows = (window: LimitWindow): readonly ServerProviderUsageWindow[] =>
  "members" in window ? window.members.map((member) => member.window) : [window];

/** Fork: whether every account's reading is from before its reset, so none says what is left now. */
export function limitHasReset(window: LimitWindow, now: number): boolean {
  return "members" in window
    ? window.members.every((member) => readingState(member, now) === "reset")
    : Date.parse(window.resetsAt ?? "") <= now;
}

/** Whether a thread on `model` spends this limit: running out of it would stop the model. */
function modelSpends(
  window: LimitWindow,
  provider: ServerProvider,
  driver: ServerProvider["driver"],
  model: string,
): boolean {
  if (driver === "cursor") {
    // exhaustedUsageWindow stops Cursor's own models only once both allowances are spent.
    const own = /^(auto|default|grok|composer)/.test(model);
    return window.id !== (own ? "apiPercentUsed" : "autoPercentUsed");
  }
  return memberWindows(window).some((reported) => {
    const spent = { ...reported, usedPercent: 100, resetsAt: undefined };
    const usageLimits = { checkedAt: "", windows: [spent] };
    return exhaustedUsageWindow({ ...provider, driver, usageLimits }, 0, model) !== undefined;
  });
}

/**
 * Fork: the limits that get a row, picked from those a thread on `model` spends: the session and
 * weekly ones, else the first two. Antigravity meters model families apart, so a model whose
 * family is unknown keeps both families' limits.
 */
export function mainLimitWindows<Window extends LimitWindow>(
  windows: readonly Window[],
  provider: ServerProvider | undefined,
  driver: ServerProvider["driver"] | undefined,
  model: string | null,
): readonly Window[] {
  const spent =
    provider === undefined || driver === undefined || model === null
      ? windows
      : windows.filter((window) => modelSpends(window, provider, driver, model));
  // Only native Claude windows use seven_day to distinguish the general allowance.
  const main = spent.filter(
    ({ id, kind }) =>
      kind === "session" || (kind === "weekly" && (driver !== "claudeAgent" || id === "seven_day")),
  );
  if (main.length === 0) return (spent.length > 0 ? spent : windows).slice(0, 2);
  if (driver === "antigravity") return main;
  return [
    main.find(({ kind }) => kind === "session"),
    main.find(({ kind }) => kind === "weekly"),
  ].filter((window) => window !== undefined);
}

export function resolveThreadHttpQuotas(
  providerInstanceId: ProviderInstanceId | null,
  sources: UsageLimitSourceSnapshots,
) {
  if (providerInstanceId === null) return [];
  return sources.flatMap((source) =>
    source.kind === "http"
      ? (source.quotaAccounts ?? []).flatMap((account) =>
          account.providerInstanceId === providerInstanceId
            ? account.windows.map((window) => ({
                key: JSON.stringify([source.id, account.id, window.id]),
                accountLabel: account.label,
                window,
                checkedAt: source.checkedAt,
              }))
            : [],
        )
      : [],
  );
}

export function nextPoolReset(window: LimitPoolWindow, now: number) {
  const pooled = window.members.length > 1;
  return (
    window.resets.find((reset) => reset.at > now && (!pooled || reset.restoresPercent > 0)) ?? null
  );
}

function hubPool(
  driver: ServerProvider["driver"],
  model: string | null,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
): ThreadDetailsLimits | null {
  const routes = hubRoutes(sources, driver, model);
  const routed = sources.map((source) => ({
    ...source,
    accounts: source.accounts.filter(routes),
  }));
  const readable = routed
    .flatMap((source) => source.accounts)
    .filter((account) => limitsNotice(account.usageLimits) === null);
  if (readable.length === 0) return null;
  // A signed-in login joins the pool only as a fresher reading of an account the hub routes to.
  const signedIn = providers.filter((provider) =>
    readable.some(
      (account) =>
        account.driver === provider.driver &&
        account.workspaceId === provider.auth.workspaceId &&
        account.email !== undefined &&
        account.email.toLowerCase() === provider.auth.email?.toLowerCase(),
    ),
  );
  const presentations = new Map([
    [
      CARD_ENVIRONMENT,
      {
        entry: { target: { label: "" } },
        serverConfig: { providers: signedIn, usageLimitSources: routed },
      },
    ],
  ]);
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  if (pools.length === 0) return null;
  return {
    kind: "pool",
    windows: pools.flatMap(displayLimitWindows),
    hubUnread: hasUnreadHub(presentations),
    unread: [...unreadLimitAccounts(presentations).values()].reduce((sum, count) => sum + count, 0),
  };
}

export function poolSources(window: Pick<LimitPoolWindow, "members">) {
  const hubs = window.members.flatMap(({ account }) =>
    account.environments.length === 0 && account.sourceLabel ? [account.sourceLabel] : [],
  );
  const signedIn = window.members.some(({ account }) => account.environments.length > 0);
  return { hubs: [...new Set(hubs)], signedIn };
}
