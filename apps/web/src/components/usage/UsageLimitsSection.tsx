import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { collectLimitAccounts, collectLimitPools } from "@t3tools/shared/usageLimits";
import type { ComponentProps } from "react";

import { LIMIT_LOOK_BACK, useLimitHistory } from "../../state/limitHistory";
import { blockedUntil, limitFamilies, mainWindow, readLately, readPool } from "./limitReadings";
import type { LimitPresentations } from "./UsageLimitAccount";
import { UsageLimitsPooled } from "./UsageLimitsPooled";
import { DEFAULT_LIMITS_VIEW, type UsageLimitsView } from "./usagePagePreferences";
import { useLimitUsage } from "./useLimitUsage";

const HOUR = 3_600_000;

/** Scans recent usage on every selected computer, so it is only used while history falls short. */
function EstimatedLimits({
  selectedEnvironmentIds,
  ...props
}: Omit<ComponentProps<typeof UsageLimitsPooled>, "usage"> & {
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
}) {
  return <UsageLimitsPooled {...props} usage={useLimitUsage(selectedEnvironmentIds)} />;
}

export function UsageLimitsSection({
  presentations,
  allPresentations,
  selectedEnvironmentIds,
  now,
  view,
  simple,
}: {
  readonly presentations: LimitPresentations;
  /** Before the page's filters: the history is named after every account. */
  readonly allPresentations: LimitPresentations;
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly now: number;
  readonly view: UsageLimitsView;
  readonly simple: boolean;
}) {
  const historyOf = useLimitHistory(collectLimitAccounts(allPresentations));
  const wanted = simple ? DEFAULT_LIMITS_VIEW : view;
  const isHistoryShort = collectLimitPools(collectLimitAccounts(presentations), now)
    // Simple says when a spent provider comes back, and forecasts nothing.
    .filter((pool) => !simple || blockedUntil(readLately(pool, now), now) === null)
    .flatMap(limitFamilies)
    .some((pool) => {
      const main = mainWindow(pool, wanted.window);
      const reading = main && readPool(main, now);
      // Old readings get no forecast, so nothing to estimate either.
      if (!reading || reading.staleSince !== null) return false;
      // Simple only needs the hours its rate averages over.
      const reach = simple ? wanted.burnHours * HOUR : LIMIT_LOOK_BACK[main.kind];
      return reading.read.some(
        ({ account, window }) => (historyOf(account, window)[0]?.at ?? now) > now - reach,
      );
    });
  const props = { presentations, now, historyOf, view, simple };
  return isHistoryShort ? (
    <EstimatedLimits {...props} selectedEnvironmentIds={selectedEnvironmentIds} />
  ) : (
    <UsageLimitsPooled {...props} />
  );
}
