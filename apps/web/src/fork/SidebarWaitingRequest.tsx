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

/** A long question or command scrolls inside its popup, which stays open under the pointer. */
const WHOLE_TEXT_CLASS =
  "max-h-60 overflow-y-auto overscroll-contain whitespace-pre-wrap wrap-anywhere";

/**
 * What a waiting thread asks, on one line where its sidebar row names the machine. The machine's
 * name stays until the text is read.
 */
export function SidebarWaitingRequest(props: {
  readonly thread: EnvironmentThreadShell;
  readonly className: string;
  readonly machine: ReactNode;
}) {
  const card = useThreadRequestCard(props.thread);
  const text = card?.title ?? null;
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
      side="right"
      align="start"
      besideClosest="[data-sidebar-row]"
      label={<div className={WHOLE_TEXT_CLASS}>{card?.text ?? text}</div>}
      className="max-w-96"
    >
      {text}
    </SharedTooltipTrigger>
  );
}

/** All of it in the row's hover card, which keyboard focus opens too. */
export function HoverCardWaitingRequest(props: { readonly thread: EnvironmentThreadShell }) {
  const card = useThreadRequestCard(props.thread);
  const text = card?.text ?? card?.title ?? null;
  if (text === null) return null;
  return (
    <div className="flex min-w-0 items-start gap-2">
      <MessageCircleQuestionIcon
        aria-hidden
        className="mt-0.5 size-3 shrink-0 stroke-muted-foreground"
      />
      <div
        className={cn("min-w-0 flex-1 text-foreground/75", WHOLE_TEXT_CLASS)}
        dir={textDirection(text)}
      >
        {text}
      </div>
    </div>
  );
}
