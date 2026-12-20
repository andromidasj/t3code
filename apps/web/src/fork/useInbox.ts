import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useLayoutEffect, useRef } from "react";

import { toastManager } from "~/components/ui/toast";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useStableCallback } from "~/hooks/useStableCallback";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readProjects, useProjects, useQuietThreadShells } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { environmentThreadShells } from "~/state/threads";
import { useUiStateStore } from "~/uiStateStore";

import { boardForSpace, findBoardItem, type BoardItemRow } from "./board.logic";
import {
  boardDestinationKey,
  boardItemRouting,
  resolveBoardAnswerTarget,
  type BoardAnswerDestination,
  type BoardAnswerTarget,
} from "./boardAnswer.logic";
import { boardAnswerSending, useSendBoardAnswer } from "./boardAnswerSend";
import type { BoardData } from "./boardData";
import {
  findBoardSentAnswer,
  latestBoardSentAnswer,
  type BoardSentAnswer,
  readAnsweredBoardData,
  readBoardAnswerRoute,
  readBoardSentAnswers,
  useAnsweredBoardData,
  useBoardAnswerRoute,
  type BoardSentAnswers,
} from "./boardSentAnswers";
import { useForkSettings } from "./forkSettings";
import { inboxKeyActs } from "./inboxKeys";
import { matchesInboxShortcut } from "./inboxShortcuts.logic";
import {
  buildInbox,
  EMPTY_INBOX,
  inboxAskPlace,
  inboxAskTab,
  filterInbox,
  inboxFacets,
  inboxTabItems,
  nextInboxAsk,
  resolveInboxFilter,
  type InboxEntry,
  type InboxModel,
  type InboxTab,
} from "./inbox.logic";
import {
  forgetInboxMoves,
  holdInboxMove,
  resolveInboxSnooze,
  useInboxMoveRecords,
  type InboxSnoozeChoice,
} from "./inboxMoves";
import {
  inboxMoveAnswer,
  inboxMoveFingerprint,
  retiredInboxMoves,
  type InboxMove,
} from "./inboxMoves.logic";
import {
  INBOX_PATH,
  inboxTabSearch,
  locationInboxTab,
  readActiveSidebarView,
  readInboxShown,
  rememberInboxRoute,
  useActiveSpaceViewKey,
  useInboxFilter,
  useInboxUiStore,
  useSidebarView,
  type InboxPageSearch,
} from "./inboxView";
import { filterSpaceThreads, type SpaceScope } from "./spacesView.logic";
import { readForkLauncherEdges } from "./useLaunchedLanes";
import { keepSpaceForRoute } from "./useSidebarSpaces";
import { useSpaceScope } from "./useSpaceScope";

/**
 * The shown Space's Inbox, narrowed the way the Board and Home are (useSpaceScope), before its
 * picks, and the Space's Board it reads. Inactive, it reads nothing and stays empty.
 */
function useUnfilteredInboxModel(active: boolean): {
  readonly model: InboxModel;
  readonly data: BoardData | null;
  readonly space: SpaceScope | null;
} {
  const board = useAnsweredBoardData(active);
  const { sent } = board;
  const threads = useQuietThreadShells();
  const projects = useProjects();
  const space = useSpaceScope(threads);
  const moves = useInboxMoveRecords();
  const localLastVisitedAt = useUiStateStore((store) => store.threadLastVisitedAtById);
  const { threadPlacementOverrides } = useForkSettings();
  const now = `${useNowMinute()}:00.000Z`;
  const data = active ? boardForSpace(board.data, projects, space) : null;
  const retired = retiredInboxMoves(moves.stored, data, sent, Date.parse(now)).join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- deletes this device's stored moves that no longer stand, so a later Board state can never revive one
  useEffect(() => {
    if (retired !== "") forgetInboxMoves(retired.split("\n"));
  }, [retired]);
  if (!active) return { model: EMPTY_INBOX, data: null, space };
  const model = buildInbox({
    data,
    sent,
    moves: moves.shown,
    threads: filterSpaceThreads(space, threads),
    rules: {
      now,
      localLastVisitedAt,
      placementOverrides: threadPlacementOverrides,
      launchedLanes: readForkLauncherEdges(threads),
    },
  });
  return { model, data, space };
}

