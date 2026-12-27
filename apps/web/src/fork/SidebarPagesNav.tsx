import { useLocation, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { HouseIcon, LayoutGridIcon } from "lucide-react";

import { SidebarMenuButton, SidebarMenuItem, useSidebar } from "~/components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useThreadRouteRef } from "~/hooks/useThreadRouteTarget";
import { cn } from "~/lib/utils";
import { selectActiveRightPanel, useRightPanelStore } from "~/rightPanelStore";
import { useProjects, useVisibleThreadShells } from "~/state/entities";

import { isBlockedUnseen } from "./blockedThread.logic";
import { useBlockedThreadRules } from "./useBlockedThreadRules";
import { boardForSpace, countNeedsMe, countReadyBoardItems } from "./board.logic";
import { useBoardDestination, useToggleBoard } from "./boardNavigation";
import { boardShortcutLabel, homeShortcutLabel } from "./boardShortcut";
import { useAnsweredBoardData } from "./boardSentAnswers";
import { FORK_SIDEBAR_ICON, FORK_SIDEBAR_TEXT, ForkSidebarMenu } from "./ForkSidebarMenu";
import { InboxCountChip } from "./InboxCountChip";
import { useBoardPagesMode } from "./inboxView";
import { SidebarArtifactsRow } from "./SidebarArtifactsRow";
import { filterSpaceThreads } from "./spacesView.logic";
import { useSpaceScope } from "./useSpaceScope";

/**
 * Home, the Board's and Artifacts' rows at the top of the sidebar, while this Mac shows the Board; none in
 * Inbox mode, where the Inbox stands in for both. Pull requests, Issues and Usage stay in
 * upstream's footer, under its Navigation entries setting.
 */
export function SidebarPagesNav() {
  const boardPages = useBoardPagesMode();
  const gt = useGT();
  const open = useBoardDestination();
  const { isMobile, setOpenMobile } = useSidebar();
  const view = useLocation({
    select: (l) => (l.pathname === "/board" ? l.search.boardView : null),
  });
  if (!boardPages) return null;
  return (
    <ForkSidebarMenu className="mt-1 not-pointer-fine:mt-2.5">
      <SidebarMenuItem>
        <Tooltip>
          <TooltipTrigger
            render={
              <SidebarMenuButton
                isActive={view === "home"}
                aria-keyshortcuts="Meta+Alt+Shift+H Control+Alt+Shift+H"
                onClick={() => {
                  if (isMobile) setOpenMobile(false);
                  void open("home");
                }}
              />
            }
          >
            <HouseIcon className={FORK_SIDEBAR_ICON} />
            <span className={FORK_SIDEBAR_TEXT}>{gt`Home`}</span>
          </TooltipTrigger>
          <TooltipPopup side="right">{gt`Home` + " (" + homeShortcutLabel() + ")"}</TooltipPopup>
        </Tooltip>
      </SidebarMenuItem>
      <SidebarBoardRow />
      <SidebarArtifactsRow />
    </ForkSidebarMenu>
  );
}

/**
 * The Board's row, with how many things wait on the user. On a thread it opens the Board tab
 * beside it, and shows as active while that tab does.
 */
function SidebarBoardRow() {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebar();
  const toggleBoard = useToggleBoard(useRouter());
  const threadRef = useThreadRouteRef();
  const boardTabShown = useRightPanelStore(
    (state) => selectActiveRightPanel(state.byThreadKey, threadRef) === "board",
  );
  const onBoardPage = useLocation({
    select: (location) => location.pathname === "/board" && location.search.boardView !== "home",
  });
  const active = onBoardPage || boardTabShown;
  const board = useAnsweredBoardData();
  const threads = useVisibleThreadShells();
  const blockedRules = useBlockedThreadRules(threads);
  const projects = useProjects();
  // Counts what the Board shows: the active Space's threads and desks.
  const space = useSpaceScope(threads);
  const liveCount = countNeedsMe(filterSpaceThreads(space, threads), (thread) =>
    isBlockedUnseen(thread, blockedRules),
  );
  const count = liveCount + countReadyBoardItems(boardForSpace(board.data, projects, space));
  const name = gt({ context: "sidebar link to the board of active threads" })`Board`;
  const label = count > 0 ? gt`Board, ${{ count }} need you` : name;
  return (
    <SidebarMenuItem>
      <Tooltip>
        <TooltipTrigger
          render={
            <SidebarMenuButton
              isActive={active}
              aria-label={label}
              onClick={() => {
                if (isMobile) setOpenMobile(false);
                toggleBoard();
              }}
            >
              <LayoutGridIcon className={FORK_SIDEBAR_ICON} />
              <span className={cn("min-w-0 flex-1 truncate", FORK_SIDEBAR_TEXT)}>{name}</span>
              {count > 0 ? (
                <InboxCountChip count={count} tone={liveCount > 0 ? "warning" : undefined} />
              ) : null}
            </SidebarMenuButton>
          }
        />
        <TooltipPopup side="right">{`${label} (${boardShortcutLabel()})`}</TooltipPopup>
      </Tooltip>
    </SidebarMenuItem>
  );
}
