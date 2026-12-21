import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  ORCHESTRATION_V2_WS_METHODS,
  TurnItemId,
  type OrchestrationV2PendingRuntimeRequestSummary,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { proposedPlanTitle } from "@t3tools/shared/proposedPlanText";
import { useEffect } from "react";
import { create } from "zustand";

import { connectionAtomRuntime } from "~/connection/runtime";
import { appAtomRegistry } from "~/rpc/atomRegistry";

import { useStableCallback } from "~/hooks/useStableCallback";

import { inboxRequestKey, inboxThreadRequest, type InboxRequestCard } from "./inbox.logic";

const turnItemRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "fork:inbox:request-card",
  tag: ORCHESTRATION_V2_WS_METHODS.getTurnItem,
});
const recordsRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "fork:inbox:request-records",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
});

const READ_OPTIONS = { reportFailure: false, reportDefect: false } as const;

/**
 * The turn item a pending request's card most likely is: a secret or link card's id is the
 * request's own, an approval or question card's mostly derived from it (IdAllocator's
 * `approvalTurnItem`). Codex and ACP name theirs after the provider's item (readPendingCard).
 */
function requestCardItemId(pending: OrchestrationV2PendingRuntimeRequestSummary): TurnItemId {
  return TurnItemId.make(
    pending.userOnly === true
      ? pending.id
      : `turn-item:runtime-request:${encodeURIComponent(pending.id)}`,
  );
}

const firstLine = (text: string | null | undefined): string | null => {
  const line = text?.trim().split("\n")[0]?.trim() ?? "";
  return line === "" ? null : line;
};

/** What a request's card asks, by the card's own words; null for an item that is no card. */
function inboxRequestCard(item: OrchestrationV2TurnItem | null): InboxRequestCard | null {
  switch (item?.type) {
    case "secret_request":
      return { kind: "secret", title: item.label };
    case "link_request":
      return { kind: "link", title: firstLine(item.label) ?? firstLine(item.url) };
    case "approval_request":
      return { kind: "approval", title: firstLine(item.prompt) ?? firstLine(item.reason) };
    case "user_input_request":
      return { kind: "question", title: firstLine(item.questions[0]?.question) };
    default:
      return null;
  }
}

/** The cards read this session, by inboxRequestKey, and how many times Needs you was visited. */
const useRequestCardStore = create<{
  readonly cards: Readonly<Record<string, InboxRequestCard>>;
  readonly visits: number;
}>(() => ({ cards: {}, visits: 0 }));

const reading = new Set<string>();
// A card not read yet (none there, or the read failed) was last tried at this thread state; it
// reads again once the thread changes (its card's item lands) or Needs you is visited again.
const tried = new Map<string, string>();

/** Reads again each card not read yet, as Needs you shows. */
export function retryInboxRequestCards(): void {
  tried.clear();
  useRequestCardStore.setState((state) => ({ visits: state.visits + 1 }));
}

type ThreadRequest = NonNullable<ReturnType<typeof inboxThreadRequest>>;
/** A card as read; null when the read failed, which leaves the row on its kind alone. */
type CardRead = { readonly card: InboxRequestCard | null } | null;

/** The heading of the thread's actionable plan, from its plan records (no transcript). */
async function readPlanCard(thread: EnvironmentThreadShell): Promise<CardRead> {
  const result = await runAtomCommand(
    appAtomRegistry,
    recordsRead,
    { environmentId: thread.environmentId, input: { threadId: thread.id, fields: ["plans"] } },
    READ_OPTIONS,
  );
  if (result._tag !== "Success") return null;
  const plan = result.value.plans.findLast(
    (candidate) => candidate.kind === "proposed_plan" && candidate.status === "active",
  );
  return {
    card:
      plan?.kind === "proposed_plan"
        ? { kind: "plan", title: proposedPlanTitle(plan.markdown) }
        : null,
  };
}

const isCardOf = (
  item: OrchestrationV2TurnItem | null,
  pending: OrchestrationV2PendingRuntimeRequestSummary,
) =>
  pending.userOnly === true
    ? item?.id === requestCardItemId(pending)
    : (item?.type === "approval_request" || item?.type === "user_input_request") &&
      item.requestId === pending.id;

/**
 * A pending request's card: the one item `requestCardItemId` names, else, for a card its
 * provider named itself, the one naming the request among the turn items of the thread's
 * recent window (the snapshot opening the thread reads).
 */
async function readPendingCard(
  thread: EnvironmentThreadShell,
  pending: OrchestrationV2PendingRuntimeRequestSummary,
): Promise<CardRead> {
  const environmentId = thread.environmentId;
  const one = await runAtomCommand(
    appAtomRegistry,
    turnItemRead,
    { environmentId, input: { threadId: thread.id, itemId: requestCardItemId(pending) } },
    READ_OPTIONS,
  );
  if (one._tag !== "Success") return null;
  if (isCardOf(one.value.item, pending) || pending.userOnly === true) {
    return { card: inboxRequestCard(one.value.item) };
  }
  const recent = await runAtomCommand(
    appAtomRegistry,
    recordsRead,
    { environmentId, input: { threadId: thread.id, fields: ["turnItems"] } },
    READ_OPTIONS,
  );
  if (recent._tag !== "Success") return null;
  const item = recent.value.turnItems.findLast((candidate) => isCardOf(candidate, pending));
  return { card: inboxRequestCard(item ?? null) };
}

const threadState = (thread: EnvironmentThreadShell) => `${thread.itemCount}/${thread.updatedAt}`;

async function readRequestCard(thread: EnvironmentThreadShell, request: ThreadRequest) {
  const key = inboxRequestKey(thread, request.id);
  const state = threadState(thread);
  if (reading.has(key) || key in useRequestCardStore.getState().cards) return;
  if (tried.get(key) === state) return;
  tried.set(key, state);
  const pending = thread.source.pendingRuntimeRequest;
  reading.add(key);
  const read =
    request.kind === "plan" || pending === null
      ? await readPlanCard(thread)
      : await readPendingCard(thread, pending);
  reading.delete(key);
  const card = read?.card ?? null;
  if (card === null) return;
  tried.delete(key);
  useRequestCardStore.setState((current) => ({ cards: { ...current.cards, [key]: card } }));
}

/**
 * The cards of the threads' requests, each read until one is found, as Needs you lists them: a pending
 * request's with one `getTurnItem` (a single item, not the thread's history) or, named by its
 * provider, from the thread's recent window; a plan's heading from the thread's plan records.
 */
export function useInboxRequestCards(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyMap<string, InboxRequestCard> {
  const cards = useRequestCardStore((state) => state.cards);
  const visits = useRequestCardStore((state) => state.visits);
  const requests = threads.flatMap((thread) => {
    const request = inboxThreadRequest(thread);
    return request === null || (request.kind !== "plan" && request.requestId === null)
      ? []
      : [{ thread, request }];
  });
  const keys = requests
    .map(({ thread, request }) => {
      const key = inboxRequestKey(thread, request.id);
      return key in cards ? key : `${key}@${threadState(thread)}`;
    })
    .join("\n");
  const wanted = keys === "" ? "" : `${visits}\n${keys}`;
  const read = useStableCallback(() => {
    for (const { thread, request } of requests) void readRequestCard(thread, request);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads each request's card from its environment as it appears, and one not read yet again as its thread changes or Needs you is visited
  useEffect(() => {
    if (wanted !== "") read();
  }, [read, wanted]);
  return new Map(Object.entries(cards));
}
