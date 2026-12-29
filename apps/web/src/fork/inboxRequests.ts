import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell, ThreadStructure } from "@t3tools/client-runtime/state/shell";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { proposedPlanTitle } from "@t3tools/shared/proposedPlanText";
import * as Atom from "effect/reactivity/Atom";
import { useEffect } from "react";
import { create } from "zustand";

import { selectPendingRequests } from "~/components/chat/threadSelections";
import { connectionAtomRuntime } from "~/connection/runtime";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useQuietThreadShell, useThreadStructureValue } from "~/state/entities";
import { environmentPresentations } from "~/state/presentation";
import { environmentThreadDetails, environmentThreadShells } from "~/state/threads";

import { useStableCallback } from "~/hooks/useStableCallback";
import { useThreadRouteRef } from "~/hooks/useThreadRouteTarget";

import { showsWholeApproval } from "./dockedRequests";
import {
  firstLine,
  inboxRequestKey,
  inboxThreadRequest,
  requestStillWaits,
  withLoadedRequests,
  type InboxRequestCard,
} from "./inbox.logic";
import { useRouteInboxRequest } from "./inboxView";
import { sharedResult } from "./sharedResult";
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

const asked = (text: string | null | undefined): Pick<InboxRequestCard, "title" | "text"> => {
  const whole = text?.trim() || null;
  const title = firstLine(whole);
  return whole === null || title === whole ? { title } : { title, text: whole };
};

/** What a request's card asks, by the card's own words; null for an item that is no card. */
function inboxRequestCard(item: OrchestrationV2TurnItem | null): InboxRequestCard | null {
  switch (item?.type) {
    case "secret_request":
      return { kind: "secret", title: item.label };
    case "link_request":
      return { kind: "link", ...asked(item.label?.trim() || item.url) };
    case "approval_request":
      return {
        kind: "approval",
        ...asked(item.prompt?.trim() || item.reason),
        ...(showsWholeApproval({ ...item, detail: item.prompt }) ? {} : { partial: true }),
      };
    case "user_input_request":
      return { kind: "question", ...asked(item.questions[0]?.question) };
    default:
      return null;
  }
}

/** The cards read this session, by inboxRequestKey, and how many times Needs you was visited. */
const useRequestCardStore = create<{
  readonly cards: Readonly<Record<string, InboxRequestCard>>;
  readonly visits: number;
}>(() => ({ cards: {}, visits: 0 }));

/** A thread request's card as read so far (useInboxRequestCards), by inboxRequestKey; null until then. */
export const useInboxRequestCard = (key: string | null): InboxRequestCard | null =>
  useRequestCardStore((state) => (key === null ? null : (state.cards[key] ?? null)));

const cardsByKey = sharedResult(
  (cards: Readonly<Record<string, InboxRequestCard>>): ReadonlyMap<string, InboxRequestCard> =>
    new Map(Object.entries(cards)),
);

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

/** The thread's quiet shell, carrying what its loaded history shows pending (withLoadedRequests). */
const requestThreadAtom = Atom.family((key: string) => {
  const ref = parseThreadKey(key);
  let last: { readonly shell: EnvironmentThreadShell; readonly set: string } | null = null;
  let value: EnvironmentThreadShell | null = null;
  return Atom.make((get) => {
    const shell = get(environmentThreadShells.quietThreadShellAtom(ref));
    const loaded = get(environmentThreadDetails.quietThreadAtom(ref));
    if (shell === null || loaded === null) return shell;
    const next = withLoadedRequests(shell, loaded.projection);
    const set = JSON.stringify(next.source.pendingRequests);
    if (last?.shell !== shell || last.set !== set) {
      last = { shell, set };
      value = next;
    }
    return value;
  }).pipe(Atom.setIdleTTL(0), Atom.withLabel(`fork:inbox:request-thread:${key}`));
});
const NO_THREAD_ATOM = Atom.make<EnvironmentThreadShell | null>(null);

