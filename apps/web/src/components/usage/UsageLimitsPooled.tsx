import {
  CHATGPT_USAGE_URL,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  hasUnreadHub,
  type LimitPool,
  paceRemainingPercent,
  remainingPercent,
  unreadLimitAccounts,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  formatResetsIn,
} from "@t3tools/shared/usageLimitsCopy";
import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { T, useGT, useMessages } from "gt-react";
import { AlertTriangleIcon, ExternalLinkIcon, InfoIcon } from "lucide-react";
import { useRef, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { ensureLocalApi } from "../../localApi";
import type { LimitHistoryOf } from "../../state/limitHistory";
import { UsageMeter } from "../chat/UsageMeter";
import { OpenAI } from "../Icons";
import { Alert, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { Popover, PopoverCreateHandle, PopoverPopup, PopoverTrigger } from "../ui/popover";
import {
  ActiveSegmentPopover,
  type LimitPresentations,
  SegmentPopoverContext,
  type SegmentPayload,
} from "./UsageLimitAccount";
import { useReadAgo } from "./limitNotes";
import { limitFamilies, staleReadAt } from "./limitReadings";
import { SimpleLimitPool, UsageLimitPool } from "./UsageLimitPool";
import { DEFAULT_LIMITS_VIEW, type UsageLimitsView } from "./usagePagePreferences";
import type { LimitUsage } from "./useLimitUsage";

type ExternalUsageLink = ReturnType<typeof collectExternalUsageLinks>[number];

function ExternalUsageMessage({ link }: { readonly link: ExternalUsageLink }) {
  return link.url === CHATGPT_USAGE_URL ? (
    <T>
      T3 Code cannot show limits for ChatGPT connections. View your usage in ChatGPT, or use a Codex
      CLI subscription login to see limits here.
    </T>
  ) : (
    (link.message ?? null)
  );
}

function ManageUsageButton({ link }: { readonly link: ExternalUsageLink }) {
  const gt = useGT();
  return (
    <Button
      variant="ghost-muted"
      size="xs"
      onClick={() => void ensureLocalApi().shell.openExternal(link.url)}
    >
      {gt`Manage usage`}
      <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
    </Button>
  );
}

/** A provider that already has limit bars keeps its external usage note behind an info button. */
function ExternalUsageInfo({ link }: { readonly link: ExternalUsageLink }) {
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        render={<Button size="icon-micro" variant="ghost-muted" aria-label={link.label} />}
      >
        <InfoIcon className="size-3.5" />
      </PopoverTrigger>
      <PopoverPopup
        side="bottom"
        align="start"
        width="md"
        padding="compact"
        aria-label={link.label}
      >
        <div className="flex flex-col items-start gap-1.5 text-xs">
          <p className="text-foreground">
            <ExternalUsageMessage link={link} />
          </p>
          <p className="break-words text-muted-foreground">{link.accounts.join(", ")}</p>
          <span className="-ms-2">
            <ManageUsageButton link={link} />
          </span>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

const NO_USAGE: LimitUsage = new Map();
const NO_HISTORY: LimitHistoryOf = () => [];

export function UsageLimitsPooled({
  presentations,
  now,
  usage = null,
  historyOf = NO_HISTORY,
  view = DEFAULT_LIMITS_VIEW,
  simple = false,
}: {
  readonly presentations: LimitPresentations;
  readonly now: number;
  /** Fills in the time before the first reading. Null when readings cover the whole view. */
  readonly usage?: LimitUsage | null;
  readonly historyOf?: LimitHistoryOf;
  readonly view?: UsageLimitsView;
  /** What is left in a sentence and meters, without charts. */
  readonly simple?: boolean;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const gt = useGT();
  const m = useMessages();
  const readAgo = useReadAgo(now);
  const [segmentPopover] = useState(() => PopoverCreateHandle<SegmentPayload>());
  const segmentPopoverActions = useRef<PopoverPrimitive.Root.Actions | null>(null);
  const pools = collectLimitPools(collectLimitAccounts(presentations), now).filter(
    ({ windows }) => windows.length > 0,
  );
  const unread = unreadLimitAccounts(presentations);
  const hubUnread = hasUnreadHub(presentations);
  const quotaSources = collectHttpQuotaSources(presentations);
  const notices = collectLimitNotices(presentations, m);
  const externalLinks = collectExternalUsageLinks(presentations, m);
  const unplacedLinks = externalLinks.filter(
    (link) => !pools.some((pool) => pool.driver === link.driver),
  );
  const asideOf = (pool: LimitPool) =>
    externalLinks
      .filter((link) => link.driver === pool.driver)
      .map((link) => <ExternalUsageInfo key={`${link.driver}:${link.url}`} link={link} />);
  return (
    <div className={cn("flex flex-col", simple ? "gap-6" : "gap-10")}>
      {pools.length === 0 &&
      notices.length === 0 &&
      externalLinks.length === 0 &&
      quotaSources.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>No provider on the selected environments reports subscription limits.</T>
        </p>
      ) : null}
      <SegmentPopoverContext value={segmentPopover}>
        {simple ? (
          pools.length > 0 && (
            <div className="flex flex-col">
              {pools.map((pool) => (
                <SimpleLimitPool
                  key={pool.driver}
                  pool={pool}
                  view={view}
                  usage={(usage ?? NO_USAGE).get(pool.driver) ?? []}
                  historyOf={historyOf}
                  now={now}
                  unread={unread.get(pool.driver) ?? 0}
                  hubUnread={hubUnread}
                  aside={asideOf(pool)}
                />
              ))}
            </div>
          )
        ) : pools.length > 0 ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-8">
              {pools.flatMap((pool) =>
                limitFamilies(pool).map((family, index) => (
                  <UsageLimitPool
                    key={`${pool.driver}:${family.windows[0]!.id}`}
                    pool={family}
                    view={view}
                    usage={(usage ?? NO_USAGE).get(pool.driver) ?? []}
                    historyOf={historyOf}
                    now={now}
                    unread={unread.get(pool.driver) ?? 0}
                    hubUnread={hubUnread}
                    aside={index === 0 ? asideOf(pool) : null}
                  />
                )),
              )}
            </div>
            {usage ? (
              <p className="text-xs text-muted-foreground">
                <T>
                  Providers only report what is left now. Faded lines are estimated from your recent
                  activity, until enough readings are recorded here.
                </T>
              </p>
            ) : null}
          </div>
        ) : null}
      </SegmentPopoverContext>
      <Popover handle={segmentPopover} actionsRef={segmentPopoverActions}>
        {({ payload }) =>
          payload ? (
            <ActiveSegmentPopover
              handle={segmentPopover}
              actions={segmentPopoverActions}
              payload={payload}
              pools={pools}
              presentations={presentations}
              now={now}
            />
          ) : null
        }
      </Popover>
      {quotaSources.map((source) => (
        <section key={source.key} className="space-y-3 rounded-xl border p-4">
          <h2 className="text-sm font-medium">{source.label}</h2>
          {source.quotaAccounts?.map((account) => (
            <div key={account.id} className="space-y-1">
              <h3 className="text-sm font-medium">{account.label}</h3>
              {account.windows.map((window) => {
                const remaining = remainingPercent(window);
                const hasReset = Date.parse(window.resetsAt ?? "") <= now;
                const staleSince = hasReset ? null : staleReadAt(source.checkedAt, now);
                const detail = hasReset
                  ? null
                  : staleSince === null
                    ? formatResetsIn(window, now, m)
                    : readAgo(staleSince);
                const evenPace = hasReset ? null : paceRemainingPercent(window, now);
                return (
                  <div
                    key={window.id}
                    className="grid gap-y-1.5 py-1 text-sm text-muted-foreground"
                  >
                    <div className="flex justify-between gap-3">
                      <span>{window.label}</span>
                      <span>
                        {hasReset
                          ? gt`Reset since the last reading`
                          : showUsed
                            ? gt`${{ used: usageLimitDisplayPercent(remaining, true) }}% used`
                            : gt`${{ remaining }}% left`}
                        {detail ? ` · ${detail}` : ""}
                      </span>
                    </div>
                    <span
                      aria-hidden
                      className={cn(
                        "relative h-2.5 rounded-xs",
                        staleSince !== null && "opacity-50",
                      )}
                    >
                      <UsageMeter
                        fill={hasReset ? 0 : usageLimitDisplayPercent(remaining, showUsed)}
                        mark={
                          evenPace === null ? null : usageLimitDisplayPercent(evenPace, showUsed)
                        }
                        track
                      />
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </section>
      ))}
      {unplacedLinks.map((link) => (
        <section
          key={`${link.driver}:${link.url}`}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {link.url === CHATGPT_USAGE_URL ? (
              <OpenAI className="size-5 shrink-0" aria-hidden="true" />
            ) : null}
            <div className="min-w-0 space-y-1">
              <h2 className="text-sm font-medium">{link.label}</h2>
              <p className="text-xs break-words text-muted-foreground">
                {link.accounts.join(", ")}
              </p>
              <p className="max-w-xl text-xs text-muted-foreground empty:hidden">
                <ExternalUsageMessage link={link} />
              </p>
            </div>
          </div>
          <ManageUsageButton link={link} />
        </section>
      ))}
      <LimitNotices notices={notices} />
    </div>
  );
}

function LimitNotices({ notices }: { readonly notices: readonly string[] }) {
  if (notices.length === 0) return null;
  return (
    <Alert variant="warning" controlAlignment="first-line">
      <AlertTriangleIcon />
      {notices.map((notice) => (
        <AlertTitle key={notice} className="break-words">
          {notice}
        </AlertTitle>
      ))}
    </Alert>
  );
}
