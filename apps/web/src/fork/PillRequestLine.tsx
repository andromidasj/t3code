import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import {
  KeyRoundIcon,
  LinkIcon,
  MessageCircleQuestionIcon,
  MessageSquareIcon,
  MonitorUpIcon,
  ShieldIcon,
} from "lucide-react";
import { use, type ReactNode } from "react";

import { FeedbackRequestCard } from "~/components/chat/FeedbackRequestCard";
import { HandoffRequestCard } from "~/components/chat/HandoffRequestCard";
import { LinkRequestCard } from "~/components/chat/LinkRequestCard";
import { SecretRequestCard } from "~/components/chat/SecretRequestCard";
import { WorkLogButton } from "~/components/chat/WorkLog";

import { firstLine, type ThreadRequestKind, type RequestCardItem } from "./threadRequest.logic";
import { KeptFieldsContext } from "./keptFields";
import { pillKeptFields, PillRequestsContext, usePillRequest } from "./statusPillStore";

export type RequestCardKind = ThreadRequestKind | "handoff" | "feedback";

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
    secret: gt({ context: "a thread waiting on the user to enter a secret" })`Asking for a secret`,
    link: gt({
      context: "a thread waiting on the user to link a machine",
    })`Asking to link a machine`,
    approval: gt({ context: "a thread waiting on the user's approval" })`Needs approval`,
    question: gt({
      context: "a thread waiting on the user's answer to its question",
    })`Has a question`,
    plan: gt({ context: "a thread waiting on the user to review its plan" })`Has a plan to review`,
    action: gt({ context: "a thread waiting on something only the user can do" })`Waiting on you`,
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

export const isRequestCard = (item: { readonly type: string }): item is RequestCardItem =>
  item.type in CARD_KIND;

/** The controls of a request the user answers on its card, in the pill or the chat. */
export function RequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly item: RequestCardItem;
  readonly visibility: ThreadStructureVisibleTurnItem["visibility"];
}) {
  const { item, ...place } = props;
  switch (item.type) {
    case "secret_request":
      return <SecretRequestCard {...place} item={item} />;
    case "link_request":
      return <LinkRequestCard {...place} item={item} />;
    case "handoff_request":
      return <HandoffRequestCard {...place} item={item} />;
    case "feedback_request":
      return <FeedbackRequestCard {...place} item={item} />;
  }
}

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

/**
 * A request card's line in the chat, or its card where no pill holds it. One the pill let go still
 * pending, as when the user writes on, keeps what was picked in it there.
 */
export function PillRequestCardRow(props: {
  readonly environmentId: EnvironmentId;
  readonly item: RequestCardItem;
  readonly visibility: ThreadStructureVisibleTurnItem["visibility"];
}) {
  const open = usePillRequest(props.item.id);
  const threadKey = use(PillRequestsContext)?.threadKey;
  if (open === null) {
    const card = <RequestCard {...props} />;
    if (threadKey === undefined) return card;
    return <KeptFieldsContext value={pillKeptFields(threadKey)}>{card}</KeptFieldsContext>;
  }
  return (
    <PillRequestLine
      kind={CARD_KIND[props.item.type]}
      requestId={props.item.id}
      detail={requestCardDetail(props.item)}
      onOpen={open}
    />
  );
}
