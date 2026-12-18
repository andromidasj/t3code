import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { toastManager } from "~/components/ui/toast";

import { useNowMinute } from "~/hooks/useNowMinute";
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
import { useSendBoardAnswer } from "./boardAnswerSend";
import { BOARD_PATH } from "./boardNavigation";
import { openBoardPanel } from "./boardPanelStore";
import {
  readBoardAnswerRoute,
  useAnsweredBoardData,
  useBoardSentAnswers,
} from "./boardSentAnswers";
import { useForkSettings } from "./forkSettings";
import {
  buildInbox,
  EMPTY_INBOX,
  inboxAskTab,
  filterInbox,
  inboxFacets,
  inboxTabItems,
  nextInboxAsk,
  resolveInboxFilter,
  type InboxModel,
  type InboxTab,
} from "./inbox.logic";
import { readInboxMove, useInboxMoveRecords, writeInboxMove } from "./inboxMoves";
import { inboxMoveAnswer, inboxMoveFingerprint, type InboxMove } from "./inboxMoves.logic";
import {
  INBOX_PATH,
  rememberInboxOpened,
  useActiveSpaceViewKey,
  useInboxFilter,
  useInboxUiStore,
  useSidebarView,
} from "./inboxView";
import { filterSpaceThreads } from "./spacesView.logic";
import { readForkLauncherEdges } from "./useLaunchedLanes";
import { useSpaceScope } from "./useSpaceScope";

/**
 * The shown Space's Inbox, narrowed the way the Board and Home are (useSpaceScope), before its
 * domain and label picks. Inactive, it reads nothing and stays empty.
 */
export function useUnfilteredInboxModel(active: boolean): InboxModel {
  const board = useAnsweredBoardData(active);
  const threads = useQuietThreadShells();
  const projects = useProjects();
  const space = useSpaceScope(threads);
  const [sent] = useBoardSentAnswers();
  const moves = useInboxMoveRecords();
  const localLastVisitedAt = useUiStateStore((store) => store.threadLastVisitedAtById);
  const { threadPlacementOverrides } = useForkSettings();
  const nowMinute = useNowMinute();
  if (!active) return EMPTY_INBOX;
  return buildInbox({
    data: boardForSpace(board.data, projects, space),
    sent,
    moves,
    threads: filterSpaceThreads(space, threads),
    rules: {
      now: `${nowMinute}:00.000Z`,
      localLastVisitedAt,
      placementOverrides: threadPlacementOverrides,
      launchedLanes: readForkLauncherEdges(threads),
    },
  });
}

/**
 * The shown Space's Inbox with its domain and label picks applied, as every list and count shows
 * it; `all` is the Inbox before the picks, for their chips.
 */
export function useInbox(active: boolean) {
  const all = useUnfilteredInboxModel(active);
  const [saved, setFilter] = useInboxFilter(useActiveSpaceViewKey());
  const filter = resolveInboxFilter(saved, inboxFacets(all, "needs", saved));
  return { all, model: filterInbox(all, filter), filter, setFilter };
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
export function inboxTargetIsThread(
  target: BoardAnswerTarget,
  threadRef: ScopedThreadRef,
): boolean {
  return (
    target.kind === "thread" &&
    boardDestinationKey(target) === boardDestinationKey({ kind: "thread", ...threadRef })
  );
}

/**
 * Opens a Board item as the Inbox shows it: over the thread its answers go to (the item's, else
 * its desk's), in the Inbox tab it was opened from. An item whose answers would start a new
 * thread, or have nowhere to go, opens on the Board, whose answer form starts that thread or says
 * why. Either way it counts as read.
 */
export function useOpenInboxItem() {
  const navigate = useNavigate();
  const router = useRouter();
  const { environments } = useEnvironments();
  const [view, setView] = useSidebarView(useActiveSpaceViewKey());
  return async (
    row: BoardItemRow,
    options: { readonly replace?: boolean; readonly tab?: InboxTab } = {},
  ) => {
    rememberInboxOpened(row.key, row.item);
    // The item view shows only beside the Inbox; a list reached by Back may sit beside Threads.
    if (view !== "inbox") setView("inbox");
    const target = resolveInboxItemTarget(row, environments);
    if (target.kind === "thread") {
      const tab = options.tab ?? router.state.location.search.inboxTab;
      await navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: target.environmentId, threadId: target.threadId },
        search: {
          inboxItem: row.key,
          ...(tab === undefined || tab === "needs" ? {} : { inboxTab: tab }),
        },
        replace: options.replace ?? false,
      });
      return;
    }
    openBoardPanel({ kind: "item", key: row.key });
    await navigate({ to: BOARD_PATH });
  };
}

/** Opens a thread from the Inbox the normal way, with no item over it. */
export function useOpenInboxThread() {
  const navigate = useNavigate();
  return (ref: { readonly environmentId: string; readonly threadId: string }) =>
    navigate({
      to: "/$environmentId/$threadId",
      params: scopeThreadRef(EnvironmentId.make(ref.environmentId), ThreadId.make(ref.threadId)),
    });
}

/**
 * Opens the ask after `answeredKey` in its tab once it is answered, reading the list as it stood
 * before the answer moved it. Stays put when it was the last one, or when the user has already
 * moved on from the answered ask.
 */
export function useInboxAdvance(model: InboxModel) {
  const openItem = useOpenInboxItem();
  const router = useRouter();
  return (answeredKey: string) => {
    const { search } = router.state.location;
    if (search.inboxItem !== answeredKey) return;
    const next = nextInboxAsk(inboxTabItems(model, search.inboxTab ?? "needs"), answeredKey);
    if (next !== null) void openItem(next.row);
  };
}

/** Back to the main list from an open ask, on its tab, with that ask's row focused. */
export function useBackToInboxList() {
  const navigate = useNavigate();
  const router = useRouter();
  return () => {
    const { inboxItem, inboxTab } = router.state.location.search;
    useInboxUiStore.setState({ focusKey: inboxItem ?? null });
    void navigate({ to: INBOX_PATH, search: inboxTab === undefined ? {} : { inboxTab } });
  };
}

const MOVE_TAB: Readonly<Record<InboxMove["kind"], InboxTab>> = {
  snooze: "snoozed",
  park: "parked",
  unpark: "needs",
};

/**
 * Snoozes, parks or unparks an ask: moves it in the Inbox at once, then sends its Board answer
 * once, as the answer buttons do. An open ask that leaves its tab opens the next one, as an
 * answer does. A failed send puts the ask back and says why.
 */
export function useMoveInboxAsk(model: InboxModel) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const sendAnswer = useSendBoardAnswer();
  const advance = useInboxAdvance(model);
  return async (row: BoardItemRow, move: InboxMove): Promise<void> => {
    const target = resolveInboxItemTarget(row, environments);
    if (target.kind !== "thread" && target.kind !== "new") {
      toastManager.add({ type: "error", title: gt`This ask's answers have nowhere to go yet.` });
      return;
    }
    const previous = readInboxMove(row.key);
    writeInboxMove(row.key, {
      ...move,
      fingerprint: inboxMoveFingerprint(row.item),
      at: new Date().toISOString(),
    });
    if (inboxAskTab(model, row.key) !== MOVE_TAB[move.kind]) advance(row.key);
    const result = await sendAnswer({
      itemKey: row.key,
      item: row.item,
      target,
      text: inboxMoveAnswer(move),
    });
    if (result.kind === "sent") return;
    writeInboxMove(row.key, previous);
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
