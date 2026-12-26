import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import type { ComponentProps } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { usePrimarySettings } from "~/hooks/useSettings";
import { formatDateTimeTimestamp, formatShortTimestamp } from "~/timestampFormat";

import type { BoardSentMessage } from "./boardSentAnswers";
import { useOpenSentAnswer } from "./useInbox";

/** A link in an ask's small gray lines: underlined, with the app's own focus ring. */
export const ASK_LINK_CLASS =
  "rounded-sm underline decoration-muted-foreground/40 underline-offset-2 outline-none hover:text-foreground hover:decoration-current focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** A link to a message a Board answer went out as: opens its chat with that message in view. */
export function SentAnswerLink({
  sent,
  onClick,
  ...props
}: { readonly sent: BoardSentMessage } & Omit<ComponentProps<"a">, "href" | "target">) {
  const openSentAnswer = useOpenSentAnswer();
  return (
    <Link
      {...props}
      to="/$environmentId/$threadId"
      params={{
        environmentId: EnvironmentId.make(sent.environmentId),
        threadId: ThreadId.make(sent.threadId),
      }}
      onClick={(event) => {
        onClick?.(event);
        // A modified click stays the link's own, as on any link.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        void openSentAnswer(sent);
      }}
      draggable={false}
    />
  );
}

/** "3:42 PM", with its date once that isn't today. */
export function SentTime(props: { readonly at: string }) {
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const today = new Date(`${useNowMinute()}:00.000Z`).toDateString();
  return (
    <time dateTime={props.at} className="tabular-nums">
      {new Date(props.at).toDateString() === today
        ? formatShortTimestamp(props.at, timestampFormat)
        : formatDateTimeTimestamp(props.at, timestampFormat)}
    </time>
  );
}
