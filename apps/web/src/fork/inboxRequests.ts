import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/models";
import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  ORCHESTRATION_V2_WS_METHODS,
  RuntimeRequestId,
  TurnItemId,
  type OrchestrationV2PendingRuntimeRequestSummary,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { proposedPlanTitle } from "@t3tools/shared/proposedPlanText";
import { Atom } from "effect/reactivity";
import { useEffect } from "react";
import { create } from "zustand";

import { connectionAtomRuntime } from "~/connection/runtime";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useThreadRouteRef } from "~/hooks/useThreadRouteTarget";
import { environmentThreadDetails, environmentThreadShells } from "~/state/threads";

import { useStableCallback } from "~/hooks/useStableCallback";

import {
  inboxPendingRequests,
  inboxRequestKey,
  inboxThreadRequest,
  type InboxPendingRequest,
  type InboxRequestCard,
} from "./inbox.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";

const turnItemRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "fork:inbox:request-card",
  tag: ORCHESTRATION_V2_WS_METHODS.getTurnItem,
});
const recordsRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "fork:inbox:request-records",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
});

const READ_OPTIONS = { reportFailure: false, reportDefect: false } as const;

/** The request a card is read for: its id, and whether it is a secret or link card. */
type CardRequest = Pick<OrchestrationV2PendingRuntimeRequestSummary, "id" | "userOnly">;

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

/** The thread's live state a missing card or queue is read again on: its item count and request. */
const threadState = (thread: Pick<EnvironmentThreadShell, "itemCount" | "source">) =>
  `${thread.itemCount}/${thread.source.pendingRuntimeRequest?.id ?? ""}`;

const shellAtom = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  environmentThreadShells.threadShellAtom(scopeThreadRef(thread.environmentId, thread.id));

/** The thread's live shell, past the quiet one's hold through a run. */
const liveShell = (thread: EnvironmentThreadShell) => appAtomRegistry.get(shellAtom(thread));

async function readRequestCard(thread: EnvironmentThreadShell, request: ThreadRequest) {
  const key = inboxRequestKey(thread, request.id);
  const state = threadState(thread);
  if (reading.has(key) || key in useRequestCardStore.getState().cards) return;
  if (tried.get(key) === state) return;
  tried.set(key, state);
  const named = thread.source.pendingRuntimeRequest;
  reading.add(key);
  const read =
    request.kind === "plan" || request.requestId === null
      ? await readPlanCard(thread)
      : await readPendingCard(
          thread,
          named?.id === request.requestId
            ? named
            : { id: RuntimeRequestId.make(request.requestId) },
        );
  reading.delete(key);
  const card = read?.card ?? null;
  if (card === null) {
    // The thread moved on while it read: its card may have landed meanwhile.
    const live = liveShell(thread);
    if (live !== null && threadState(live) !== state) void readRequestCard(live, request);
    return;
  }
  tried.delete(key);
  useRequestCardStore.setState((current) => ({ cards: { ...current.cards, [key]: card } }));
}

/** Each waiting thread's pending runtime requests as last read, by sidebarThreadKey. */
const useRequestQueueStore = create<{
  readonly queues: Readonly<Record<string, ReadonlyArray<InboxPendingRequest>>>;
}>(() => ({ queues: {} }));

const queueReading = new Set<string>();
const queueRead = new Map<string, string>();

/** Reads the thread's pending runtime requests (no transcript) once per live state. */
async function readRequestQueue(thread: EnvironmentThreadShell): Promise<void> {
  const key = sidebarThreadKey(thread);
  const state = threadState(thread);
  if (queueReading.has(key) || queueRead.get(key) === state) return;
  queueReading.add(key);
  queueRead.set(key, state);
  const result = await runAtomCommand(
    appAtomRegistry,
    recordsRead,
    {
      environmentId: thread.environmentId,
      input: { threadId: thread.id, fields: ["runtimeRequests"] },
    },
    READ_OPTIONS,
  );
  queueReading.delete(key);
  if (result._tag !== "Success") {
    queueRead.delete(key);
  } else {
    const requests = inboxPendingRequests(result.value.runtimeRequests);
    useRequestQueueStore.setState((current) => ({
      queues: { ...current.queues, [key]: requests },
    }));
  }
  const live = liveShell(thread);
  if (live !== null && threadState(live) !== state) void readRequestQueue(live);
}

