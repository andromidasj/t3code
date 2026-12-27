import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { UsageLimitSourceSnapshots } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { formatDuration, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { limitReading, limitTone, type UsageTone } from "./ThreadDetailsUsage";
import {
  nextPoolReset,
  resolveThreadDetailsLimits,
  spentLimitWindows,
} from "./ThreadDetailsUsage.logic";

const EMPTY_SOURCES: UsageLimitSourceSnapshots = [];

// Only these two parts of the config: the rest changes with every load sample.
const usageLimitSourcesAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make((get) =>
    environmentId === null
      ? EMPTY_SOURCES
      : (get(serverEnvironment.configValueAtom(environmentId))?.usageLimitSources ?? EMPTY_SOURCES),
  ),
);
const providersAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make((get) =>
    environmentId === null ? null : get(serverEnvironment.providersValueAtom(environmentId)),
  ),
);

interface ModelLimit {
  /** What is left, or used when Settings asks for that. */
  readonly percent: number;
  readonly tone: UsageTone;
  readonly label: string;
  readonly resetsAt: string | null;
}

/** Reads the limit a model would hit first, on the account its picker row runs on. */
function readModelLimit(
  instanceId: ProviderInstanceId,
  model: string,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
  showUsed: boolean,
): ModelLimit | null {
  const limits = resolveThreadDetailsLimits(instanceId, model, providers, sources, now);
  if (!limits) return null;
  if (limits.kind === "instance" && limitsNotice(limits.limits) !== null) return null;
  const provider = providers.find((entry) => entry.instanceId === instanceId);
  const windows = limits.kind === "pool" ? limits.windows : limits.limits.windows;
  const checkedAt = limits.kind === "pool" ? undefined : limits.limits.checkedAt;
  const readings = windows
    .filter((window) => spentLimitWindows([window], provider, driverOf(window, provider), model)[0])
    .map((window) => limitReading(window, now, showUsed, checkedAt));
  // With one of its limits not read lately, what the others have left is not the whole answer.
  if (readings.length === 0) return null;
  if (readings.some(({ reset, staleSince }) => reset || staleSince !== null)) return null;
  const tightest = readings.reduce((low, reading) => (reading.left < low.left ? reading : low));
  const { window } = tightest;
  return {
    percent: usageLimitDisplayPercent(tightest.left, showUsed),
    // The color says how little is left; the pace belongs to the usage views.
    tone: limitTone(tightest.left, false),
    label: window.label,
    resetsAt:
      ("members" in window ? nextPoolReset(window, now)?.member.window : window)?.resetsAt ?? null,
  };
}

type LimitWindow = Parameters<typeof limitReading>[0];

const driverOf = (window: LimitWindow, provider: ServerProvider | undefined) =>
  "members" in window ? window.members[0]?.account.driver : provider?.driver;

export function useModelLimits(environmentId: EnvironmentId | null) {
  const providers = useAtomValue(providersAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const sources = useAtomValue(usageLimitSourcesAtom(environmentId));
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const now = Date.parse(`${useNowMinute()}:00Z`);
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
  const { read, showUsed, now } = useModelLimits(props.environmentId);
  const limit = read(props.instanceId, props.model);
  if (!limit) return null;
  const { percent, label } = limit;
  const resetIn = limit.resetsAt === null ? Number.NaN : Date.parse(limit.resetsAt) - now;
  return (
    <p className="w-0 min-w-full truncate border-t border-border/70 px-3 py-2 text-muted-foreground text-xs">
      {label}{" "}
      <span className={cn("tabular-nums", modelLimitColor(limit.tone))}>
        {showUsed ? gt`${{ used: percent }}% used` : gt`${{ left: percent }}% left`}
      </span>
      {resetIn > 0 ? `, ${gt`resets in ${{ duration: formatDuration(resetIn, m) }}`}` : null}
    </p>
  );
}

export function modelLimitColor(tone: UsageTone) {
  return tone === "error"
    ? "text-error-foreground"
    : tone === "warning"
      ? "text-warning-foreground"
      : undefined;
}
