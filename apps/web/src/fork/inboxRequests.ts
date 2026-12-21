import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  ORCHESTRATION_V2_WS_METHODS,
  TurnItemId,
  type OrchestrationV2PendingRuntimeRequestSummary,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { useEffect } from "react";
import { create } from "zustand";

import { connectionAtomRuntime } from "~/connection/runtime";
import { appAtomRegistry } from "~/rpc/atomRegistry";

import { useStableCallback } from "~/hooks/useStableCallback";

import { inboxRequestCardKey, inboxThreadRequest, type InboxRequestCard } from "./inbox.logic";

const turnItemRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "fork:inbox:request-card",
  tag: ORCHESTRATION_V2_WS_METHODS.getTurnItem,
});

/**
 * The turn item that is a pending request's card. A secret or link card's id is the request's
 * own; an approval or question card's is derived from it, as the server's IdAllocator
 * (`approvalTurnItem`) derives it. A server that derives it otherwise reads no title.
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
export function inboxRequestCard(item: OrchestrationV2TurnItem | null): InboxRequestCard | null {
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

/** The cards read this session, by inboxRequestCardKey; null for a request with no card. */
const useRequestCardStore = create<{
  readonly cards: Readonly<Record<string, InboxRequestCard | null>>;
}>(() => ({ cards: {} }));

const reading = new Set<string>();

async function readRequestCard(
  thread: EnvironmentThreadShell,
  pending: OrchestrationV2PendingRuntimeRequestSummary,
): Promise<void> {
  const key = inboxRequestCardKey(thread.environmentId, pending.id);
  if (reading.has(key) || key in useRequestCardStore.getState().cards) return;
  reading.add(key);
  const result = await runAtomCommand(
    appAtomRegistry,
    turnItemRead,
    {
      environmentId: thread.environmentId,
      input: { threadId: thread.id, itemId: requestCardItemId(pending) },
    },
    { reportFailure: false, reportDefect: false },
  );
  reading.delete(key);
  // A failed read leaves the row on its kind alone; the next request id reads again.
  if (result._tag !== "Success") return;
  const card = inboxRequestCard(result.value.item);
  useRequestCardStore.setState((state) => ({ cards: { ...state.cards, [key]: card } }));
}

/**
 * The cards of the threads' pending requests, each read once with one `getTurnItem` (a single
 * item, not the thread's history), as Needs you lists the threads.
 */
export function useInboxRequestCards(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyMap<string, InboxRequestCard> {
  const cards = useRequestCardStore((state) => state.cards);
  const pending = threads.flatMap((thread) => {
    const request = thread.source.pendingRuntimeRequest;
    return request !== null && inboxThreadRequest(thread) !== null ? [{ thread, request }] : [];
  });
  const wanted = pending
    .map(({ thread, request }) => inboxRequestCardKey(thread.environmentId, request.id))
    .join("\n");
  const read = useStableCallback(() => {
    for (const { thread, request } of pending) void readRequestCard(thread, request);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads each new pending request's card from its environment, once, as it appears
  useEffect(() => {
    if (wanted !== "") read();
  }, [read, wanted]);
  const shown = new Map<string, InboxRequestCard>();
  for (const [key, card] of Object.entries(cards)) if (card !== null) shown.set(key, card);
  return shown;
}
