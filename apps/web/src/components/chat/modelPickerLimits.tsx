import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  collectLimitPools,
  exhaustedUsageWindow,
  type LimitAccount,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { formatDuration, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import * as Arr from "effect/Array";
import { part, plural, useGT, useMessages } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useUncountedNote } from "../usage/limitNotes";
import { readingState } from "../usage/limitReadings";
import { useReadingsClock } from "../usage/useReadingsClock";
import { limitReading, limitTone, limitValueColor, type UsageTone } from "./ThreadDetailsUsage";
import { resolveThreadDetailsLimits } from "./ThreadDetailsUsage.logic";

const EMPTY_SOURCES: UsageLimitSourceSnapshots = [];
/** An instance signed in by itself, as a pool of one. */
const LONE_ACCOUNT = {
  key: "",
  displayName: null,
  email: undefined,
  plan: undefined,
  accentColor: undefined,
  environments: [],
  sourceLabel: null,
  redeem: null,
};

interface ModelLimit {
  /** What is left, or used when Settings asks for that. "~45" when some accounts are not counted. */
  readonly percent: string;
  readonly tone: UsageTone;
  /** Null when its accounts are held back by different limits. */
  readonly label: string | null;
  readonly accounts: number;
  readonly resetsAt: number | null;
  /** Accounts the model may run on that this number leaves out until they are read again. */
  readonly uncounted: number;
}

/**
 * Whether running out of `window` alone would stop `model`. Judged beside the account's other
 * limits, since a cap on extra spending, or an overall total, is no limit of its own next to them.
 */
function stopsModel(
  window: ServerProviderUsageWindow,
  beside: readonly ServerProviderUsageWindow[],
  provider: ServerProvider,
  driver: ServerProvider["driver"],
  model: string,
) {
  const own = beside.find(({ id }) => id === "autoPercentUsed");
  if (driver === "cursor" && own && beside.some(({ id }) => id === "apiPercentUsed")) {
    // Cursor's own models spend their allowance, then the one for all others.
    const usesOwn = /^(auto|default|grok|composer)/.test(model) && own.usedPercent < 100;
    return window.id === (usesOwn ? "autoPercentUsed" : "apiPercentUsed");
  }
  // A hub reports a Grok plan as Cursor's, with one limit that Cursor itself does not have.
  if (driver === "cursor" && window.id === "subscription") return window.overageAllowed !== true;
  const windows = beside.map((other) => ({
    ...other,
    usedPercent: other.id === window.id && other.kind === window.kind ? 100 : 0,
    resetsAt: undefined,
  }));
  const usageLimits = { checkedAt: "", windows };
  return exhaustedUsageWindow({ ...provider, driver, usageLimits }, 0, model) !== undefined;
}

type LimitWindow = ServerProviderUsageWindow;
const sameLimit = (left: LimitWindow, right: LimitWindow) =>
  left.kind === right.kind && left.id === right.id;
const resetTime = ({ resetsAt }: LimitWindow) => Date.parse(resetsAt ?? "") || Infinity;

/**
 * What one account has left for `model`: the limits that would stop it, and the one that decides.
 * Null when its readings do not say.
 */
function modelAllowance(
  account: LimitAccount,
  provider: ServerProvider,
  model: string,
  now: number,
) {
  const windows = account.limits.windows.filter((window) =>
    stopsModel(window, account.limits.windows, provider, account.driver, model),
  );
  const isCurrent = (window: LimitWindow) => readingState({ account, window }, now) === "current";
  // Every spent limit has to reset before the account can serve the model again.
  const [spent] = windows
    .filter((window) => window.usedPercent >= 100 && isCurrent(window))
    .sort((left, right) => resetTime(right) - resetTime(left));
  if (spent) return { account, windows, limit: spent, isSpent: true };
  if (windows.length === 0 || !windows.every(isCurrent)) return null;
  const limit = windows.reduce((low, window) =>
    window.usedPercent > low.usedPercent ? window : low,
  );
  return { account, windows, limit, isSpent: false };
}

/** What an account adds to the number for `window`: the limit that stopped it, or its own such one. */
const countedLimit = (
  { windows, limit, isSpent }: NonNullable<ReturnType<typeof modelAllowance>>,
  window: LimitWindow,
) => (isSpent ? undefined : windows.find((own) => sameLimit(own, window))) ?? limit;

