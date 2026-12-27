import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { exhaustedUsageWindow, usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { formatDuration, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useUncountedNote } from "../usage/limitNotes";
import { useReadingsClock } from "../usage/useReadingsClock";
import { limitReading, limitTone, limitValueColor, type UsageTone } from "./ThreadDetailsUsage";
import { resolveThreadDetailsLimits } from "./ThreadDetailsUsage.logic";

const EMPTY_SOURCES: UsageLimitSourceSnapshots = [];

interface ModelLimit {
  /** What is left, or used when Settings asks for that. "~45" when some accounts are not counted. */
  readonly percent: string;
  readonly tone: UsageTone;
  readonly label: string;
  readonly resetsAt: string | null;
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
  const windows = beside.map((other) => ({
    ...other,
    usedPercent: other.id === window.id && other.kind === window.kind ? 100 : 0,
    resetsAt: undefined,
  }));
  const usageLimits = { checkedAt: "", windows };
  return exhaustedUsageWindow({ ...provider, driver, usageLimits }, 0, model) !== undefined;
}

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
  const readings =
    limits.kind === "pool"
      ? limits.windows
          .filter(({ members }) =>
            members.some(({ account, window }) =>
              stopsModel(window, account.limits.windows, provider, account.driver, model),
            ),
          )
          .map((window) => limitReading(window, now, showUsed))
      : limits.limits.windows
          .filter((window) =>
            stopsModel(window, limits.limits.windows, provider, provider.driver, model),
          )
          .map((window) => limitReading(window, now, showUsed, limits.limits.checkedAt));
  // With one of its limits unknown, what the others have left is not the whole answer.
  if (readings.length === 0) return null;
  if (readings.some(({ reset, staleSince }) => reset || staleSince !== null)) return null;
  const tightest = readings.reduce((low, reading) => (reading.left < low.left ? reading : low));
  const { window } = tightest;
  const uncounted =
    (limits.kind === "pool" ? limits.unread : 0) +
    Math.max(...readings.map((reading) => reading.uncounted));
  const percent = usageLimitDisplayPercent(tightest.left, showUsed);
  return {
    percent: uncounted > 0 ? `~${percent}` : String(percent),
    // The color says how little is left; the pace belongs to the usage views. An account not
    // counted may have plenty, so there is nothing to warn about then.
    tone: uncounted > 0 ? null : limitTone(tightest.left, false),
    uncounted,
    label: window.label,
    resetsAt: ("members" in window ? tightest.next?.member.window : window)?.resetsAt ?? null,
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
  const { percent, label } = limit;
  const resetIn = limit.resetsAt === null ? Number.NaN : Date.parse(limit.resetsAt) - now;
  return (
    <p className="w-0 min-w-full truncate border-t border-border/70 px-3 py-2 text-muted-foreground text-xs">
      {label}{" "}
      <span className={cn("tabular-nums", limit.tone && limitValueColor(limit.tone))}>
        {showUsed ? gt`${{ used: percent }}% used` : gt`${{ left: percent }}% left`}
      </span>
      {resetIn > 0 ? `, ${gt`resets in ${{ duration: formatDuration(resetIn, m) }}`}` : null}
      {limit.uncounted > 0 ? (
        <span className="block truncate">{uncountedNote(limit.uncounted)}</span>
      ) : null}
    </p>
  );
}
