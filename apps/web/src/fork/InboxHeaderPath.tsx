import { useGT } from "gt-react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { WorkspaceBreadcrumbText } from "~/components/WorkspaceBreadcrumb";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useThreadRouteRef } from "~/hooks/useThreadRouteTarget";
import { useThreadShell } from "~/state/entities";

import { findBoardItem } from "./board.logic";
import { useAnsweredBoardData } from "./boardSentAnswers";
import { inboxThreadRequest, type InboxRequestKind } from "./inbox.logic";
import { useScopedInboxItem } from "./InboxItemScope";
import { useInboxRequestCard } from "./inboxRequests";
import { useInboxMode, useRouteInboxRequest } from "./inboxView";

/**
 * The chat header path's last segment over an open ask, its ID (answers name an ask by it, so a
 * click copies it), or over a thread request Needs you opened, the request's kind.
 */
export function InboxHeaderPathSegment() {
  const itemKey = useScopedInboxItem();
  const requestKey = useRouteInboxRequest();
  const inboxMode = useInboxMode();
  // Keyed, so a copy's confirmation stays with the ask it copied.
  if (itemKey !== null) return <InboxAskIdSegment key={itemKey} itemKey={itemKey} />;
  return inboxMode && requestKey !== null ? (
    <InboxRequestKindSegment requestKey={requestKey} />
  ) : null;
}

function PathSeparator() {
  return (
    <span aria-hidden="true" className="flex shrink-0 items-center text-icon-muted">
      <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
    </span>
  );
}

// No left margin: the thread title before it ends in its (hidden until hover) menu chevron.
const SEGMENT_CLASS = "flex min-w-0 max-w-56 shrink-0 items-center gap-2 sm:gap-3";

function InboxAskIdSegment(props: { readonly itemKey: string }) {
  const gt = useGT();
  const board = useAnsweredBoardData(true);
  const row = findBoardItem(board.data, props.itemKey);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  if (row === null) return null;
  const askId = row.item.id;
  return (
    <span data-inbox-path-segment className={SEGMENT_CLASS}>
      <PathSeparator />
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            aria-label={gt`Copy ask ID ${{ askId }}`}
            onClick={() => copyToClipboard(askId, undefined)}
            className="inline-flex min-w-0 max-w-full cursor-pointer items-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
        label={askId}
      >
        {isCopied ? (
          <WorkspaceBreadcrumbText aria-live="polite">{gt`Copied`}</WorkspaceBreadcrumbText>
        ) : (
          <WorkspaceBreadcrumbText className="font-mono">{askId}</WorkspaceBreadcrumbText>
        )}
      </SharedTooltipTrigger>
    </span>
  );
}

function useRequestKindNames(): Readonly<Record<InboxRequestKind, string>> {
  const gt = useGT();
  return {
    secret: gt({ context: "a header path segment naming a thread's request" })`Secret request`,
    link: gt({ context: "a header path segment naming a thread's request" })`Link request`,
    approval: gt({ context: "a header path segment naming a thread's request" })`Approval`,
    question: gt({ context: "a header path segment naming a thread's request" })`Question`,
    plan: gt({ context: "a header path segment naming a thread's request" })`Plan review`,
    action: gt({ context: "a header path segment naming a thread's request" })`Request`,
  };
}

function InboxRequestKindSegment(props: { readonly requestKey: string }) {
  const names = useRequestKindNames();
  const shell = useThreadShell(useThreadRouteRef());
  const card = useInboxRequestCard(props.requestKey);
  const request = shell === null ? null : inboxThreadRequest(shell);
  if (request === null) return null;
  // A server's shell reads a link card as a secret; its card, once read, tells them apart.
  const kind = card?.kind ?? (request.kind === "secret" ? "action" : request.kind);
  return (
    <span data-inbox-path-segment className={SEGMENT_CLASS}>
      <PathSeparator />
      <span className="min-w-0 font-medium text-muted-foreground">
        <WorkspaceBreadcrumbText>{names[kind]}</WorkspaceBreadcrumbText>
      </span>
    </span>
  );
}
