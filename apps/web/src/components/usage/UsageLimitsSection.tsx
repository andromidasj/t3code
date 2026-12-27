import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { collectLimitAccounts, collectLimitPools } from "@t3tools/shared/usageLimits";
import type { ComponentProps } from "react";

import { useLimitHistory } from "../../state/limitHistory";
import { needsUsage } from "./limitForecasts";
import { blockedUntil, limitFamilies, mainWindow, readLately } from "./limitReadings";
import type { LimitPresentations } from "./UsageLimitAccount";
import { UsageLimitsPooled } from "./UsageLimitsPooled";
import { simpleLimitsView, type UsageLimitsView } from "./usagePagePreferences";
import { useLimitUsage } from "./useLimitUsage";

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
  const wanted = simple ? simpleLimitsView(view) : view;
  const isUsageNeeded = collectLimitPools(collectLimitAccounts(presentations), now)
    // Simple says when a spent provider comes back, and forecasts nothing.
    .filter((pool) => !simple || blockedUntil(readLately(pool, now), now) === null)
    .flatMap(limitFamilies)
    .some((pool) => {
      const main = mainWindow(pool, wanted.window);
      return main !== undefined && needsUsage(main, { historyOf, now }, wanted, !simple);
    });
  const props = { presentations, now, historyOf, view, simple };
  return isUsageNeeded ? (
    <EstimatedLimits {...props} selectedEnvironmentIds={selectedEnvironmentIds} />
  ) : (
    <UsageLimitsPooled {...props} />
  );
}
