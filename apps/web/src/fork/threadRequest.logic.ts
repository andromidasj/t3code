import type { EnvironmentThreadShell, ThreadStructure } from "@t3tools/client-runtime/state/shell";
import * as DateTime from "effect/DateTime";

import { isThreadRunning } from "./sidebarHierarchy";
import { withoutWatches } from "./threadWaits.logic";

/**
 * What a thread waiting on the user asks for: a secret or a machine link (cards only the user can
 * answer), an approval, a provider question, a plan to review, or work only the user can finish.
 */
export type ThreadRequestKind = "secret" | "link" | "approval" | "question" | "plan" | "action";

/** What a thread request is, its id among the thread's, and when it started waiting. */
export interface ThreadRequest {
  readonly kind: ThreadRequestKind;
  /** The runtime request's id (a secret or link card's item id); null for a plan, or work with no request to name. */
  readonly requestId: string | null;
  /** What this request is among the thread's: its request id, or the run whose plan it is. */
  readonly id: string;
  readonly at: string | null;
}

const LIVE_RUN_STATUSES = new Set(["preparing", "starting", "running", "waiting"]);

export const firstLine = (text: string | null | undefined): string | null =>
  text?.trim().split("\n")[0]?.trim() || null;

/** A turn item the user answers on its own card: no runtime request waits behind it. */
export type RequestCardItem = Extract<
  ThreadStructure["turnItems"][number],
  { readonly type: "secret_request" | "link_request" | "handoff_request" | "feedback_request" }
>;

/**
 * Whether a request card still waits, as the server judges a secret or link card: a secret while
 * its run is live, the others until the user writes on or a later run completes.
 */
export function requestCardWaits(
  item: RequestCardItem,
  loaded: Pick<ThreadStructure, "runs">,
  movedOnAt: string | null,
): boolean {
  if (item.status !== "waiting") return false;
  if (item.type === "secret_request") {
    return loaded.runs.some((run) => run.id === item.runId && LIVE_RUN_STATUSES.has(run.status));
  }
  const asked = item.startedAt ?? item.updatedAt;
  return (
    (movedOnAt === null || Date.parse(movedOnAt) <= DateTime.toEpochMillis(asked)) &&
    !loaded.runs.some(
      (run) => run.status === "completed" && DateTime.isGreaterThan(run.requestedAt, asked),
    )
  );
}

/**
 * A thread's current request as its shell names it, or null: an approval first, else its newest. A
 * subagent's roll-up doesn't count; provider-native subagents ask on their parent.
 */
export function threadRequest(thread: EnvironmentThreadShell): ThreadRequest | null {
  if (thread.deletedAt !== null || thread.archivedAt !== null) return null;
  if (thread.settledOverride === "settled") return null;
  const { source } = thread;
  if (source.lineage.relationshipToParent === "subagent" && source.creationSource === "provider") {
    return null;
  }
  const pending = source.pendingRuntimeRequest;
  const requestId = pending?.id ?? null;
  const asked = (kind: ThreadRequestKind, at: string | null) => ({
    kind,
    requestId,
    id: requestId ?? kind,
    at,
  });
  const pendingAt = pending === null ? null : DateTime.formatIso(pending.createdAt);
  if (thread.hasPendingApprovals) return asked("approval", pendingAt);
  if (pending?.kind === "user_input") {
    return asked(pending.userOnly === true ? "secret" : "question", pendingAt);
  }
  if (thread.hasPendingUserInput) return asked("action", thread.pendingUserInputAt ?? null);
  const planReady =
    thread.interactionMode === "plan" &&
    thread.hasActionableProposedPlan &&
    !isThreadRunning(withoutWatches(thread));
  if (!planReady) return null;
  return {
    kind: "plan",
    requestId: null,
    id: `plan:${thread.latestRun?.runId ?? ""}`,
    at: thread.latestRun?.completedAt ?? null,
  };
}
