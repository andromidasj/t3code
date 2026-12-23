import { useGT } from "gt-react";

import { WorkspaceBreadcrumbText } from "~/components/WorkspaceBreadcrumb";

import { inboxThreadRequest, type InboxRequestKind } from "./inbox.logic";
import { useInboxRequestCard, useInboxRequestThread } from "./inboxRequests";
import { useRouteInboxRequest } from "./inboxView";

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

/**
 * The chat header path's last segment over a thread request Needs you opened: the request's kind.
 * In a narrow window the toolbar under it, which says the same, has it alone.
 */
export function InboxHeaderPathSegment() {
  const requestKey = useRouteInboxRequest();
  const names = useRequestKindNames();
  const shell = useInboxRequestThread();
  const card = useInboxRequestCard(requestKey);
  const request = shell === null ? null : inboxThreadRequest(shell);
  if (requestKey === null || request === null) return null;
  // A server's shell reads a link card as a secret; its card, once read, tells them apart.
  const kind = card?.kind ?? (request.kind === "secret" ? "action" : request.kind);
  return (
    // No left margin: the thread title before it ends in its (hidden until hover) menu chevron.
    <span
      data-inbox-path-segment
      className="hidden min-w-0 max-w-56 shrink-0 items-center gap-3 sm:flex"
    >
      <span aria-hidden="true" className="flex shrink-0 items-center text-icon-muted">
        <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
      </span>
      <span className="min-w-0 font-medium text-muted-foreground">
        <WorkspaceBreadcrumbText>{names[kind]}</WorkspaceBreadcrumbText>
      </span>
    </span>
  );
}
