import { useAtomValue } from "@effect/atom-react";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  type LimitPace,
  type LimitPoolMember,
  type LimitPoolWindow,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { formatDuration, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import * as Arr from "effect/Array";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  CalendarDaysIcon,
  ChartPieIcon,
  ClockIcon,
  GaugeIcon,
  type LucideIcon,
  TrendingUpIcon,
} from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";

import { ThreadUsageRow } from "../../fork/ThreadUsageRow";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { providerClients } from "../settings/providerDriverMeta";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { UsageAccessDialog } from "../usage/UsageAccessDialog";
import { accountInitials } from "../usage/accountInitials";
import { useReadAgo, useUncountedNote } from "../usage/limitNotes";
import { readPool, staleReadAt } from "../usage/limitReadings";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";
import { useReadingsClock } from "../usage/useReadingsClock";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
} from "./threadDetailsPanelStyles";
import {
  limitHasReset,
  mainLimitWindows,
  nextPoolReset,
  poolSources,
  resolveThreadDetailsLimits,
  resolveThreadHttpQuotas,
} from "./ThreadDetailsUsage.logic";
import { UsageMeter } from "./UsageMeter";

const PACE_LABEL: Record<LimitPace, string> = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
};

export interface ThreadDetailsUsageInput {
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly model: string | null;
  readonly sources: UsageLimitSourceSnapshots;
  readonly contextWindow: ContextWindowSnapshot | null;
}

export type UsageTone = "error" | "warning" | null;

export function limitTone(left: number, ahead: boolean): UsageTone {
  if (left <= 10) return "error";
  if (left <= 20 || ahead) return "warning";
  return null;
}

const LIMIT_ICON: Record<ServerProviderUsageWindow["kind"], LucideIcon> = {
  session: ClockIcon,
  weekly: CalendarDaysIcon,
  monthly: CalendarDaysIcon,
  other: ChartPieIcon,
};

function openUsageLimits() {
  saveUsagePagePreferences({ ...readUsagePagePreferences(), metric: "limits" });
}

