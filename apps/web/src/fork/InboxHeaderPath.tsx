import { useGT } from "gt-react";

import { WorkspaceBreadcrumbText } from "~/components/WorkspaceBreadcrumb";

import { inboxThreadRequest, type InboxRequestKind } from "./inbox.logic";
import { useInboxRequestCard, useInboxRequestThread } from "./inboxRequests";
import { useRouteInboxRequest } from "./inboxView";

/** The chat header path's last segment over a thread request Needs you opened: the request's kind. */
export function InboxHeaderPathSegment() {
  const requestKey = useRouteInboxRequest();
  return requestKey !== null ? <InboxRequestKindSegment requestKey={requestKey} /> : null;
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
  const shell = useInboxRequestThread();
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
