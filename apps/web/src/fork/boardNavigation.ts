import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate, type AnyRouter } from "@tanstack/react-router";

import { isAppModalPage } from "~/components/sidebar/mainAppLocation";
import { withoutAssistantCitationHash } from "~/lib/assistantCitationNavigation";
import {
  useRightPanelStore,
  type RightPanelSurface,
  type ThreadRightPanelState,
} from "~/rightPanelStore";
import { resolveThreadRouteRef } from "~/threadRoutes";

import { boardViewSearch } from "./board.logic";
import { closeBoardPanel } from "./boardPanelStore";
import { useBoardEnvironment } from "./boardSource";
import { useForkSettings } from "./forkSettings";
import { INBOX_PATH, readInboxShown, useInboxShown } from "./inboxView";

export const BOARD_PATH = "/board";

// The page the Board's Back button and its shortcut return to.
let boardReturnHref: string | null = null;

/** Remembers the last page outside the Board and Settings or Usage, for leaving the Board. */
export function startBoardReturnTracking(router: AnyRouter): () => void {
  const record = () => {
    const { pathname, href } = router.state.location;
    if (pathname === BOARD_PATH || isAppModalPage(pathname)) return;
    boardReturnHref = withoutAssistantCitationHash(href);
  };
  record();
  return router.subscribe("onResolved", record);
}

export function useBoardDestination() {
  const navigate = useNavigate();
  const [environment] = useBoardEnvironment();
  return (boardView: "home" | "all") => {
    closeBoardPanel();
    return navigate({
      to: BOARD_PATH,
      search: (previous) => ({
        ...boardViewSearch(previous, boardView),
        boardDesk: previous.boardDesk,
        boardEnvironment: previous.boardEnvironment ?? (environment || undefined),
      }),
    });
  };
}

export function useLeaveBoard() {
  const navigate = useNavigate();
  return () => navigate({ href: boardReturnHref ?? "/" });
}

/** The server thread the router shows now, or null on any other page. */
function routeThreadRefOf(router: AnyRouter): ScopedThreadRef | null {
  return resolveThreadRouteRef(router.state.matches.at(-1)?.params ?? {});
}

/**
 * The Board button and shortcut: on a thread, the Board tab beside it opens or closes; on the
 * Board, back to where it came from; anywhere else, the Board page. While the Space shows its
 * Inbox, the Inbox's list instead.
 */
export function useToggleBoard(router: AnyRouter) {
  const navigate = useNavigate();
  const leaveBoard = useLeaveBoard();
  const open = useBoardDestination();
  return () => {
    if (readInboxShown()) {
      if (router.state.location.pathname !== INBOX_PATH) void navigate({ to: INBOX_PATH });
      return;
    }
    if (router.state.location.pathname === BOARD_PATH) {
      if (router.state.location.search.boardView === "home") void open("all");
      else void leaveBoard();
      return;
    }
    const threadRef = routeThreadRefOf(router);
    if (threadRef !== null) useRightPanelStore.getState().toggleBoard(threadRef);
    else void navigate({ to: BOARD_PATH });
  };
}

/**
 * Opens the Board tab from the right panel's + menu; undefined while this Mac has no Board, or
 * the Space shows its Inbox instead.
 */
export function useAddBoardSurface(threadRef: ScopedThreadRef | null): (() => void) | undefined {
  const { boardEnabled } = useForkSettings();
  const inboxShown = useInboxShown();
  if (!boardEnabled || inboxShown || threadRef === null) return undefined;
  return () => useRightPanelStore.getState().openBoard(threadRef);
}

const isBoardSurface = (surface: RightPanelSurface) => surface.kind === "board";

/** The tabs the right panel hides while the Space shows its Inbox: its Board (withoutBoardTab). */
export const boardTabHidden = (inboxShown: boolean) => (inboxShown ? isBoardSurface : undefined);

/**
 * The panel without its Board tab while the Space shows its Inbox (see useInboxShown): another
 * tab stands in for a shown Board, or the panel closes with none. Its launcher stays open.
 */
export function withoutBoardTab<State extends ThreadRightPanelState | null>(
  state: State,
  inboxShown: boolean,
): State {
  if (!inboxShown || state === null || !state.surfaces.some(isBoardSurface)) return state;
  const surfaces = state.surfaces.filter((surface) => !isBoardSurface(surface));
  if (
    state.activeSurfaceId === null ||
    surfaces.some((surface) => surface.id === state.activeSurfaceId)
  ) {
    return { ...state, surfaces };
  }
  const fallback = surfaces[0];
  return fallback === undefined
    ? { ...state, surfaces, activeSurfaceId: null, isOpen: false }
    : { ...state, surfaces, activeSurfaceId: fallback.id };
}
