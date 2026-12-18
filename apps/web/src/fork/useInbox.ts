import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";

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
import { BOARD_PATH } from "./boardNavigation";
import { openBoardPanel } from "./boardPanelStore";
import {
  readBoardAnswerRoute,
  useAnsweredBoardData,
  useBoardSentAnswers,
} from "./boardSentAnswers";
import { useForkSettings } from "./forkSettings";
import { buildInbox, EMPTY_INBOX, nextNeedsYou, type InboxModel } from "./inbox.logic";
import { filterSpaceThreads } from "./spacesView.logic";
import { readForkLauncherEdges } from "./useLaunchedLanes";
import { useSpaceScope } from "./useSpaceScope";

/**
 * The shown Space's Inbox, narrowed the way the Board and Home are (useSpaceScope). Inactive, it
 * reads nothing and stays empty.
 */
export function useInboxModel(active: boolean): InboxModel {
  const board = useAnsweredBoardData(active);
  const threads = useQuietThreadShells();
  const projects = useProjects();
  const space = useSpaceScope(threads);
  const [sent] = useBoardSentAnswers();
  const localLastVisitedAt = useUiStateStore((store) => store.threadLastVisitedAtById);
  const { threadPlacementOverrides } = useForkSettings();
  const nowMinute = useNowMinute();
  if (!active) return EMPTY_INBOX;
  return buildInbox({
    data: boardForSpace(board.data, projects, space),
    sent,
    threads: filterSpaceThreads(space, threads),
    rules: {
      now: `${nowMinute}:00.000Z`,
      localLastVisitedAt,
      placementOverrides: threadPlacementOverrides,
      launchedLanes: readForkLauncherEdges(threads),
    },
  });
}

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
 * its desk's). An item whose answers would start a new thread, or have nowhere to go, opens on
 * the Board, whose answer form starts that thread or says why.
 */
export function useOpenInboxItem() {
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  return async (row: BoardItemRow, options: { readonly replace?: boolean } = {}) => {
    const target = resolveInboxItemTarget(row, environments);
    if (target.kind === "thread") {
      await navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: target.environmentId, threadId: target.threadId },
        search: { inboxItem: row.key },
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
 * Opens the Needs you item after `answeredKey` once it is answered, reading the list as it stood
 * before the answer moved it. Stays put when it was the last one, or when the user has already
 * moved on from the answered item.
 */
export function useInboxAdvance(model: InboxModel) {
  const openItem = useOpenInboxItem();
  const router = useRouter();
  return (answeredKey: string) => {
    if (router.state.location.search.inboxItem !== answeredKey) return;
    const next = nextNeedsYou(model.needs, answeredKey);
    if (next !== null) void openItem(next.row);
  };
}