/**
 * The shown Space's Inbox with its desk, domain and label picks applied, as every list and count
 * shows it; `all` is the Inbox before the picks, for their chips, `data` the Space's Board and
 * `space` what the Space holds (null with Spaces off or one Space).
 */
export function useInbox(active: boolean) {
  const { model: all, data, space } = useUnfilteredInboxModel(active);
  const [saved, setFilter] = useInboxFilter(useActiveSpaceViewKey());
  const filter = resolveInboxFilter(saved, inboxFacets(all, "needs", saved), data?.desks ?? []);
  return { all, model: filterInbox(all, filter), filter, setFilter, data, space };
}

/** The shown Space's Inbox as its lists show it (see useInbox). */
export const useInboxModel = (active: boolean): InboxModel => useInbox(active).model;

const NO_THREADS: ReadonlyArray<never> = [];

/**
 * Whether the shown Space's Inbox lists the item, by the same Board scoping as the list, or the
 * Board is still loading. A Space only scopes the Board by its projects, so threads don't matter.
 */
export function useInboxItemInSpace(itemKey: string | null): boolean {
  const board = useAnsweredBoardData(itemKey !== null);
  const projects = useProjects();
  const space = useSpaceScope(NO_THREADS);
  if (itemKey === null) return false;
  const data = boardForSpace(board.data, projects, space);
  return data === null || findBoardItem(data, itemKey) !== null;
}

/**
 * Where an item's answers go now, by the Board's own routing (see resolveBoardAnswerTarget) over
 * the threads it can see, as BoardItemAnswer reads them (useVisibleThreadShells).
 */
export function resolveInboxItemTarget(
  row: BoardItemRow,
  environments: ReadonlyArray<{ readonly environmentId: string; readonly label: string }>,
  override: BoardAnswerDestination | null = readBoardAnswerRoute(row.key, row.item.thread),
): BoardAnswerTarget {
  return resolveBoardAnswerTarget(
    boardItemRouting(row, override, {
      environments,
      projects: readProjects(),
      threads: appAtomRegistry.get(environmentThreadShells.visibleThreadShellsAtom),
    }),
  );
}

/** Whether the item's answers still go to the thread the open item view shows. */
function inboxTargetIsThread(target: BoardAnswerTarget, threadRef: ScopedThreadRef): boolean {
  return (
    target.kind === "thread" &&
    boardDestinationKey(target) === boardDestinationKey({ kind: "thread", ...threadRef })
  );
}

/** Why an ask can't take an answer (or a move) now, or null. */
export type InboxAnswerBlock = "answered" | "working" | "sending" | "moved";

/**
 * The checks every Inbox answer passes, from the open ask's card (`threadRef`) or a list row
 * (null): no answer from here stands, the bot isn't working on one, none but `ownSend` is going
 * out, and its answers go to that thread (from a list, anywhere). Unset `sent`/`override` read now.
 */
export function inboxAnswerBlock(
  row: BoardItemRow,
  threadRef: ScopedThreadRef | null,
  context: {
    readonly environments: Parameters<typeof resolveInboxItemTarget>[1];
    readonly sent?: BoardSentAnswers;
    readonly override?: BoardAnswerDestination | null;
    readonly ownSend?: boolean;
  },
): InboxAnswerBlock | null {
  const sent = context.sent ?? readBoardSentAnswers();
  if (findBoardSentAnswer(sent, row.key, row.item) !== null) return "answered";
  if (row.item.status === "working") return "working";
  if (context.ownSend !== true && boardAnswerSending(row.key)) return "sending";
  const target = resolveInboxItemTarget(row, context.environments, context.override);
  const reachable =
    threadRef === null
      ? target.kind === "thread" || target.kind === "new"
      : inboxTargetIsThread(target, threadRef);
  return reachable ? null : "moved";
}

