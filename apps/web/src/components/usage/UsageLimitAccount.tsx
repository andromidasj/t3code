import {
  type collectLimitAccounts,
  displayLimitWindows,
  type LimitAccount,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
  type ResetCreditChoice,
} from "@t3tools/shared/usageLimits";
import { formatResetsIn, resetCreditChoices } from "@t3tools/shared/usageLimitsCopy";
import { useGT, useMessages, plural, part } from "gt-react";
import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { TicketIcon } from "lucide-react";
import { createContext, type ReactNode, type RefObject, use, useLayoutEffect } from "react";

import { useBroadcastModeEnabled } from "../../hooks/useBroadcastMode";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import {
  deriveProviderInstanceEntries,
  resolveProviderInstanceInitials,
  sortProviderInstanceEntries,
} from "../../providerInstances";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { Button } from "../ui/button";
import { PopoverCreateHandle, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { accountInitials } from "./accountInitials";
import { accountLabel, isNamed } from "./accountLabel";
import { useReadAgo } from "./limitNotes";
import { readingState } from "./limitReadings";
import { ResetCreditDialog, useResetCredit } from "./UsageLimits";

function accountHue(email: string): number {
  let hash = 0;
  for (let index = 0; index < email.length; index += 1) {
    hash = (hash * 31 + email.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % 360;
}

function AccountChip({ email }: { readonly email: string }) {
  const hue = accountHue(email);
  return (
    <span
      aria-hidden
      className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-3xs leading-none font-semibold"
      style={{ backgroundColor: `oklch(0.85 0.08 ${hue})`, color: `oklch(0.35 0.1 ${hue})` }}
    >
      {accountInitials(email)}
    </span>
  );
}

export type LimitPresentations = Parameters<typeof collectLimitAccounts>[0];

/** The model picker's initials for the instance that names this account. */
function pickerInitials(account: LimitAccount, presentations: LimitPresentations) {
  if (!account.namedBy) return undefined;
  const { environmentId, instanceId } = account.namedBy;
  const entries = sortProviderInstanceEntries(
    deriveProviderInstanceEntries(presentations.get(environmentId)?.serverConfig?.providers ?? []),
  );
  const entry = entries.find((candidate) => candidate.instanceId === instanceId);
  return entry && resolveProviderInstanceInitials(entry, entries);
}

function AccountAvatar({
  account,
  name,
  badgeText,
  className,
}: {
  readonly account: LimitAccount;
  readonly name: string;
  readonly badgeText: string | undefined;
  readonly className?: string;
}) {
  if (account.redeem) {
    return (
      <ProviderInstanceIcon
        driverKind={account.driver}
        displayName={name}
        accentColor={account.accentColor}
        showBadge={Boolean(account.displayName)}
        badgeText={badgeText}
        indicatorBackground="var(--popover)"
        className={cn("size-5", className)}
        iconClassName="size-4 text-foreground/80"
      />
    );
  }
  return account.email ? <AccountChip email={account.email} /> : null;
}

/**
 * Broadcast mode masks only the addresses it recognizes, so here none is written while it is on.
 * Undefined while it is off.
 */
function useHiddenEmail() {
  const gt = useGT();
  const broadcasting = useBroadcastModeEnabled();
  return broadcasting
    ? (email: string) => gt`Account ${{ initials: accountInitials(email) }}`
    : undefined;
}

function useAccountLabel(account: LimitAccount, beside: readonly LimitAccount[]) {
  return accountLabel(account, beside, useHiddenEmail());
}

export function AccountName({
  account,
  beside,
  className,
}: {
  readonly account: LimitAccount;
  /** The accounts listed with it, which its name must tell it from. */
  readonly beside: readonly LimitAccount[];
  readonly className?: string;
}) {
  const label = useAccountLabel(account, beside);
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
      {account.email && !isNamed(account) ? <AccountChip email={account.email} /> : null}
      <span dir="auto" className="min-w-0 wrap-anywhere">
        {label}
      </span>
    </span>
  );
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground tabular-nums">{children}</dd>
    </div>
  );
}

function SegmentPopover({
  account,
  badgeText,
  window,
  reset,
  now,
  redeem,
  onRedeem,
}: {
  readonly account: LimitAccount;
  readonly badgeText: string | undefined;
  readonly window: LimitPoolMember["window"];
  readonly reset: LimitPoolWindow["resets"][number] | undefined;
  readonly now: number;
  readonly redeem: ReturnType<typeof useResetCredit> | null;
  readonly onRedeem: (choice: ResetCreditChoice) => void;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const gt = useGT();
  const m = useMessages();
  const readAgo = useReadAgo(now);
  const hideEmail = useHiddenEmail();
  const name =
    account.displayName ?? providerClients.get(account.driver)?.label ?? String(account.driver);
  const shownName = hideEmail && name.includes("@") ? hideEmail(name) : name;
  const hiddenEmail = account.email && hideEmail?.(account.email);
  const state = readingState({ account, window }, now);
  const remaining = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const timeLeft = state === "reset" ? null : paceRemainingPercent(window, now);
  const resetsIn = formatResetsIn(window, now, m, "in");
  const where =
    account.environments.length > 0
      ? account.environments.map((environment) => environment.label).join(", ")
      : account.sourceLabel;
  const choices =
    redeem && account.redeem && account.limits.resetCredits?.availableCount
      ? resetCreditChoices(account.limits.resetCredits, account.redeem.input, now, true, m)
      : [];
  return (
    <div className="flex w-72 max-w-[calc(100vw-3rem)] flex-col gap-2.5 text-xs">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
          <AccountAvatar account={account} name={shownName} badgeText={badgeText} />
          <span dir="auto" className="truncate">
            {shownName}
          </span>
        </span>
        {hiddenEmail ? (
          hiddenEmail === shownName ? null : (
            <span className="text-muted-foreground">{hiddenEmail}</span>
          )
        ) : account.email ? (
          <RedactedSensitiveText
            value={account.email}
            ariaLabel={gt`Toggle account email visibility`}
            revealTooltip={gt`Click to reveal email`}
            hideTooltip={gt`Click to hide email`}
            className="w-fit"
          />
        ) : null}
      </div>
      <dl className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        {account.plan ? (
          <Row label={gt({ context: "subscription plan" })`Plan`}>{account.plan}</Row>
        ) : null}
        {where ? (
          <Row
            label={
              account.environments.length > 0
                ? gt`Signed in`
                : gt({ context: "signed in through a source" })`Via`
            }
          >
            {where}
          </Row>
        ) : null}
      </dl>
      <dl className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        <Row
          label={
            showUsed
              ? gt({ context: "consumed usage" })`Used`
              : gt({ context: "remaining usage" })`Left`
          }
        >
          {state === "reset" ? gt`Reset since the last reading` : `${displayed}%`}
          {state === "current" ? null : (
            <span className="block text-muted-foreground">
              {readAgo(Date.parse(account.limits.checkedAt))}
            </span>
          )}
        </Row>
        {window.resetsAt && state !== "reset" ? (
          <Row label={gt({ context: "when the usage window resets" })`Resets`}>
            {formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m)}
            {resetsIn ? ` · ${resetsIn}` : ""}
          </Row>
        ) : null}
        {timeLeft !== null ? (
          <Row label={gt`Even pace`}>
            {showUsed
              ? gt`${{ elapsed: usageLimitDisplayPercent(timeLeft, true) }}% used by now`
              : gt`${{ timeLeft }}% left by now`}
          </Row>
        ) : null}
        {reset && reset.restoresPercent > 0 && state !== "reset" ? (
          <Row label={gt({ context: "a reset credit restores part of the pool" })`Restores`}>
            {gt`+${{ percent: reset.restoresPercent }}% of pool`}
          </Row>
        ) : null}
      </dl>
      {choices.length > 0 && redeem ? (
        <div className="flex flex-col gap-1.5 border-t border-border/60 pt-2.5 text-muted-foreground">
          {choices.map((choice) => (
            <span key={choice.key} className="flex items-center gap-3">
              <span className="tabular-nums">{choice.summary}</span>
              {choice.availableCount > 0 ? (
                <Button
                  data-acts
                  size="xs"
                  variant="outline"
                  disabled={redeem.busyKey !== null || !redeem.canManageProviders}
                  className="ms-auto"
                  onClick={() => onRedeem(choice)}
                >
                  {redeem.busyKey === choice.key ? gt`Using…` : choice.actionLabel}
                </Button>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Every segment on the page shares one popover, so hovering or clicking another
 * segment moves it instead of opening a second one. The payload is the segment
 * it currently describes.
 */
export type SegmentPayload = Omit<
  Parameters<typeof SegmentPopover>[0],
  "now" | "onRedeem" | "badgeText"
>;
export const SegmentPopoverContext = createContext<ReturnType<
  typeof PopoverCreateHandle<SegmentPayload>
> | null>(null);

export function ActiveSegmentPopover({
  handle,
  actions,
  payload,
  pools,
  presentations,
  now,
}: {
  readonly handle: ReturnType<typeof PopoverCreateHandle<SegmentPayload>>;
  readonly actions: RefObject<PopoverPrimitive.Root.Actions | null>;
  readonly payload: SegmentPayload;
  readonly pools: readonly LimitPool[];
  readonly presentations: LimitPresentations;
  readonly now: number;
}) {
  const available = pools.some((pool) =>
    displayLimitWindows(pool).some((window) =>
      window.members.some(
        (member) =>
          member.account.key === payload.account.key &&
          member.window.id === payload.window.id &&
          member.window.kind === payload.window.kind &&
          Boolean(member.account.redeem) === Boolean(payload.redeem),
      ),
    ),
  );
  // The trigger is gone, so the popup has nothing to anchor to: an exit transition would
  // slide it to the viewport origin. Unmount it outright, which also clears Base UI's
  // active-trigger bookkeeping so the segment can open again when it comes back.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the popover handle and unmounts the Base UI popup before paint when its trigger is gone
  useLayoutEffect(() => {
    if (available) return;
    handle.close();
    actions.current?.unmount();
  }, [available, handle, actions]);
  return (
    // Beside its row, so the accounts above and below stay in reach.
    <PopoverPopup side="right" sideOffset={6}>
      <SegmentPopover
        {...payload}
        badgeText={pickerInitials(payload.account, presentations)}
        now={now}
        onRedeem={(choice) => {
          handle.close();
          payload.redeem?.confirm(choice);
        }}
      />
    </PopoverPopup>
  );
}

interface LimitTriggerProps {
  readonly account: LimitAccount;
  readonly beside: readonly LimitAccount[];
  readonly window: LimitPoolMember["window"];
  readonly reset: LimitPoolWindow["resets"][number] | undefined;
  readonly now: number;
  readonly className?: string;
  readonly children: ReactNode;
}

/** One account's limit, wherever it is drawn: it opens the shared popover, reset credits included. */
export function LimitTrigger(props: LimitTriggerProps) {
  return props.account.redeem ? (
    <RedeemableLimitTrigger {...props} redeemAt={props.account.redeem} />
  ) : (
    <LimitTriggerButton {...props} redeem={null} />
  );
}

/**
 * The confirm is a sibling of the popover, not a child: dialogs stack under
 * popovers, and the popover closes as the confirm opens.
 */
function RedeemableLimitTrigger({
  redeemAt,
  ...props
}: LimitTriggerProps & { readonly redeemAt: NonNullable<LimitAccount["redeem"]> }) {
  const redeem = useResetCredit(redeemAt.environmentId);
  const gt = useGT();
  return (
    <>
      <LimitTriggerButton {...props} redeem={redeem} />
      <ResetCreditDialog
        open={redeem.confirming}
        onOpenChange={redeem.setConfirming}
        choice={redeem.choice}
        onConfirm={() => void redeem.redeem()}
        disabled={!redeem.canManageProviders}
      />
      {/* The popover closed before the confirm, so progress and the outcome need a home outside it. */}
      {redeem.busyKey !== null || redeem.status ? (
        <span role="status" className="col-span-full px-2 text-xs text-muted-foreground">
          <AccountName
            account={props.account}
            beside={props.beside}
            className="font-medium text-foreground"
          />{" "}
          {redeem.busyKey !== null ? gt`Using reset credit…` : redeem.status}
        </span>
      ) : null}
    </>
  );
}

function LimitTriggerButton({
  account,
  beside,
  window,
  reset,
  redeem,
  now,
  className,
  children,
}: LimitTriggerProps & { readonly redeem: SegmentPayload["redeem"] }) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const popover = use(SegmentPopoverContext) ?? undefined;
  const gt = useGT();
  const m = useMessages();
  const readAgo = useReadAgo(now);
  const state = readingState({ account, window }, now);
  const remaining = remainingPercent(window);
  const timeLeft = state === "reset" ? null : paceRemainingPercent(window, now);
  const credits = account.limits.resetCredits?.availableCount ?? 0;
  const name = useAccountLabel(account, beside);
  const label = [
    state === "reset"
      ? gt`${{ name }}: reset since the last reading`
      : showUsed
        ? gt`${{ name }}: ${{ used: usageLimitDisplayPercent(remaining, true) }}% used`
        : gt`${{ name }}: ${{ remaining }}% left`,
    window.label,
    state === "current" ? null : readAgo(Date.parse(account.limits.checkedAt)),
    state === "reset" ? null : formatResetsIn(window, now, m),
    timeLeft === null ? null : gt`${{ timeLeft }}% of the window left`,
    credits
      ? gt`${plural(
          { count: credits },
          {
            one: part`${{ count: credits }} reset credit banked`,
            other: part`${{ count: credits }} reset credits banked`,
          },
        )}`
      : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <PopoverTrigger
      handle={popover}
      payload={{ account, window, reset, redeem }}
      openOnHover
      render={
        <button
          type="button"
          aria-label={label}
          className={cn(
            "min-w-0 cursor-pointer rounded-md text-start outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-[popup-open]:bg-muted/50",
            className,
          )}
        />
      }
    >
      {children}
    </PopoverTrigger>
  );
}

export function CreditCount({ account }: { readonly account: LimitAccount }) {
  const credits = account.limits.resetCredits?.availableCount ?? 0;
  return credits > 0 ? (
    <span aria-hidden className="inline-flex shrink-0 items-center gap-0.5 text-2xs font-medium">
      <TicketIcon className="size-3" />
      {credits}
    </span>
  ) : null;
}
