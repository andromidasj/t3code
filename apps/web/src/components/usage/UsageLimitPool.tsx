import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import { forecastLimits, type LimitForecast, type UsageSpan } from "@t3tools/shared/limitForecast";
import {
  displayLimitWindows,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import {
  cursorUsageWindowDetails,
  formatDuration,
  formatResetsIn,
} from "@t3tools/shared/usageLimitsCopy";
import { useGT, useLocale, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { LIMIT_LOOK_BACK, type LimitHistoryOf } from "../../state/limitHistory";
import { UsageMeter } from "../chat/UsageMeter";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import {
  blockedUntil,
  isScopedLimit,
  limitFamilies,
  mainWindow,
  readingState,
  readLately,
  readPool,
} from "./limitReadings";
import { useFutureUsageLabels } from "./UsageLimitControls";
import { useReadAgo, useUncountedNote } from "./limitNotes";
import { AccountName, CreditCount, LimitTrigger } from "./UsageLimitAccount";
import { formatRate, UsageLimitChart, useMomentFormat } from "./UsageLimitChart";
import { barColor } from "./UsageLimits";
import { USAGE_GRID } from "./usageLayout";
import { simpleLimitsView, type UsageLimitsView } from "./usagePagePreferences";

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

interface PoolProps {
  readonly pool: LimitPool;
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
function forecastWindow(
  window: LimitPoolWindow,
  { usage, historyOf, now, unread, hubUnread }: Omit<PoolProps, "pool">,
  view: UsageLimitsView,
) {
  const { read, uncounted, staleSince } = readPool(window, now);
  if (read.length === 0) return null;
  const since = now - LIMIT_LOOK_BACK[window.kind];
  const until = now + LOOK_AHEAD[window.kind];
  const forecast = forecastLimits({
    accounts: read.map(({ account, window }) => {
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
    }),
    usage,
    now,
    since,
    until,
    burnHours: view.burnHours,
    factor: FACTOR[view.future],
  });
  return {
    since,
    until,
    forecast,
    accounts: read.map(({ account }) => account),
    uncounted: uncounted + unread,
    isPartial: hubUnread || uncounted + unread > 0,
    staleSince,
  };
}

function useWindowLabel(pool: LimitPool) {
  const m = useMessages();
  return (window: LimitPoolWindow) =>
    pool.driver === "cursor"
      ? (cursorUsageWindowDetails(window.id, pool, m)?.label ?? window.label)
      : window.label;
}

function Figure({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-end text-sm font-medium text-foreground tabular-nums">{children}</dd>
    </div>
  );
}

function Figures({
  forecast,
  isPartial,
  until,
  now,
  view,
}: {
  readonly forecast: LimitForecast;
  /** Whether it leaves out accounts not read lately, which may have plenty. */
  readonly isPartial: boolean;
  readonly until: number;
  readonly now: number;
  readonly view: UsageLimitsView;
}) {
  const gt = useGT();
  const locale = useLocale();
  const formatMoment = useMomentFormat(now);
  const futures = useFutureUsageLabels();
  const { emptyAt, nextReset, burnPerHour, burnIsEstimate } = forecast;
  const tooEarly = gt`Too early to tell`;
  const isEmpty = emptyAt !== null && emptyAt <= now;
  return (
    <dl className="flex flex-col divide-y divide-border/60 @4xl/usage-page:mt-auto @4xl/usage-page:mb-3">
      {isEmpty && !isPartial ? (
        <Figure label={gt`Runs out`}>
          <span className="text-warning-foreground">{gt`Now`}</span>
        </Figure>
      ) : (
        <Figure label={gt`Runs out (estimate)`}>
          {emptyAt !== null && !isEmpty ? (
            <span className="text-warning-foreground">{formatMoment(emptyAt)}</span>
          ) : isEmpty || burnPerHour === null ? (
            tooEarly
          ) : burnPerHour === 0 || view.future === "none" ? (
            gt`Not at this rate`
          ) : (
            gt`Not by ${{ moment: formatMoment(until, until - now > DAY) }}`
          )}
        </Figure>
      )}
      {nextReset ? <Figure label={gt`Next reset`}>{formatMoment(nextReset.at)}</Figure> : null}
      {nextReset && nextReset.restores >= 1 ? (
        <Figure label={gt`It restores (estimate)`}>+{Math.round(nextReset.restores)}%</Figure>
      ) : null}
      <Figure
        label={
          burnIsEstimate
            ? gt`Burn rate, last ${{ hours: view.burnHours }}h (estimate)`
            : gt`Burn rate, last ${{ hours: view.burnHours }}h`
        }
      >
        {burnPerHour === null ? tooEarly : gt`${{ rate: formatRate(burnPerHour, locale) }}%/h`}
      </Figure>
      {view.future === "same" ? null : (
        <Figure label={gt`Future usage`}>{futures[view.future]}</Figure>
      )}
    </dl>
  );
}

/** One account's limits beside each other, each opening its details. */
function AccountMeters({
  pool,
  row,
  now,
  plain = false,
}: {
  readonly pool: LimitPool;
  readonly row: number;
  readonly now: number;
  /** Says what each figure is, for readers who do not know the page. */
  readonly plain?: boolean;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const gt = useGT();
  const m = useMessages();
  const readAgo = useReadAgo(now);
  const labelFor = useWindowLabel(pool);
  const windows = displayLimitWindows(pool);
  const account = pool.accounts[row]!;
  const color = normalizeProviderAccentColor(account.accentColor) ?? barColor(pool.driver);
  return (
    // A lone limit leaves room beside it for its popover.
    <div
      className={cn(
        "-mx-2 grid gap-x-4",
        plain
          ? "grid-cols-[repeat(auto-fit,minmax(min(14rem,100%),1fr))]"
          : "grid-cols-[repeat(auto-fit,minmax(min(10rem,100%),1fr))]",
        // Four in two rows of two, rather than three and one.
        plain && windows.length === 4
          ? "grid-cols-[repeat(auto-fit,minmax(min(18rem,100%),1fr))]"
          : null,
        windows.length === 1 && "max-w-md",
      )}
    >
      {windows.map((window) => {
        const member = window.members.find((entry) => entry.account.key === account.key);
        if (!member) {
          return (
            <span key={window.id} className="px-2 py-1.5 text-xs text-muted-foreground">
              {window.kind === "monthly" && account.limits.zeroSpendCap
                ? `${labelFor(window)} · ${gt`$0 cap`}`
                : null}
            </span>
          );
        }
        const state = readingState(member, now);
        const remaining = remainingPercent(member.window);
        // Its share of the pool as the total above counts it.
        const reset = readPool(window, now).window.resets.find(
          (entry) => entry.member.account.key === account.key,
        );
        const evenPace = state === "reset" ? null : paceRemainingPercent(member.window, now);
        return (
          <LimitTrigger
            key={`${window.kind}:${window.id}`}
            account={account}
            beside={pool.accounts}
            window={member.window}
            reset={reset}
            now={now}
            className="flex flex-col gap-2 px-2 py-2 text-xs tabular-nums"
          >
            <span className="flex items-baseline justify-between gap-2 text-muted-foreground">
              <span className="flex min-w-0 gap-1">
                <span className="truncate">{labelFor(window)}</span>
                {state === "reset" ? (
                  <span className="shrink-0">
                    {gt({ context: "a usage limit past its reset, with no new reading" })`Reset`}
                  </span>
                ) : (
                  <span className="shrink-0">
                    <span
                      className={cn(
                        "font-medium",
                        state === "stale"
                          ? null
                          : remaining === 0
                            ? "text-destructive-foreground"
                            : "text-foreground",
                      )}
                    >
                      {usageLimitDisplayPercent(remaining, showUsed)}%
                    </span>
                    {plain ? ` ${showUsed ? gt`used` : gt`left`}` : null}
                  </span>
                )}
              </span>
              <span className="shrink-0">
                {state !== "current"
                  ? readAgo(Date.parse(account.limits.checkedAt))
                  : plain
                    ? formatResetsIn(member.window, now, m)
                    : reset
                      ? formatDuration(reset.at - now, m)
                      : null}
              </span>
            </span>
            <span
              className={cn("relative h-2.5 rounded-xs", state === "stale" && "opacity-50")}
              style={{ color }}
            >
              <UsageMeter
                fill={state === "reset" ? 0 : usageLimitDisplayPercent(remaining, showUsed)}
                mark={evenPace === null ? null : usageLimitDisplayPercent(evenPace, showUsed)}
                track
              />
            </span>
          </LimitTrigger>
        );
      })}
    </div>
  );
}

function AccountRows({
  pool,
  name,
  now,
}: {
  readonly pool: LimitPool;
  readonly name: string;
  readonly now: number;
}) {
  const gt = useGT();
  return (
    <div className="col-span-full flex flex-col gap-2">
      {pool.accounts.map((account, row) => (
        <div key={account.key} className={cn(USAGE_GRID, "items-center gap-y-0")}>
          <span className="flex min-w-0 items-center gap-2 text-sm text-foreground">
            {/* A lone account often has its provider's name, which already stands above. */}
            {pool.accounts.length === 1 &&
            (account.displayName === null || account.displayName === name) ? (
              gt`Limits`
            ) : (
              <AccountName account={account} beside={pool.accounts} />
            )}
            <CreditCount account={account} />
          </span>
          <AccountMeters pool={pool} row={row} now={now} />
        </div>
      ))}
    </div>
  );
}

/** The one thing worth knowing about a provider's limits, in a sentence. */
function LimitVerdict({ pool, view, ...source }: PoolProps & { readonly view: UsageLimitsView }) {
  const { now, unread, hubUnread } = source;
  const gt = useGT();
  const formatMoment = useMomentFormat(now);
  const readAgo = useReadAgo(now);
  const labelFor = useWindowLabel(pool);
  const recent = readLately(pool, now);
  const blocked = blockedUntil(recent, now);
  if (blocked !== null) {
    return hubUnread || unread > 0 || recent.accounts.length < pool.accounts.length ? (
      gt`Used up on every account read lately`
    ) : (
      <span className="text-destructive-foreground">
        {Number.isFinite(blocked)
          ? gt`Used up, back ${{ moment: formatMoment(blocked) }}`
          : gt`Used up`}
      </span>
    );
  }
  const mains = limitFamilies(pool).flatMap((family) => mainWindow(family, view.window) ?? []);
  const forecasts = mains.flatMap((main) => {
    const found = forecastWindow(main, source, view);
    return found
      ? [{ main, staleSince: found.staleSince, isPartial: found.isPartial, ...found.forecast }]
      : [];
  });
  const staleSince = forecasts.flatMap((entry) => entry.staleSince ?? []);
  if (staleSince.length > 0) return readAgo(Math.min(...staleSince));
  if (forecasts.length === 0) return mains.length > 0 ? gt`Reset since the last reading` : null;
  const first = forecasts
    .filter(({ emptyAt }) => emptyAt !== null)
    .sort((left, right) => left.emptyAt! - right.emptyAt!)[0];
  if (first) {
    const isEmpty = first.emptyAt! <= now;
    // Named unless it speaks for the provider: another allowance may be fine, and some accounts
    // have limits of another kind.
    const limit = labelFor(first.main);
    const isWhole =
      mains.length === 1 &&
      !isScopedLimit(first.main) &&
      first.main.members.length === pool.accounts.length;
    if (isEmpty && first.isPartial) {
      return gt`${{ limit }}: used up on every account read lately`;
    }
    return (
      <span className="text-warning-foreground">
        {isEmpty
          ? gt`${{ limit }}: used up`
          : isWhole
            ? gt`Estimate: runs out ${{ moment: formatMoment(first.emptyAt!) }} at this pace`
            : gt`Estimate: ${{ limit }} runs out ${{ moment: formatMoment(first.emptyAt!) }} at this pace`}
      </span>
    );
  }
  return forecasts.every(({ burnPerHour }) => burnPerHour !== null) &&
    forecasts.some(({ burnPerHour }) => burnPerHour! > 0)
    ? gt`Estimate: enough at this pace`
    : null;
}

/** A provider's limits without its chart: whether they last, and what each account has left. */
export function SimpleLimitPool({
  pool,
  view,
  aside,
  ...source
}: PoolProps & { readonly view: UsageLimitsView; readonly aside?: ReactNode }) {
  const simple = simpleLimitsView(view);
  const name = providerClients.get(pool.driver)?.label ?? String(pool.driver);
  const isLone = pool.accounts.length === 1;
  const main = mainWindow(pool, simple.window);
  const reading = main && readPool(main, source.now);
  const uncountedNote = useUncountedNote()(
    source.unread + (reading?.read.length ? reading.uncounted : 0),
  );
  return (
    <section
      aria-label={name}
      className={cn(USAGE_GRID, "py-5 not-first:border-t not-first:border-border/60 first:pt-0")}
    >
      <div className="flex min-w-0 items-start gap-2 py-1">
        <ProviderInstanceIcon
          driverKind={pool.driver}
          displayName={name}
          iconClassName="mt-0.5 size-4"
        />
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="flex min-w-0 items-center gap-2 text-sm font-medium text-foreground">
            <span className="truncate">{name}</span>
            {isLone ? <CreditCount account={pool.accounts[0]!} /> : null}
            {aside}
          </h2>
          <p className="min-h-4 text-xs text-muted-foreground tabular-nums">
            <LimitVerdict pool={pool} view={simple} {...source} />
          </p>
          {uncountedNote === null ? null : (
            <p className="text-xs text-muted-foreground">{uncountedNote}</p>
          )}
        </div>
      </div>
      <div className={cn("flex min-w-0 flex-col gap-3", !isLone && "pt-1")}>
        {pool.accounts.map((account, row) => (
          <div key={account.key} className="flex min-w-0 flex-col">
            {isLone ? null : (
              <span className="flex min-w-0 items-center gap-2 text-sm text-foreground">
                <AccountName account={account} beside={pool.accounts} />
                <CreditCount account={account} />
              </span>
            )}
            <AccountMeters pool={pool} row={row} now={source.now} plain />
          </div>
        ))}
      </div>
    </section>
  );
}

/** One allowance of a provider: the pool's total, its past and forecast, then every account. */
export function UsageLimitPool({
  pool,
  view,
  aside,
  ...source
}: PoolProps & { readonly view: UsageLimitsView; readonly aside?: ReactNode }) {
  const { now } = source;
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const gt = useGT();
  const readAgo = useReadAgo(now);
  const labelFor = useWindowLabel(pool);
  const uncountedNote = useUncountedNote();
  const name = providerClients.get(pool.driver)?.label ?? String(pool.driver);
  const main = mainWindow(pool, view.window);
  if (!main) return null;
  const found = forecastWindow(main, source, view);
  const staleSince = found?.staleSince ?? null;
  // An old reading is dated and left at that: a forecast from it would speak for now.
  const current = staleSince === null ? found : null;
  const note = uncountedNote(found?.uncounted ?? source.unread);
  const label = labelFor(main);
  const left: Record<LimitPoolWindow["kind"], string> = {
    session: gt`left this session`,
    weekly: gt`left this week`,
    monthly: gt`left this month`,
    other: gt`left`,
  };
  const used: Record<LimitPoolWindow["kind"], string> = {
    session: gt`used this session`,
    weekly: gt`used this week`,
    monthly: gt`used this month`,
    other: gt`used`,
  };
  return (
    <section
      aria-label={gt`${{ provider: name }}, ${{ limit: label }}`}
      className={cn(USAGE_GRID, "gap-y-8 not-first:border-t not-first:pt-8")}
    >
      <div className="flex min-w-0 flex-col gap-4">
        {/* Raised by its line's empty top, as on the other tabs. */}
        <div className="-mt-1 flex flex-col gap-1">
          <p
            className={cn(
              "text-4xl leading-none font-semibold tabular-nums",
              found && staleSince === null ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {found
              ? `${Math.round(showUsed ? found.forecast.capacity - found.forecast.current : found.forecast.current)}%`
              : gt({ context: "a usage limit past its reset, with no new reading" })`Reset`}
          </p>
          <div className="flex min-h-5 flex-wrap items-center gap-x-2 text-xs text-muted-foreground tabular-nums">
            <h2 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
              <ProviderInstanceIcon
                driverKind={pool.driver}
                displayName={name}
                iconClassName="size-4"
              />
              {name}
            </h2>
            {found ? (
              <span>
                {found.accounts.length > 1
                  ? `${gt`of ${{ capacity: found.forecast.capacity }}%`} `
                  : null}
                {showUsed ? used[main.kind] : left[main.kind]}
              </span>
            ) : null}
            {aside}
          </div>
          {staleSince === null ? null : (
            <p className="text-xs text-warning-foreground">{readAgo(staleSince)}</p>
          )}
          {note === null ? null : <p className="text-xs text-muted-foreground">{note}</p>}
        </div>
        {current ? (
          <Figures
            forecast={current.forecast}
            isPartial={current.isPartial}
            until={current.until}
            now={now}
            view={view}
          />
        ) : null}
      </div>
      {/* Moved into the gap so the plot, not its axis labels, starts on the shared line. */}
      <div className="min-w-0 @4xl/usage-page:-ms-14">
        {/* As tall as the row above the other tabs' chart, so the plot starts where theirs does. */}
        <p className="ms-14 mb-4 flex min-h-8 items-center text-xs text-muted-foreground">
          {current === null
            ? gt`No forecast until this limit is read again`
            : view.chart === "rate"
              ? gt`${{ limit: label }} limit, how fast it drains`
              : showUsed
                ? gt`${{ limit: label }} limit, used over time`
                : gt`${{ limit: label }} limit, left over time`}
        </p>
        {current ? (
          <UsageLimitChart
            forecast={current.forecast}
            accounts={current.accounts}
            isPartial={current.isPartial}
            chart={view.chart}
            showUsed={showUsed}
            color={barColor(pool.driver)}
            choice={JSON.stringify([view, showUsed, main.id])}
            now={now}
            since={current.since}
            until={current.until}
          />
        ) : null}
      </div>
      <AccountRows pool={pool} name={name} now={now} />
    </section>
  );
}