/**
 * inboxAnswerBlock for a rendered ask, by `sent` as the render read it, and current as this
 * Mac's pick for where its answers go changes (`override`, read only while there is an ask).
 */
export function useInboxAnswerBlock(
  row: BoardItemRow | null,
  threadRef: ScopedThreadRef | null,
  sent: BoardSentAnswers,
) {
  const { environments } = useEnvironments();
  const [override] = useBoardAnswerRoute(row?.key ?? "", row?.item.thread ?? null, row !== null);
  const block =
    row === null ? null : inboxAnswerBlock(row, threadRef, { environments, sent, override });
  return { block, override };
}

/**
 * Opens a Board item in its tab over the thread its answers go to, in this Space even when the
 * thread is another's; with no thread, as its card in the Inbox's main panel, whose form starts
 * one or says why. It counts as read once its card shows (InboxItemView).
 */
export function useOpenInboxItem() {
  const navigate = useNavigate();
  const router = useRouter();
  const { environments } = useEnvironments();
  const spaceId = useActiveSpaceViewKey();
  const [view, setView] = useSidebarView(spaceId);
  return async (
    row: BoardItemRow,
    options: { readonly replace?: boolean; readonly tab?: InboxTab } = {},
  ) => {
    // The item view shows only beside the Inbox; a list reached by Back may sit beside Threads.
    if (view !== "inbox") setView("inbox");
    const tab = options.tab ?? locationInboxTab(router.state.location);
    const location = inboxItemLocation(row, environments, tab);
    const replace = options.replace ?? false;
    if (location.params !== null) {
      keepSpaceForRoute(
        scopeThreadRef(
          EnvironmentId.make(location.params.environmentId),
          ThreadId.make(location.params.threadId),
        ),
      );
    }
    await (location.params === null
      ? navigate({ to: INBOX_PATH, search: location.search, replace })
      : navigate({
          to: "/$environmentId/$threadId",
          params: location.params,
          search: location.search,
          replace,
        }));
  };
}

/**
 * Where an ask opens in its tab: over the thread its answers go to (`params`), else, with no
 * thread to sit on, as its card in the Inbox's main panel (null `params`).
 */
function inboxItemLocation(
  row: BoardItemRow,
  environments: Parameters<typeof resolveInboxItemTarget>[1],
  tab: InboxTab,
) {
  const target = resolveInboxItemTarget(row, environments);
  return {
    params:
      target.kind === "thread"
        ? { environmentId: target.environmentId, threadId: target.threadId }
        : null,
    search: { inboxItem: row.key, ...inboxTabSearch(tab) },
  };
}

/**
 * Opens the Space's Inbox section, then goes to an Inbox place: the Threads place it leaves is
 * kept while the route still shows it, for the switch back.
 */
export function useOpenInboxPlace() {
  const navigate = useNavigate();
  const [, setView] = useSidebarView(useActiveSpaceViewKey());
  return (search: InboxPageSearch, options: { readonly replace?: boolean } = {}) => {
    setView("inbox");
    return navigate({ to: INBOX_PATH, search, replace: options.replace ?? false });
  };
}

/** Opens one of the Inbox's rows: an ask in `tab`, or a reply's thread. */
export function useOpenInboxEntry() {
  const openItem = useOpenInboxItem();
  const openThread = useOpenInboxThread();
  return (entry: InboxEntry, tab: InboxTab) =>
    entry.kind === "item"
      ? openItem(entry.row, { tab })
      : openThread({ environmentId: entry.thread.environmentId, threadId: entry.thread.id });
}

/** Opens a thread full screen in the Threads view, leaving the Inbox for this Space. */
export function useOpenInThreads() {
  const navigate = useNavigate();
  const [, setView] = useSidebarView(useActiveSpaceViewKey());
  return (ref: ScopedThreadRef) => {
    setView("threads");
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    });
  };
}

/**
 * The last-answer key while the Inbox's list or an open ask (`surface`) shows: opens the thread
 * of the "Sent to" strip that carries the key (`shown`), else of this Mac's last answer, in
 * Threads, where a wrong answer can be stopped. Says so when there is none.
 */
