import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";

/**
 * What a thread waits for, as Front desk's message box may act on it. Naming a request (`requestKey`,
 * an inboxRequestKey), it takes that one alone, and none once it is answered. Naming the thread or an
 * ask, it takes the thread's questions but no approval: each approval has its own row. One that came
 * without a word of what it approves is never offered, only its thread.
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
      (approval) =>
        isNamed(approval) &&
        Boolean(
          approval.detail ||
          approval.pushHooks ||
          (approval.requestKind !== "command" && approval.reason),
        ),
    ),
    userInputs: requestKey === null ? pending.userInputs : pending.userInputs.filter(isNamed),
  };
}