/**
 * The cards of the threads' current requests (readPendingCard, readPlanCard) and each waiting
 * thread's pending runtime requests, read as Needs you lists them, again as the thread's live
 * item count or request moves (quiet shells hold through a run), and a missing card on a revisit.
 */
export function useInboxRequestCards(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  queues: ReadonlyMap<string, ReadonlyArray<InboxPendingRequest>>,
): {
  readonly cards: ReadonlyMap<string, InboxRequestCard>;
  readonly queues: ReadonlyMap<string, ReadonlyArray<InboxPendingRequest>>;
} {
  const cards = useRequestCardStore((state) => state.cards);
  const visits = useRequestCardStore((state) => state.visits);
  const read = useRequestQueueStore((state) => state.queues);
  const known = new Map(Object.entries(read));
  for (const [key, queue] of queues) known.set(key, queue);
  const requests = threads.flatMap((thread) => {
    const request = inboxThreadRequest(thread, known.get(sidebarThreadKey(thread)) ?? null);
    return request === null || (request.kind !== "plan" && request.requestId === null)
      ? []
      : [{ thread, request }];
  });
  const watched = requests
    .map(({ thread, request }) => {
      const key = inboxRequestKey(thread, request.id);
      return `${sidebarThreadKey(thread)}\t${key in cards ? "" : key}`;
    })
    .join("\n");
  const wanted = watched === "" ? "" : `${visits}\n${watched}`;
  const watchedThreads = useStableCallback(() => [
    ...new Map(requests.map(({ thread }) => [sidebarThreadKey(thread), thread])).values(),
  ]);
  const readAll = useStableCallback((thread?: EnvironmentThreadShell) => {
    for (const entry of requests) {
      if (thread !== undefined && sidebarThreadKey(entry.thread) !== sidebarThreadKey(thread)) {
        continue;
      }
      const shell = thread ?? entry.thread;
      if (entry.request.requestId !== null && !queues.has(sidebarThreadKey(shell))) {
        void readRequestQueue(shell);
      }
      void readRequestCard(shell, entry.request);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads each request's card and its thread's pending requests from their environment as they appear, again as the thread's live state moves, and a missing card again as Needs you is visited
  useEffect(() => {
    if (wanted === "") return;
    readAll();
    const stops = watchedThreads().map((thread) =>
      appAtomRegistry.subscribe(shellAtom(thread), (live) => {
        if (live !== null) readAll(live);
      }),
    );
    return () => {
      for (const stop of stops) stop();
    };
  }, [readAll, watchedThreads, wanted]);
  return { cards: new Map(Object.entries(cards)), queues: known };
}

const NO_QUEUES: ReadonlyMap<string, ReadonlyArray<InboxPendingRequest>> = new Map();
const NO_DETAIL_ATOM = Atom.make<EnvironmentThreadStructure | null>(null).pipe(
  Atom.withLabel("fork-inbox-request-detail:none"),
);

const pendingKey = (detail: EnvironmentThreadStructure | null) =>
  detail === null ? "" : JSON.stringify(inboxPendingRequests(detail.projection.runtimeRequests));

/**
 * The shown thread's pending runtime requests from its live detail (which its chat already
 * holds), by its sidebarThreadKey, so its row, bar, card and composer name one request as it
 * resolves; kept for its row once the thread is left, too.
 */
export function useRouteThreadRequestQueue(): ReadonlyMap<
  string,
  ReadonlyArray<InboxPendingRequest>
> {
  const ref = useThreadRouteRef();
  const key = useAtomValue(
    ref === null ? NO_DETAIL_ATOM : environmentThreadDetails.quietThreadAtom(ref),
    pendingKey,
  );
  const threadKey =
    ref === null ? null : sidebarThreadKey({ environmentId: ref.environmentId, id: ref.threadId });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the thread's detail-read requests for its row once the chat that holds its detail closes
  useEffect(() => {
    if (threadKey === null || key === "") return;
    const requests = JSON.parse(key) as ReadonlyArray<InboxPendingRequest>;
    useRequestQueueStore.setState((current) => ({
      queues: { ...current.queues, [threadKey]: requests },
    }));
  }, [key, threadKey]);
  if (threadKey === null || key === "") return NO_QUEUES;
  return new Map([[threadKey, JSON.parse(key) as ReadonlyArray<InboxPendingRequest>]]);
}
