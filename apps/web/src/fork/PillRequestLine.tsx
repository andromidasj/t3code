import { useGT } from "gt-react";
import {
  KeyRoundIcon,
  LinkIcon,
  MessageCircleQuestionIcon,
  MessageSquareIcon,
  MonitorUpIcon,
  ShieldIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { WorkLogButton } from "~/components/chat/WorkLog";

import type { InboxRequestKind, RequestCardItem } from "./inbox.logic";
import { useInboxRequestLabels } from "./InboxRequestBar";
import { usePillRequest } from "./statusPill";

export type RequestCardKind = InboxRequestKind | "handoff" | "feedback";

export const REQUEST_ICON: Readonly<Record<RequestCardKind, ReactNode>> = {
  secret: <KeyRoundIcon />,
  link: <LinkIcon />,
  approval: <ShieldIcon />,
  question: <MessageCircleQuestionIcon />,
  plan: null,
  action: null,
  handoff: <MonitorUpIcon />,
  feedback: <MessageSquareIcon />,
};

export function useRequestLabels(): Readonly<Record<RequestCardKind, string>> {
  const gt = useGT();
  return {
    ...useInboxRequestLabels(),
    handoff: gt({ context: "a thread waiting on the user to move it" })`Asking to move this thread`,
    feedback: gt({
      context: "a thread waiting on the user to send its report",
    })`Asking to send feedback`,
  };
}

export const CARD_KIND = {
  secret_request: "secret",
  link_request: "link",
  handoff_request: "handoff",
  feedback_request: "feedback",
} as const satisfies Record<RequestCardItem["type"], RequestCardKind>;

export const firstLine = (text: string | null | undefined): string | null =>
  text?.trim().split("\n")[0]?.trim() || null;

/** What a request card asks, for the pill's folded line and the chat's. */
export function requestCardDetail(item: RequestCardItem): string | null {
  switch (item.type) {
    case "secret_request":
      return item.label;
    case "link_request":
      return item.label ?? item.url ?? null;
    case "handoff_request":
    case "feedback_request":
      return null;
  }
}

/** Where a request came in, while the pill has its controls; pressing it goes to them. */
export function PillRequestLine(props: {
  readonly kind: RequestCardKind;
  readonly requestId: string;
  readonly detail: string | null | undefined;
  readonly onOpen: () => void;
}) {
  const labels = useRequestLabels();
  const detail = firstLine(props.detail);
  return (
    <WorkLogButton
      data-pill-request-line={props.requestId}
      icon={
        <span aria-hidden className="text-icon-muted [&>svg]:size-3.5">
          {REQUEST_ICON[props.kind]}
        </span>
      }
      label={detail === null ? labels[props.kind] : `${labels[props.kind]} · ${detail}`}
      onClick={props.onOpen}
    />
  );
}

/** A request card's line in the chat, or its card where no pill holds it. */
export function PillRequestCardRow(props: {
  readonly item: RequestCardItem;
  readonly children: ReactNode;
}) {
  const open = usePillRequest(props.item.id);
  if (open === null) return props.children;
  return (
    <PillRequestLine
      kind={CARD_KIND[props.item.type]}
      requestId={props.item.id}
      detail={requestCardDetail(props.item)}
      onOpen={open}
    />
  );
}
