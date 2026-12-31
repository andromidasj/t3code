import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { TurnItemId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { proposedPlanTitle } from "@t3tools/shared/proposedPlanText";
import { useEffect } from "react";
import { create } from "zustand";

import { connectionAtomRuntime } from "~/connection/runtime";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentPresentations } from "~/state/presentation";
import { environmentThreadShells } from "~/state/threads";

import { firstLine, threadRequest, type ThreadRequestKind } from "./threadRequest.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";

/** A pending request's card as read from its thread. */
export interface RequestCardText {
  readonly kind: ThreadRequestKind;
  /** Its first line. */
  readonly title: string | null;
  /** All it asks, when that is more than its first line. */
  readonly text?: string;
}

/** A thread request's key: its thread's (sidebarThreadKey), then its own (threadRequest). */
const requestKeyOf = (
  thread: Pick<EnvironmentThreadShell, "environmentId" | "id">,
  requestId: string,
) => `${sidebarThreadKey(thread)}:${requestId}`;

const turnItemRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "fork:request-card",
  tag: ORCHESTRATION_V2_WS_METHODS.getTurnItem,
});
const recordsRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "fork:request-records",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
});

const READ_OPTIONS = { reportFailure: false, reportDefect: false } as const;

/** The request a card is read for: its id, and whether it is a secret or link card. */
interface CardRequest {
  readonly id: string;
  readonly userOnly: boolean;
}

/**
 * The turn item a pending request's card most likely is: a secret or link card's id is the
 * request's own, an approval or question card's mostly derived from it (IdAllocator's
 * `approvalTurnItem`). Codex and ACP name theirs after the provider's item (readPendingCard).
 */
function requestCardItemId(pending: CardRequest): TurnItemId {
  return TurnItemId.make(
    pending.userOnly === true
      ? pending.id
      : `turn-item:runtime-request:${encodeURIComponent(pending.id)}`,
  );
}

const asked = (text: string | null | undefined): Pick<RequestCardText, "title" | "text"> => {
  const whole = text?.trim() || null;
  const title = firstLine(whole);
  return whole === null || title === whole ? { title } : { title, text: whole };
};

/** What a request's card asks, by the card's own words; null for an item that is no card. */
function requestCardText(item: OrchestrationV2TurnItem | null): RequestCardText | null {
  switch (item?.type) {
    case "secret_request":
      return { kind: "secret", title: item.label };
    case "link_request":
      return { kind: "link", ...asked(item.label?.trim() || item.url) };
    case "approval_request":
      return { kind: "approval", ...asked(item.prompt?.trim() || item.reason) };
    case "user_input_request":
      return { kind: "question", ...asked(item.questions[0]?.question) };
    default:
      return null;
  }
}

/** The cards read this session, by requestKeyOf. */
const useRequestCardStore = create<{ readonly cards: Readonly<Record<string, RequestCardText>> }>(
  () => ({ cards: {} }),
);

const reading = new Set<string>();
// A card not read yet (none there, or the read failed) was last tried at this thread state; it
// reads again once the thread changes (its card's item lands).
const tried = new Map<string, string>();

type ThreadRequest = NonNullable<ReturnType<typeof threadRequest>>;
/** A card as read; null when the read failed, which leaves the row on its kind alone. */
type CardRead = { readonly card: RequestCardText | null } | null;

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

const isCardOf = (item: OrchestrationV2TurnItem | null, pending: CardRequest) =>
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
  pending: CardRequest,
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
    return { card: requestCardText(one.value.item) };
  }
  const recent = await runAtomCommand(
    appAtomRegistry,
    recordsRead,
    { environmentId, input: { threadId: thread.id, fields: ["turnItems"] } },
    READ_OPTIONS,
  );
  if (recent._tag !== "Success") return null;
  const item = recent.value.turnItems.findLast((candidate) => isCardOf(candidate, pending));
  return { card: requestCardText(item ?? null) };
}

/** The thread's live state a missing card is read again on: its item count and request. */
const threadState = (thread: Pick<EnvironmentThreadShell, "itemCount" | "source">) =>
  `${thread.itemCount}/${thread.source.pendingRuntimeRequest?.id ?? ""}`;

const shellAtom = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  environmentThreadShells.threadShellAtom(scopeThreadRef(thread.environmentId, thread.id));

/** The thread's live shell, past the quiet one's hold through a run. */
const liveShell = (thread: EnvironmentThreadShell) => appAtomRegistry.get(shellAtom(thread));

async function readRequestCard(thread: EnvironmentThreadShell, request: ThreadRequest) {
  const key = requestKeyOf(thread, request.id);
  const state = threadState(thread);
  if (reading.has(key) || key in useRequestCardStore.getState().cards) return;
  if (tried.get(key) === state) return;
  tried.set(key, state);
  reading.add(key);
  const read =
    request.kind === "plan" || request.requestId === null
      ? await readPlanCard(thread)
      : await readPendingCard(thread, {
          id: request.requestId,
          userOnly: request.kind === "secret" || request.kind === "link",
        });
  reading.delete(key);
  const card = read?.card ?? null;
  if (card === null) {
    // The thread moved on while it read: its card may have landed meanwhile.
    const live = liveShell(thread);
    if (live !== null && threadState(live) !== state) void readRequestCard(live, request);
    return;
  }
  tried.delete(key);
  useRequestCardStore.setState(({ cards }) => ({ cards: { ...cards, [key]: card } }));
}

/** The key a thread's current request is read under; null when it waits on nothing with a card. */
export function threadRequestKey(thread: EnvironmentThreadShell): string | null {
  const request = threadRequest(thread);
  return request === null || (request.kind !== "plan" && request.requestId === null)
    ? null
    : requestKeyOf(thread, request.id);
}

/**
 * One waiting thread's card, for its sidebar row: read as the row first shows it, and a card still missing again as the thread moves or its environment
 * connects. Render it for waiting threads only (threadRequestKey).
 */
export function useThreadRequestCard(thread: EnvironmentThreadShell): RequestCardText | null {
  const key = threadRequestKey(thread);
  const card = useRequestCardStore(({ cards }) => (key === null ? null : (cards[key] ?? null)));
  // A read before its environment connects fails and is not tried again.
  const phase = useAtomValue(environmentPresentations.connectionPhaseAtom(thread.environmentId));
  const missing = card === null && phase === "connected" ? key : null;
  const { environmentId, id } = thread;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the request's card from its environment as the row shows it, and a missing card again as the thread's live state moves
  useEffect(() => {
    if (missing === null) return;
    tried.delete(missing);
    return appAtomRegistry.subscribe(
      shellAtom({ environmentId, id }),
      (live) => {
        const request = live === null ? null : threadRequest(live);
        if (live !== null && request !== null && threadRequestKey(live) === missing)
          void readRequestCard(live, request);
      },
      { immediate: true },
    );
  }, [environmentId, id, missing]);
  return card;
}
