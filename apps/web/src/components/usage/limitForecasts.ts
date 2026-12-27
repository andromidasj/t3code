import {
  type ForecastAccount,
  forecastLimits,
  usageMatters,
  type UsageSpan,
} from "@t3tools/shared/limitForecast";
import type { LimitPoolMember, LimitPoolWindow } from "@t3tools/shared/usageLimits";

import { LIMIT_LOOK_BACK, type LimitHistoryOf } from "../../state/limitHistory";
import { readPool } from "./limitReadings";
import type { UsageLimitsView } from "./usagePagePreferences";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** How much of the future a window of each kind is worth looking at. */
const LOOK_AHEAD: Record<LimitPoolWindow["kind"], number> = {
  session: 18 * HOUR,
  weekly: 7 * DAY,
  monthly: 30 * DAY,
  other: 7 * DAY,
};
const FACTOR: Record<UsageLimitsView["future"], number> = {
  same: 1,
  double: 2,
  half: 0.5,
  none: 0,
};

export interface ForecastSource {
  /** What this provider spent lately, to fill in the time before the first reading. */
  readonly usage: readonly UsageSpan[];
  readonly historyOf: LimitHistoryOf;
  readonly now: number;
  /** Accounts of this provider that could not be read at all, so the pool leaves them out. */
  readonly unread: number;
  /** Whether a hub did not even list its accounts, so there may be more of this provider. */
  readonly hubUnread: boolean;
}

const sampleOf = ({ usedPercent, resetsAt }: LimitPoolMember["window"]) => ({
  remaining: 100 - usedPercent,
  resetsAt: resetsAt ? Date.parse(resetsAt) : null,
});

/** Accounts past their reset are left out: their last reading says nothing about now. */
function forecastInput(
  window: LimitPoolWindow,
  { historyOf, now }: Pick<ForecastSource, "historyOf" | "now">,
  view: UsageLimitsView,
) {
  const reading = readPool(window, now);
  const accounts = reading.read.map(({ account, window }): ForecastAccount => {
    // A session under a spent weekly limit reads as empty, but none of that was session use.
    const reported =
      account.limits.windows.find(({ kind, id }) => kind === window.kind && id === window.id) ??
      window;
    const sample = sampleOf(reported);
    // Blocked, so nothing was used since its reset.
    const isFull = sample.resetsAt !== null && sample.resetsAt <= now;
    return {
      key: account.key,
      now: { at: now, ...(isFull ? { remaining: 100, resetsAt: null } : sample) },
      usable: sampleOf(window),
      periodMs: reported.windowDurationMins ? reported.windowDurationMins * MINUTE : null,
      samples: historyOf(account, window),
    };
  });
  const since = now - LIMIT_LOOK_BACK[window.kind];
  return { ...reading, input: { accounts, now, since, burnHours: view.burnHours } };
}

export function forecastWindow(
  window: LimitPoolWindow,
  source: ForecastSource,
  view: UsageLimitsView,
) {
  const { read, uncounted, staleSince, input } = forecastInput(window, source, view);
  if (read.length === 0) return null;
  const { usage, now, unread, hubUnread } = source;
  const until = now + LOOK_AHEAD[window.kind];
  return {
    since: input.since,
    until,
    forecast: forecastLimits({ ...input, usage, until, factor: FACTOR[view.future] }),
    accounts: read.map(({ account }) => account),
    uncounted: uncounted + unread,
    isPartial: hubUnread || uncounted + unread > 0,
    staleSince,
  };
}

/**
 * Whether recent activity would change this limit's forecast, or its chart's past where one is
 * drawn. Both views load it for the same forecast, so they estimate the same.
 */
export function needsUsage(
  window: LimitPoolWindow,
  source: Pick<ForecastSource, "historyOf" | "now">,
  view: UsageLimitsView,
  hasChart: boolean,
) {
  const { staleSince, input } = forecastInput(window, source, view);
  // Old readings get no forecast, so nothing to estimate either.
  return staleSince === null && usageMatters(input, hasChart);
}