export function ThreadDetailsUsage({
  environmentId,
  providerInstanceId,
  model,
  sources,
  cwd,
}: Omit<ThreadDetailsUsageInput, "contextWindow"> & {
  readonly environmentId: EnvironmentId;
  readonly cwd: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const providers = resolveProvidersForCwd(
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS,
    cwd,
  );
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const canAnswer = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const now = useReadingsClock(providers, sources);
  const resolved = resolveThreadDetailsLimits(providerInstanceId, model, providers, sources, now);
  const quotas = resolveThreadHttpQuotas(providerInstanceId, sources);

  const provider = providers.find((entry) => entry.instanceId === providerInstanceId);
  const limits = resolved?.kind === "instance" ? resolved.limits : undefined;
  const notice = limits && limitsNotice(limits, m);
  const windows =
    resolved?.kind === "pool" ? resolved.windows : notice ? [] : (limits?.windows ?? []);
  const rows = [
    ...windows.map((window) => ({
      key: `${window.kind}:${window.id}`,
      window,
      accountLabel: undefined,
      checkedAt: limits?.checkedAt,
      driver: "members" in window ? window.members[0]?.account.driver : provider?.driver,
    })),
    ...quotas.map((quota) => ({ ...quota, driver: provider?.driver })),
  ];
  const access =
    canAnswer && limits?.needsUsageAccess && providerInstanceId !== null
      ? providerInstanceId
      : null;
  if (access === null && rows.length === 0) return null;
  const groups = Object.entries(
    Arr.groupBy(rows, ({ driver, accountLabel }) => JSON.stringify([driver, accountLabel])),
  ).map(([key, group]) => {
    const { driver, accountLabel, window: first } = group[0];
    const readings = group.map(({ key, window, checkedAt }) => ({
      key,
      reading: limitReading(
        window,
        now,
        showUsed,
        checkedAt,
        resolved?.kind === "pool" && accountLabel === undefined ? resolved : undefined,
      ),
    }));
    // An HTTP source names its own windows; nothing in them says which models they cover.
    const mainWindows = mainLimitWindows(
      group.map(({ window }) => window),
      accountLabel === undefined ? provider : undefined,
      accountLabel === undefined ? driver : undefined,
      model,
    );
    const shown = mainWindows.flatMap((window) =>
      readings.filter(({ reading }) => reading.window === window),
    );
    const others = readings.filter((entry) => !shown.includes(entry));
    const pool = "members" in first ? first : null;
    const name =
      (driver === provider?.driver && !pool && provider?.displayName?.trim()) ||
      (driver ? (providerClients.get(driver)?.label ?? driver) : gt`Usage limits`);
    // A limit the card leaves out still shows once it runs low; until then the last row names it.
    return {
      key,
      driver,
      name,
      accountLabel,
      shown: [...shown, ...others.filter(({ reading }) => reading.tone !== null)],
      others: others.filter(({ reading }) => reading.tone === null).map(({ reading }) => reading),
    };
  });

  return (
    <div className="flex flex-col">
      {access !== null ? (
        <UsageAccessRow environmentId={environmentId} instanceId={access} providers={providers} />
      ) : null}
      {groups.map(({ key, driver, name, accountLabel, shown, others }) => (
        <Fragment key={key}>
          {groups.length > 1 || accountLabel ? (
            <div className="flex h-7 min-w-0 items-center gap-2.5 px-2.5 text-xs text-muted-foreground">
              {driver ? (
                <ProviderInstanceIcon
                  driverKind={driver}
                  displayName={name}
                  iconClassName="size-4"
                />
              ) : null}
              <span className="min-w-0 truncate">
                {accountLabel ? `${name} · ${accountLabel}` : name}
              </span>
            </div>
          ) : null}
          {shown.map(({ key, reading }, index) => (
            <LimitRow
              key={key}
              reading={reading}
              others={index === shown.length - 1 ? others : NO_READINGS}
              now={now}
              showUsed={showUsed}
              accountLabel={accountLabel}
            />
          ))}
        </Fragment>
      ))}
    </div>
  );
}

/** Limits that need T3 to read the agent's sign-in, which the user has not allowed yet. */
function UsageAccessRow({
  environmentId,
  instanceId,
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly providers: readonly ServerProvider[];
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const provider = providers.find((entry) => entry.instanceId === instanceId);
  if (provider === undefined) return null;
  return (
    <>
      <div className={cn("flex items-center", THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS)}>
        <GaugeIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
        <span className="min-w-0 truncate">
          {gt({ context: "usage limits row label" })`Limits`}
        </span>
        <Button size="micro" variant="outline" className="ms-auto" onClick={() => setOpen(true)}>
          {gt({ context: "allow reading an agent's usage limits" })`Set up`}
        </Button>
      </div>
      {open ? (
        <UsageAccessDialog
          prompts={[
            {
              environmentId,
              environmentLabel: "",
              instanceId,
              driver: provider.driver,
            },
          ]}
          onOpenChange={setOpen}
        />
      ) : null}
    </>
  );
}

/** The thread's context window. The bar fills as context is used; the tick marks auto-compaction. */
export function ThreadDetailsContext({ usage }: { readonly usage: ContextWindowSnapshot }) {
  const maxTokens = usage.maxTokens != null && usage.maxTokens > 0 ? usage.maxTokens : null;
  const used =
    maxTokens !== null && usage.usedPercentage !== null
      ? Math.round(Math.max(0, Math.min(100, usage.usedPercentage)))
      : null;
  const threshold = usage.autoCompactThreshold ?? null;
  const { inputTokens = null, cachedInputTokens = null, outputTokens = null } = usage;
  const tick =
    maxTokens !== null && threshold !== null && threshold > 0 && threshold < maxTokens
      ? (threshold / maxTokens) * 100
      : null;
  const tone: UsageTone =
    used === null ? null : used >= 90 ? "error" : used >= 80 ? "warning" : null;
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const usedTokens = formatContextWindowTokens(usage.usedTokens, locale);
  // NVDA splits browse mode lines at 100 characters, so the spoken details stay shorter than the tooltip.
  const description = [
    maxTokens !== null
      ? gt`${{ used: usedTokens }} of ${{ max: formatContextWindowTokens(maxTokens, locale) }} tokens`
      : null,
    inputTokens !== null
      ? gt`Input: ${{ tokens: formatContextWindowTokens(inputTokens, locale) }}`
      : null,
    inputTokens !== null && cachedInputTokens !== null && cachedInputTokens > 0
      ? gt({
          context: "input tokens read from the cache",
        })`Cached: ${{ tokens: formatContextWindowTokens(cachedInputTokens, locale) }}`
      : null,
    outputTokens !== null
      ? gt`Output: ${{ tokens: formatContextWindowTokens(outputTokens, locale) }}`
      : null,
    threshold !== null && threshold > 0
      ? gt({
          context: "token count at which the context is compacted automatically",
        })`Compacts at ${{ tokens: formatContextWindowTokens(threshold, locale) }}`
      : null,
  ].filter((detail) => detail !== null);
  return (
    <ThreadUsageRow
      icon={GaugeIcon}
      label={gt({ context: "context window row label" })`Context`}
      ariaLabel={[
        gt`${{ label: gt({ context: "context window row label" })`Context` }}: ${{ value: used !== null ? gt`${{ used }}% used` : gt`${{ usedTokens }} tokens used` }}`,
        ...description,
      ].join(". ")}
      bar={used !== null ? <ThreadUsageBar fill={used} tone={tone} mark={tick} /> : null}
      value={
        <span className={tone === null ? "text-muted-foreground" : limitValueColor(tone)}>
          {used !== null ? `${used}%` : usedTokens}
        </span>
      }
      tooltip={
        <>
          <span className="text-foreground">
            {used !== null
              ? gt`Context: ${{ used }}% used`
              : gt`Context: ${{ usedTokens }} tokens used`}
          </span>
          {maxTokens !== null ? (
            <span className="text-muted-foreground">
              {gt`${{ used: usage.usedTokens.toLocaleString(locale) }} of ${{ max: maxTokens.toLocaleString(locale) }} tokens`}
            </span>
          ) : null}
          {inputTokens !== null ? (
            <span className="text-muted-foreground">
              {cachedInputTokens !== null && cachedInputTokens > 0
                ? gt`Input: ${{ tokens: inputTokens.toLocaleString(locale) }}, ${{ cached: cachedInputTokens.toLocaleString(locale) }} cached`
                : gt`Input: ${{ tokens: inputTokens.toLocaleString(locale) }}`}
            </span>
          ) : null}
          {outputTokens !== null ? (
            <span className="text-muted-foreground">
              {gt`Output: ${{ tokens: outputTokens.toLocaleString(locale) }}`}
            </span>
          ) : null}
          {threshold !== null && threshold > 0 ? (
            <span className="text-muted-foreground">
              {formatContextWindowCompactionMessage(threshold, m, locale)}
            </span>
          ) : null}
        </>
      }
    />
  );
}

/** A row's bar, in the color of its tone; the mark is auto-compaction, or an even pace. */
function ThreadUsageBar(props: {
  readonly fill: number;
  readonly tone: UsageTone;
  readonly mark: number | null;
  /** Fades a reading too old to pass for what is left now. */
  readonly faded?: boolean;
}) {
  return (
    <span
      aria-hidden
      dir="ltr"
      className={cn(
        "relative h-2 min-w-8 flex-1 rounded-xs forced-colors:outline",
        limitValueColor(props.tone),
        props.faded && "opacity-40",
      )}
    >
      <UsageMeter fill={props.fill} mark={props.mark} track />
    </span>
  );
}

const ALL_READ = { unread: 0, hubUnread: false };

export function limitReading(
  window: ServerProviderUsageWindow | LimitPoolWindow,
  now: number,
  showUsed: boolean,
  /** When a limit outside a pool was read; a pool's accounts say so themselves. */
  checkedAt?: string,
  /** What could not be read at all, so the pool does not know it. */
  { unread, hubUnread }: { readonly unread: number; readonly hubUnread: boolean } = ALL_READ,
) {
  const reported = "members" in window ? window : null;
  const reading = reported && readPool(reported, now);
  const pool = reading?.window ?? null;
  const weeklyMembers =
    pool?.kind === "weekly" && pool.columns.length > 1
      ? pool.columns.filter((column) => column.window !== null)
      : null;
  let left = pool ? pool.remainingPercent : remainingPercent(window);
  if (weeklyMembers) {
    // The Usage page weights some plans by capacity. Here each reporting account counts once.
    const used = weeklyMembers.reduce((sum, member) => sum + member.window.usedPercent, 0);
    left = Math.round(100 - used / weeklyMembers.length);
  }
  const displayed = usageLimitDisplayPercent(left, showUsed);
  // A reading from before the reset says nothing about what is left now.
  const reset = limitHasReset(window, now);
  const pace = reset ? null : pool ? pool.pace : paceOf(window, now);
  const timeLeft = pool ? pool.paceRemainingPercent : paceRemainingPercent(window, now);
  const next = pool && nextPoolReset(pool, now);
  // A pooled limit can be ahead on average but refill before it runs out.
  const untilReset = pool ? next && paceRemainingPercent(next.member.window, now) : timeLeft;
  const ahead =
    pace === "ahead" && left > 0 && untilReset !== null && left < untilReset && untilReset < 100;
  const uncounted = reset ? 0 : (reading?.uncounted ?? 0) + unread;
  // An account not counted may have plenty, so there is nothing to warn about yet.
  const isPartial = !reset && (hubUnread || uncounted > 0);
  const tone = reset || isPartial ? null : limitTone(left, ahead);
  const staleSince = reading
    ? reading.staleSince
    : checkedAt === undefined
      ? null
      : staleReadAt(checkedAt, now);
  return {
    window,
    pool,
    /** Accounts these numbers leave out until they are read again. */
    uncounted,
    /** Whether they leave out anything, so they are only about right. */
    isPartial,
    // Past their reset, what each account had left says nothing either.
    weeklyMembers: reset ? null : weeklyMembers,
    left,
    displayed,
    reset,
    pace,
    timeLeft,
    next,
    ahead,
    tone,
    staleSince,
  };
}

export function limitValueColor(tone: UsageTone) {
  return tone === "error"
    ? "text-error-foreground"
    : tone === "warning"
      ? "text-warning-foreground"
      : "text-foreground";
}

type LimitReading = ReturnType<typeof limitReading>;
const NO_READINGS: readonly LimitReading[] = [];

export function LimitRow({
  reading,
  others,
  now,
  accountLabel,
  showUsed,
}: {
  readonly reading: LimitReading;
  /** Limits without a row of their own, named in this row's details. */
  readonly others: readonly LimitReading[];
  readonly now: number;
  readonly accountLabel: string | undefined;
  readonly showUsed: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const { window, pool, weeklyMembers, displayed, pace, timeLeft, next, ahead, tone } = reading;
  const readAgo = useReadAgo(now);
  const uncountedNote = useUncountedNote();
  const hasReset = gt({ context: "a usage limit past its reset, with no new reading" })`Reset`;
  const accounts = pool?.members.length ?? 1;
  const from = pool && poolSources(pool);
  const sourceLabels = from
    ? [...from.hubs, ...(from.signedIn ? [gt`Signed-in accounts`] : [])]
    : [];
  const percentOf = (shown: LimitReading) =>
    shown.isPartial ? `~${shown.displayed}` : shown.displayed;
  const shownPercent = percentOf(reading);
  const share = (percent: number | string) =>
    showUsed ? gt`${{ used: percent }}% used` : gt`${{ left: percent }}% left`;
  const accountName = ({ account }: LimitPoolMember) => {
    const name = account.displayName ?? account.email;
    if (!name) return gt`Account`;
    return name.includes("@") ? gt`Account ${{ initials: accountInitials(name) }}` : name;
  };
  const resetsAt = "members" in window ? next?.member.window.resetsAt : window.resetsAt;
  const resetAt = resetsAt ? Date.parse(resetsAt) : Number.NaN;
  const reset =
    resetsAt && resetAt > now
      ? {
          duration: formatDuration(resetAt - now, m),
          time: formatUpcomingTimestamp(resetsAt, timestampFormat, now, undefined, m),
        }
      : null;
  const details = [
    accountLabel ?? null,
    reading.staleSince !== null ? readAgo(reading.staleSince) : null,
    pace && timeLeft !== null
      ? `${m(PACE_LABEL[pace])} · ${gt`${{ timeLeft }}% of the window left`}`
      : null,
    reset
      ? accounts > 1 && next
        ? gt`+${{ percent: next.restoresPercent }}% in ${{ duration: reset.duration }} · ${{ time: reset.time }}`
        : gt`Resets in ${{ duration: reset.duration }} · ${{ time: reset.time }}`
      : null,
    ...(weeklyMembers ?? []).map(
      (member) =>
        gt`${{ label: accountName(member) }}: ${{ value: share(usageLimitDisplayPercent(remainingPercent(member.window), showUsed)) }}`,
    ),
    uncountedNote(Math.max(reading.uncounted, ...others.map((other) => other.uncounted))),
    sourceLabels.length > 0 ? gt`From ${{ sources: sourceLabels.join(", ") }}` : null,
    ...others.map((other) => {
      const value = other.reset ? hasReset : share(percentOf(other));
      return gt`${{ label: other.window.label }}: ${{
        value:
          // The row's own date above covers a limit read with it.
          other.staleSince === null || other.staleSince === reading.staleSince
            ? value
            : `${value} · ${readAgo(other.staleSince)}`,
      }}`;
    }),
  ].filter((detail) => detail !== null);
  const title = reading.reset
    ? gt`${{ label: window.label }}: reset since the last reading`
    : showUsed
      ? accounts > 1
        ? gt`${{ label: window.label }}: ${{ used: shownPercent }}% used across ${{ accounts }} accounts`
        : gt`${{ label: window.label }}: ${{ used: shownPercent }}% used`
      : accounts > 1
        ? gt`${{ label: window.label }}: ${{ left: shownPercent }}% left across ${{ accounts }} accounts`
        : gt`${{ label: window.label }}: ${{ left: shownPercent }}% left`;
  return (
    <ThreadUsageRow
      icon={LIMIT_ICON[window.kind]}
      label={window.label}
      ariaLabel={[title, ...details].join(". ")}
      onOpenUsage={openUsageLimits}
      bar={
        <ThreadUsageBar
          fill={reading.reset ? 0 : displayed}
          tone={tone}
          faded={reading.staleSince !== null}
          mark={
            reading.reset || timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed)
          }
        />
      }
      value={
        <>
          {ahead ? (
            <TrendingUpIcon className={cn("size-3", limitValueColor(tone))} aria-hidden />
          ) : null}
          {reading.reset ? (
            <span className="text-muted-foreground">{hasReset}</span>
          ) : reading.staleSince !== null ? (
            <span className="text-muted-foreground">{share(shownPercent)}</span>
          ) : showUsed ? (
            <T>
              <span className={limitValueColor(tone)}>
                <Var>{shownPercent}</Var>%
              </span>{" "}
              <span className="text-muted-foreground">used</span>
            </T>
          ) : (
            <T>
              <span className={limitValueColor(tone)}>
                <Var>{shownPercent}</Var>%
              </span>{" "}
              <span className="text-muted-foreground">left</span>
            </T>
          )}
        </>
      }
      tooltip={
        <>
          <span className="text-foreground">{title}</span>
          {[...new Set(details)].map((detail) => (
            <span key={detail}>{detail}</span>
          ))}
          <span>{gt`Open usage`}</span>
        </>
      }
    />
  );
}

/** One label, hairline, and value row; the whole row opens the details tooltip. */
export function UsageRow({
  label,
  fill,
  tone,
  value,
  ariaValue = value,
  description = [],
  tooltip,
  muted = false,
}: {
  readonly label: string;
  /** Bar fill from 0 to 100. Null hides the bar. */
  readonly fill: number | null;
  readonly tone: UsageTone;
  readonly value: string;
  readonly ariaValue?: string;
  /** Tooltip details a screen reader reads after the value, as part of the row's name. */
  readonly description?: readonly string[];
  readonly tooltip: ReactNode;
  readonly muted?: boolean;
}) {
  const gt = useGT();
  // A description is only read on focus, so NVDA browse mode would skip these details.
  const rowProps = {
    "aria-label": [gt`${{ label }}: ${{ value: ariaValue }}`, ...description].join(". "),
    className:
      "cursor-default col-span-3 grid h-6 grid-cols-subgrid items-center rounded-lg px-2.5 outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]",
  };
  return (
    <Tooltip>
      <TooltipTrigger
        // Without a role, NVDA browse mode ignores the label and reads the visible text.
        render={<div role="img" tabIndex={0} {...rowProps} />}
      >
        <span className="max-w-28 truncate text-muted-foreground">{label}</span>
        {fill !== null ? (
          <span className="relative h-[3px] rounded-full bg-muted-foreground/30 dark:bg-muted-foreground/20 forced-colors:outline">
            {fill > 0 ? (
              <span
                className={cn(
                  "absolute inset-y-0 left-0 rounded-full",
                  "forced-colors:bg-[Highlight]",
                  tone === "error"
                    ? "bg-error"
                    : tone === "warning"
                      ? "bg-warning"
                      : muted
                        ? "bg-muted-foreground"
                        : "bg-foreground/80",
                )}
                style={{ width: `max(${fill}%, 6px)` }}
              />
            ) : null}
          </span>
        ) : null}
        <span
          className={cn(
            // Text-only rows span the bar column so they never widen the shared value column.
            "text-end font-medium whitespace-nowrap tabular-nums",
            fill === null && "col-span-2",
            tone === "error"
              ? "text-error-foreground"
              : tone === "warning"
                ? "text-warning-foreground"
                : fill === null
                  ? "text-muted-foreground"
                  : "text-foreground/80",
          )}
        >
          {value}
        </span>
      </TooltipTrigger>
      {/* Rows sit 8px inside the card; clear its edge instead of overlapping it. */}
      <TooltipPopup side="left" sideOffset={16} describesTrigger={description.length === 0}>
        <div className="flex flex-col gap-0.5">{tooltip}</div>
      </TooltipPopup>
    </Tooltip>
  );
}