/** Reads the limit a model would hit first, on the account its picker row runs on. */
export function readModelLimit(
  instanceId: ProviderInstanceId,
  model: string,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
  showUsed: boolean,
): ModelLimit | null {
  const limits = resolveThreadDetailsLimits(instanceId, model, providers, sources, now);
  const provider = providers.find((entry) => entry.instanceId === instanceId);
  if (!limits || !provider) return null;
  if (limits.kind === "instance" && limitsNotice(limits.limits) !== null) return null;
  const accounts: ReadonlySet<LimitAccount> = new Set(
    limits.kind === "pool"
      ? limits.windows.flatMap(({ members }) => members.map(({ account }) => account))
      : [{ ...LONE_ACCOUNT, driver: provider.driver, limits: limits.limits }],
  );
  const counted = [...accounts].flatMap(
    (account) => modelAllowance(account, provider, model, now) ?? [],
  );
  if (counted.length === 0) return null;
  const windows = Arr.dedupeWith(
    counted.flatMap((allowance) => allowance.windows),
    sameLimit,
  );
  const readings = windows.map((window) => {
    // An account that cannot run the model counts as empty, whichever limit stopped it, and one
    // without this limit counts with its own.
    const pooled = counted.map((allowance) => ({
      ...allowance.account,
      driver: counted[0]!.account.driver,
      limits: {
        ...allowance.account.limits,
        windows: [{ ...countedLimit(allowance, window), id: window.id, kind: window.kind }],
      },
    }));
    return {
      window,
      left: limitReading(collectLimitPools(pooled, now)[0]!.windows[0]!, now, showUsed).left,
    };
  });
  const left = Math.min(...readings.map((reading) => reading.left));
  const lowest = readings.flatMap((reading) => (reading.left === left ? [reading.window] : []));
  // Of limits that leave the same, the one that lets the first account back in.
  const [firstBack] = counted
    .flatMap(({ limit, isSpent }) => (isSpent ? [limit] : []))
    .sort((one, other) => resetTime(one) - resetTime(other));
  const named = lowest.find((window) => firstBack && sameLimit(window, firstBack)) ?? lowest[0]!;
  // Accounts held back by different limits have no one limit to name.
  const isMixed = counted.some(({ windows: own, limit, isSpent }) =>
    isSpent ? !sameLimit(limit, named) : !own.some((window) => sameLimit(window, named)),
  );
  const resetsAt = Math.min(
    ...counted
      .map((allowance) => countedLimit(allowance, named))
      .filter((window) => window.usedPercent > 0)
      .map(resetTime),
  );
  const uncounted = (limits.kind === "pool" ? limits.unread : 0) + accounts.size - counted.length;
  const isPartial = uncounted > 0 || (limits.kind === "pool" && limits.hubUnread);
  const percent = usageLimitDisplayPercent(left, showUsed);
  return {
    percent: isPartial ? `~${percent}` : String(percent),
    // The color says how little is left; the pace belongs to the usage views. An account not
    // counted may have plenty, so there is nothing to warn about then.
    tone: isPartial ? null : limitTone(left, false),
    uncounted,
    label: isMixed ? null : named.label,
    accounts: counted.length,
    resetsAt: Number.isFinite(resetsAt) ? resetsAt : null,
  };
}

export function useModelLimits(environmentId: EnvironmentId | null) {
  const config = serverEnvironment.configValueAtom(environmentId);
  // Only these two parts: the rest changes with every load sample.
  const providers = useAtomValue(config, (value) => value?.providers ?? EMPTY_SERVER_PROVIDERS);
  const sources = useAtomValue(config, (value) => value?.usageLimitSources ?? EMPTY_SOURCES);
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const now = useReadingsClock(providers, sources);
  const read = (instanceId: ProviderInstanceId, model: string) =>
    readModelLimit(instanceId, model, providers, sources, now, showUsed);
  return { read, showUsed, now };
}

/** Under the list: which limit the selected model's number is, and when it starts over. */
export function ModelPickerLimitFooter(props: {
  environmentId: EnvironmentId | null;
  instanceId: ProviderInstanceId;
  model: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const uncountedNote = useUncountedNote();
  const { read, showUsed, now } = useModelLimits(props.environmentId);
  const limit = read(props.instanceId, props.model);
  if (!limit) return null;
  const { percent, accounts } = limit;
  const label =
    limit.label ??
    gt`${plural({ count: accounts }, { one: part`${{ count: accounts }} account`, other: part`${{ count: accounts }} accounts` })}`;
  const resetIn = limit.resetsAt === null ? 0 : limit.resetsAt - now;
  const duration = formatDuration(resetIn, m);
  return (
    <p className="w-0 min-w-full truncate border-t border-border/70 px-3 py-2 text-muted-foreground text-xs">
      {label}{" "}
      <span className={cn("tabular-nums", limit.tone && limitValueColor(limit.tone))}>
        {showUsed ? gt`${{ used: percent }}% used` : gt`${{ left: percent }}% left`}
      </span>
      {resetIn > 0
        ? `, ${limit.label === null ? gt`next reset in ${{ duration }}` : gt`resets in ${{ duration }}`}`
        : null}
      {limit.uncounted > 0 ? (
        <span className="block truncate">{uncountedNote(limit.uncounted)}</span>
      ) : null}
    </p>
  );
}
