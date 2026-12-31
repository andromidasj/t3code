import { HourglassIcon } from "lucide-react";
import { T, useGT, useMessages, Var } from "gt-react";

import { useClientSettings } from "~/hooks/useSettings";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { formatDayAwareTimestamp } from "~/timestampFormat";

import { parseDay, type ThreadWait, type ThreadWaits } from "./threadWaits.logic";

/** Whom it waits for and since when; the first gives way where the line is narrow. */
function WaitText(props: { readonly wait: ThreadWait; readonly wraps?: boolean }) {
  const { what, since } = props.wait;
  const messages = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const at = new Date(since).toISOString();
  const time = formatDayAwareTimestamp(at, timestampFormat, now, undefined, messages);
  const whatClass = props.wraps === true ? undefined : "min-w-0 truncate";
  return (
    <T context="who or what a thread waits for, then a time">
      <span className={whatClass}>
        <Var>{what}</Var>
      </span>
      <span className="shrink-0">
        , since <Var>{time}</Var>
      </span>
    </T>
  );
}

/** Whom or what a thread waits for, on one line where its sidebar row names the machine. */
export function SidebarThreadWait(props: {
  readonly waits: ThreadWaits;
  readonly className: string;
}) {
  const wait = props.waits.waits[0];
  return (
    <span
      data-thread-wait
      className={cn("flex text-secondary-label text-xs", props.className)}
      dir={textDirection(wait.what)}
    >
      <WaitText wait={wait} />
    </span>
  );
}

/** All it waits for in the row's hover card, each with the day to check on it. */
export function HoverCardThreadWaits(props: { readonly waits: ThreadWaits }) {
  const gt = useGT();
  const format = new Intl.DateTimeFormat(useFormattingLocale(), {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  return props.waits.waits.map((wait) => {
    const day = parseDay(wait.checkBy);
    return (
      <div key={wait.id} className="flex min-w-0 items-start gap-2">
        <HourglassIcon aria-hidden className="mt-0.5 size-3 shrink-0 stroke-muted-foreground" />
        <div
          className="min-w-0 flex-1 wrap-anywhere text-foreground/75"
          dir={textDirection(wait.what)}
        >
          <WaitText wait={wait} wraps />
          {day === null ? null : (
            <div className="text-muted-foreground">
              {gt`Check by ${{ day: format.format(day) }}`}
            </div>
          )}
        </div>
      </div>
    );
  });
}
