import type { UsageLimitSourceSnapshots } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";

import { useNowAfterDeadlines } from "../../hooks/useDeadline";
import { useNowMinute } from "../../hooks/useNowMinute";
import { httpReads, readingChanges } from "./limitReadings";

/**
 * The time to judge these limits by. The minute alone would show a limit's old number for up to a
 * minute after its reset, so the clock also moves at the moment a reading resets or turns stale.
 */
export function useReadingsClock(
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
) {
  const reads = [
    ...providers.flatMap(({ usageLimits }) => usageLimits ?? []),
    ...sources.flatMap(({ accounts }) => accounts.map(({ usageLimits }) => usageLimits)),
    ...httpReads(sources),
  ];
  const exact = useNowAfterDeadlines(reads.flatMap(readingChanges));
  return Math.max(Date.parse(`${useNowMinute()}:00Z`), exact);
}
