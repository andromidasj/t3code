import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { MessageCircleQuestionIcon } from "lucide-react";
import type { ReactNode } from "react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { textDirection } from "~/textDirection";
import { cn } from "~/lib/utils";

import { threadRequestKey, useThreadRequestCard } from "./inboxRequests";

/** Whether the row's place text gives way to what the thread waits for. */
export const isThreadWaiting = (thread: EnvironmentThreadShell) =>
  threadRequestKey(thread) !== null;

/**
 * What a waiting thread asks, on one line where its sidebar row names the machine. The machine's
 * name stays until the text is read.
 */
export function SidebarWaitingRequest(props: {
  readonly thread: EnvironmentThreadShell;
  readonly className: string;
  readonly machine: ReactNode;
}) {
  const text = useThreadRequestCard(props.thread)?.title ?? null;
  if (text === null) return props.machine;
  return (
    <SharedTooltipTrigger
      render={
        <span
          data-waiting-request
          className={cn("truncate text-secondary-label text-xs", props.className)}
          dir={textDirection(text)}
        />
      }
      side="top"
      label={text}
      className="max-w-96 break-words"
    >
      {text}
    </SharedTooltipTrigger>
  );
}

/** The same words in the row's hover card, which keyboard focus opens too. */
export function HoverCardWaitingRequest(props: { readonly thread: EnvironmentThreadShell }) {
  const text = useThreadRequestCard(props.thread)?.title ?? null;
  if (text === null) return null;
  return (
    <div className="flex min-w-0 items-start gap-2">
      <MessageCircleQuestionIcon
        aria-hidden
        className="mt-0.5 size-3 shrink-0 stroke-muted-foreground"
      />
      <div className="min-w-0 flex-1 wrap-break-word text-foreground/75" dir={textDirection(text)}>
        {text}
      </div>
    </div>
  );
}