export function useOpenLastAnswerKey(
  shown: BoardSentAnswer | null,
  surface: () => HTMLElement | null | undefined,
) {
  const gt = useGT();
  const router = useRouter();
  const { inboxShortcuts } = useForkSettings();
  const openInThreads = useOpenInThreads();
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat) return;
    if (!matchesInboxShortcut(event, inboxShortcuts, "openLastAnswer", navigator.platform)) return;
    const node = surface();
    const scope = node === undefined ? { router } : { router, surface: node };
    if (!inboxKeyActs(event, "openLastAnswer", inboxShortcuts, scope)) return;
    event.preventDefault();
    const entry = shown ?? latestBoardSentAnswer(readBoardSentAnswers());
    if (entry === null) {
      toastManager.add({ type: "info", title: gt`No answer sent from this Mac yet.` });
      return;
    }
    openInThreads(
      scopeThreadRef(EnvironmentId.make(entry.environmentId), ThreadId.make(entry.threadId)),
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the window's last-answer key while the Inbox's list or an ask shows
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [onKeyDown]);
}

/**
 * Opens a thread from the Inbox the normal way, with no item over it. The Inbox stays shown, so
 * the tab it leaves is kept for the Inbox | Threads switch to come back to.
 */
export function useOpenInboxThread() {
  const navigate = useNavigate();
  const router = useRouter();
  const spaceId = useActiveSpaceViewKey();
  return (ref: { readonly environmentId: string; readonly threadId: string }) => {
    rememberInboxRoute(spaceId, router);
    return navigate({
      to: "/$environmentId/$threadId",
      params: scopeThreadRef(EnvironmentId.make(ref.environmentId), ThreadId.make(ref.threadId)),
    });
  };
}

/**
 * Opens the ask after `answeredKey` in its tab once it is answered, reading the list as it stood
 * before the answer moved it, and returns its key. Stays put when it was the last one, or when
 * the user has already moved on from the answered ask.
 */
function useInboxAdvance(model: InboxModel) {
  const openItem = useOpenInboxItem();
  const router = useRouter();
  return (answeredKey: string): string | null => {
    const { search } = router.state.location;
    if (search.inboxItem !== answeredKey) return null;
    const next = nextInboxAsk(
      inboxTabItems(model, locationInboxTab(router.state.location)),
      answeredKey,
    );
    if (next === null) return null;
    void openItem(next.row);
    return next.key;
  };
}

/**
 * useInboxAdvance once an ask is answered from its card, then the "Sent to" notice above the ask
 * it opened. Bound to the Space the card showed in: an answer that lands after a switch to
 * another Space, or to Threads, opens nothing there.
 */
export function useInboxAdvanceWithNotice(model: InboxModel) {
  const advance = useInboxAdvance(model);
  const spaceId = useActiveSpaceViewKey();
  return (answeredKey: string): void => {
    const shown = readActiveSidebarView();
    if (shown.spaceId !== spaceId || shown.view !== "inbox") return;
    const nextKey = advance(answeredKey);
    if (nextKey === null) return;
    useInboxUiStore.setState({ sentNotice: { answeredKey, nextKey, spaceId } });
  };
}

const cardStillShown = (spaceId: string | null) =>
  readInboxShown() && readActiveSidebarView().spaceId === spaceId;

/** Back to the main list from an open ask, on its tab, with that ask's row focused. */
export function useBackToInboxList() {
  const navigate = useNavigate();
  const router = useRouter();
  return () => {
    const { location } = router.state;
    useInboxUiStore.setState({ focusKey: location.search.inboxItem ?? null, sentNotice: null });
    void navigate({ to: INBOX_PATH, search: inboxTabSearch(locationInboxTab(location)) });
  };
}

const MOVE_TAB: Readonly<Record<InboxMove["kind"], InboxTab>> = {
  snooze: "snoozed",
  park: "snoozed",
  unpark: "needs",
};

/** A move as its menu names it (park is No wake time); a snooze's time is read when picked. */
export type InboxMoveChoice =
  | { readonly kind: "park" }
  | { readonly kind: "unpark" }
  | { readonly kind: "snooze"; readonly time: InboxSnoozeChoice };

