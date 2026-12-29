import {
  approvalTextParts,
  type PendingThreadRequests,
} from "@t3tools/client-runtime/state/thread-requests";

/** Whether an approval's controls show all it approves: a command's own text, whole. */
export function showsWholeApproval(approval: {
  readonly requestKind: string;
  readonly detail?: string | undefined;
  readonly reason?: string | undefined;
  readonly pushHooks?: unknown;
}): boolean {
  const { detail = "", reason = "" } = approval;
  if (detail.trim() !== "") return approvalTextParts(detail).hiddenLength === 0;
  return (
    Boolean(approval.pushHooks) || (approval.requestKind !== "command" && reason.trim() !== "")
  );
}

/**
 * What a thread waits for, as Front desk's message box may act on it. Naming a request (`requestKey`,
 * an inboxRequestKey), it takes that one alone, and none once it is answered. Naming the thread or an
 * ask, it takes the thread's questions but no approval: each approval has its own row. One whose
 * text is missing or too long to show whole is never offered, only its thread.
 */
export function dockedRequests(
  pending: PendingThreadRequests,
  threadKey: string,
  requestKey: string | null,
): PendingThreadRequests {
  const isNamed = (request: { readonly requestId: string }) =>
    `${threadKey}:${request.requestId}` === requestKey;
  return {
    ...pending,
    approvals: pending.approvals.filter(
      (approval) => isNamed(approval) && showsWholeApproval(approval),
    ),
    userInputs: requestKey === null ? pending.userInputs : pending.userInputs.filter(isNamed),
  };
}