/** The thread a request's key names (inboxRequestKey), among those this client holds. */
const requestThreadKeyAtom = Atom.family((requestKey: string) =>
  Atom.make((get): string | null => {
    let found: { readonly ref: ScopedThreadRef; readonly length: number } | null = null;
    for (const thread of get(environmentThreadShells.visibleThreadShellsAtom)) {
      const prefix = `${sidebarThreadKey(thread)}:`;
      // The longest: a thread's id may itself hold colons.
      if (prefix.length > (found?.length ?? 0) && requestKey.startsWith(prefix)) {
        found = { ref: scopeThreadRef(thread.environmentId, thread.id), length: prefix.length };
      }
    }
    return found === null ? null : threadKey(found.ref);
  }).pipe(Atom.setIdleTTL(0), Atom.withLabel(`fork:inbox:request-thread-key:${requestKey}`)),
);
const NO_THREAD_KEY_ATOM = Atom.make<string | null>(null);

/**
 * The key of the thread whose request the Inbox shows: the route's, else, in the Split layout,
 * whose route is the list's, the one the request names. Null outside a request view.
 */
function useInboxRequestThreadKey(): string | null {
  const requestKey = useRouteInboxRequest();
  const routeThread = useThreadRouteRef();
  const named = useAtomValue(
    requestKey !== null && routeThread === null
      ? requestThreadKeyAtom(requestKey)
      : NO_THREAD_KEY_ATOM,
  );
  if (requestKey === null) return null;
  return routeThread === null ? named : threadKey(routeThread);
}

/** The thread whose request the Inbox shows; null outside a request view. */
export function useInboxRequestThreadRef(): ScopedThreadRef | null {
  const key = useInboxRequestThreadKey();
  return key === null ? null : parseThreadKey(key);
}

/**
 * The thread whose request the Inbox shows, as Needs you, the bar, the header path and the
 * composer all read its current request (inboxThreadRequest); null outside a request view.
 */
export function useInboxRequestThread(): EnvironmentThreadShell | null {
  const key = useInboxRequestThreadKey();
  return useAtomValue(key === null ? NO_THREAD_ATOM : requestThreadAtom(key));
}

const selectRequestIds = (structure: ThreadStructure | null) =>
  structure?.runtimeRequests.map(({ id }) => id) ?? [];

/**
 * Whether a thread's request still waits (requestStillWaits), read from the same live history the
 * message box takes its controls from, so a row, its draft and those controls never disagree.
 */
export function useRequestWaits(threadRef: ScopedThreadRef | null, requestKey: string | null) {
  const ref = requestKey === null ? null : threadRef;
  const thread = useAtomValue(ref === null ? NO_THREAD_ATOM : requestThreadAtom(threadKey(ref)));
  const loaded = useThreadStructureValue(ref, selectPendingRequests);
  const known = useThreadStructureValue(ref, selectRequestIds);
  const shell = useQuietThreadShell(ref);
  if (requestKey === null) return false;
  if (requestStillWaits(requestKey, thread, loaded)) return true;
  // A history from an earlier visit can still lack a new request: there the server's shell decides.
  return (
    shell !== null &&
    !known.some((id) => inboxRequestKey(shell, id) === requestKey) &&
    requestStillWaits(requestKey, shell, null)
  );
}

/** The thread's live state a missing card is read again on: its item count and request. */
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
  useRequestCardStore.setState((current) => ({ cards: { ...current.cards, [key]: card } }));
}

/**
 * The cards of the threads' current requests (readPendingCard, readPlanCard), read as Needs you
 * lists them, again as the thread's live item count or request moves (quiet shells hold through
 * a run), and a missing card on a revisit.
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
      void readRequestCard(thread ?? entry.thread, entry.request);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads each request's card from its environment as it appears, again as the thread's live state moves, and a missing card again as Needs you is visited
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
  return cardsByKey(cards);
}

/** The key a thread's current request is read under; null when it waits on nothing with a card. */
export function threadRequestKey(thread: EnvironmentThreadShell): string | null {
  const request = inboxThreadRequest(thread);
  return request === null || (request.kind !== "plan" && request.requestId === null)
    ? null
    : inboxRequestKey(thread, request.id);
}

/**
 * One waiting thread's card, for its sidebar row, from the store the Inbox reads into: read as the
 * row first shows it, and a card still missing again as the thread moves or its environment
 * connects. Render it for waiting threads only (threadRequestKey).
 */
export function useThreadRequestCard(thread: EnvironmentThreadShell): InboxRequestCard | null {
  const key = threadRequestKey(thread);
  const card = useInboxRequestCard(key);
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
        const request = live === null ? null : inboxThreadRequest(live);
        if (live !== null && request !== null && threadRequestKey(live) === missing)
          void readRequestCard(live, request);
      },
      { immediate: true },
    );
  }, [environmentId, id, missing]);
  return card;
}
