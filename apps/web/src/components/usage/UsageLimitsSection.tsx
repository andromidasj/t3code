import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  collectLimitAccounts,
  collectLimitPools,
  type LimitPool,
} from "@t3tools/shared/usageLimits";
import type { ComponentProps } from "react";

import { LIMIT_LOOK_BACK, useLimitHistory } from "../../state/limitHistory";
import { limitFamilies, mainWindow } from "./limitReadings";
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
  selectedEnvironmentIds,
  provider,
  now,
  view,
  simple,
}: {
  /** Every environment, selected or not. */
  readonly presentations: LimitPresentations;
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly provider: LimitPool["driver"] | null;
  readonly now: number;
  readonly view: UsageLimitsView;
  readonly simple: boolean;
}) {
  const historyOf = useLimitHistory(collectLimitAccounts(presentations));
  const selected = new Map(
    [...presentations].filter(
      ([id]) => selectedEnvironmentIds === null || selectedEnvironmentIds.has(id),
    ),
  );
  const wanted = simple ? DEFAULT_LIMITS_VIEW : view;
  const isHistoryShort = collectLimitPools(collectLimitAccounts(selected), now)
    .flatMap(limitFamilies)
    .some((pool) => {
      const main = mainWindow(pool, wanted.window);
      // Simple only needs the hours its rate averages over.
      const reach = main && (simple ? wanted.burnHours * HOUR : LIMIT_LOOK_BACK[main.kind]);
      return main?.members.some(
        ({ account, window }) => (historyOf(account, window)[0]?.at ?? now) > now - reach!,
      );
    });
  const props = { presentations: selected, provider, now, historyOf, view, simple };
  return isHistoryShort ? (
    <EstimatedLimits {...props} selectedEnvironmentIds={selectedEnvironmentIds} />
  ) : (
    <UsageLimitsPooled {...props} />
  );
}
