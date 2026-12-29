import { T, useGT, plural, part } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useEffect } from "react";

import { cn } from "~/lib/utils";

import { endMoment, useInboxMomentStore } from "./threadsInboxAdvance";

const SHOWN_MS = { sending: 20_000, sent: 1_100, clear: 3_200 };

/** Over the composer for a moment: the answer on its way, its tick, or that nothing else waits. */
export function InboxMomentChip() {
  const gt = useGT();
  const moment = useInboxMomentStore((state) => state.moment);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer takes the chip away
  useEffect(() => {
    if (moment === null) return;
    const timer = setTimeout(() => endMoment(moment.id), SHOWN_MS[moment.kind]);
    return () => clearTimeout(timer);
  }, [moment]);
  const done = moment !== null && moment.kind !== "sending";
  return (
    <div
      role="status"
      className="pointer-events-none absolute inset-x-0 bottom-full z-20 flex justify-center pb-2"
    >
      {moment === null ? null : (
        <span
          key={moment.id}
          data-testid="inbox-moment"
          data-moment={moment.kind}
          className={cn(
            "flex items-center gap-2 rounded-full border bg-popover px-3 py-1.5 font-medium text-sm shadow-md",
            done && "inbox-moment",
          )}
        >
          {done ? (
            <span className="inbox-moment-tick flex size-5 items-center justify-center rounded-full bg-success/16 text-success-foreground">
              <CheckIcon aria-hidden strokeWidth={3} className="size-3.5" />
            </span>
          ) : null}
          {moment.kind === "sending" ? (
            <T>Sending…</T>
          ) : moment.kind === "sent" ? (
            <T context="an answer was sent">Sent</T>
          ) : moment.skipped > 0 ? (
            gt`${plural(
              { count: moment.skipped },
              {
                one: part`Nothing else needs you, except ${{ count: moment.skipped }} thread you skipped`,
                other: part`Nothing else needs you, except ${{ count: moment.skipped }} threads you skipped`,
              },
            )}`
          ) : (
            <T context="no thread needs the user any more">All clear</T>
          )}
        </span>
      )}
    </div>
  );
}