/**
 * Snoozes, parks or unparks an ask from a list row or the open `card`: an answer that passes
 * inboxAnswerBlock, beside the Inbox, when offered and when sent. A pick that outlives where it
 * was made (page, tab, Space, view, revision, list, destination) sends nothing. Once sent, only a
 * card still shown opens the next ask.
 */
export function useMoveInboxAsk(
  model: InboxModel,
  card: { readonly threadRef: ScopedThreadRef | null } | null = null,
) {
  const threadRef = card?.threadRef ?? null;
  const gt = useGT();
  const router = useRouter();
  const { environments } = useEnvironments();
  const sendAnswer = useSendBoardAnswer();
  const advance = useInboxAdvance(model);
  const spaceId = useActiveSpaceViewKey();
  const mounted = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a move's send finishes outside React, maybe after its card closed, which then opens nothing
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // The model as last rendered, for where the ask sits once a picked time comes back.
  const currentModel = useStableCallback(() => model);
  const origin = (key: string) => {
    const { location } = router.state;
    const sidebar = readActiveSidebarView();
    return JSON.stringify([
      location.pathname,
      location.search.inboxItem,
      locationInboxTab(location),
      sidebar.spaceId,
      sidebar.view,
      inboxAskPlace(currentModel(), key),
    ]);
  };
  const destination = (row: BoardItemRow) => {
    const target = resolveInboxItemTarget(row, environments);
    return target.kind === "thread" || target.kind === "new" ? boardDestinationKey(target) : null;
  };
  return async (row: BoardItemRow, choice: InboxMoveChoice): Promise<void> => {
    const from = origin(row.key);
    const fingerprint = inboxMoveFingerprint(row.item);
    const routedTo = destination(row);
    const move: InboxMove | null =
      choice.kind === "snooze"
        ? await resolveInboxSnooze(
            choice.time,
            gt`Choose when this ask comes back to your Inbox.`,
          ).then((until) => (until === null ? null : { kind: "snooze", until }))
        : choice;
    if (move === null) return;
    const latest = findBoardItem(readAnsweredBoardData(), row.key);
    const target = latest === null ? null : resolveInboxItemTarget(latest, environments);
    const block = latest === null ? null : inboxAnswerBlock(latest, threadRef, { environments });
    if (
      latest === null ||
      target === null ||
      (target.kind !== "thread" && target.kind !== "new") ||
      block !== null ||
      !readInboxShown() ||
      origin(latest.key) !== from ||
      inboxMoveFingerprint(latest.item) !== fingerprint ||
      destination(latest) !== routedTo
    ) {
      toastManager.add({
        type: "info",
        title: gt`Nothing was sent.`,
        description:
          block === "answered"
            ? gt`This ask is already answered.`
            : block === "working"
              ? gt`The bot is working on your answer.`
              : block === "sending"
                ? gt`Another answer for this ask is still sending.`
                : gt`This ask changed, or you left it, before the move went out.`,
      });
      return;
    }
    const settle = holdInboxMove(latest.key, {
      ...move,
      fingerprint,
      at: new Date().toISOString(),
    });
    const leavesTab = inboxAskTab(model, latest.key) !== MOVE_TAB[move.kind];
    const result = await sendAnswer({
      itemKey: latest.key,
      item: latest.item,
      target,
      text: inboxMoveAnswer(move),
    });
    settle(result.kind === "sent");
    if (result.kind === "sent") {
      if (leavesTab && card !== null && mounted.current && cardStillShown(spaceId)) {
        advance(latest.key);
      }
      return;
    }
    if (result.kind === "failed" && result.interrupted) return;
    toastManager.add({
      type: "error",
      title: gt`Couldn't send the answer.`,
      description:
        result.kind === "skipped"
          ? gt`Another answer for this ask is still sending.`
          : result.kind === "no-model"
            ? gt`${{ project: result.projectTitle }} has no model to start a thread with.`
            : (result.message ?? undefined),
    });
  };
}
