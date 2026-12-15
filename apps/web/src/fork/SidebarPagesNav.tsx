import { useLocation, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { HouseIcon, LayoutGridIcon, OrbitIcon } from "lucide-react";

import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "~/components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useThreadRouteRef } from "~/hooks/useThreadRouteTarget";
import { cn } from "~/lib/utils";
import { selectActiveRightPanel, useRightPanelStore } from "~/rightPanelStore";
import { useProjects, useVisibleThreadShells } from "~/state/entities";

import { boardForSpace, countNeedsMe, countReadyBoardItems } from "./board.logic";
import { useBoardDestination, useToggleBoard } from "./boardNavigation";
import { boardShortcutLabel, homeShortcutLabel } from "./boardShortcut";
import { useAnsweredBoardData } from "./boardSentAnswers";
import { useForkSettings } from "./forkSettings";
import { filterSpaceThreads } from "./spacesView.logic";
import { useSpaceScope } from "./useSpaceScope";

/**
 * The Board's row at the top of the sidebar, while this Mac shows the Board. Pull requests,
 * Issues and Usage stay in upstream's footer, under its Navigation entries setting.
 */
export function SidebarPagesNav() {
  const { boardEnabled } = useForkSettings();
  const gt = useGT();
  const open = useBoardDestination();
  const { isMobile, setOpenMobile } = useSidebar();
  const view = useLocation({
    select: (l) => (l.pathname === "/board" ? l.search.boardView : null),
  });
  if (!boardEnabled) return null;
  return (
    <SidebarMenu className="mt-1 not-pointer-fine:mt-2.5 [&_button:enabled]:cursor-pointer">
      {(["home", "map"] as const).map((id) => {
        const label = id === "home" ? gt`Home` : gt`Project map`;
        return (
          <SidebarMenuItem key={id}>
            <Tooltip>
              <TooltipTrigger
                render={
                  <SidebarMenuButton
                    isActive={view === id}
                    aria-keyshortcuts={
                      id === "home" ? "Meta+Alt+Shift+H Control+Alt+Shift+H" : undefined
                    }
                    onClick={() => {
                      if (isMobile) setOpenMobile(false);
                      void open(id);
                    }}
                  />
                }
              >
                {id === "home" ? <HouseIcon /> : <OrbitIcon />}
                {label}
              </TooltipTrigger>
              <TooltipPopup side="right">
                {id === "home" ? label + " (" + homeShortcutLabel() + ")" : label}
              </TooltipPopup>
            </Tooltip>
          </SidebarMenuItem>
        );
      })}
      <SidebarBoardRow />
    </SidebarMenu>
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
    select: (location) =>
      location.pathname === "/board" &&
      location.search.boardView !== "home" &&
      location.search.boardView !== "map",
  });
  const active = onBoardPage || boardTabShown;
  const board = useAnsweredBoardData();
  const threads = useVisibleThreadShells();
  const projects = useProjects();
  // Counts what the Board shows: the active Space's threads and desks.
  const space = useSpaceScope(threads);
  const liveCount = countNeedsMe(filterSpaceThreads(space, threads));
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
              <LayoutGridIcon />
              <span className="min-w-0 flex-1 truncate">{name}</span>
              {count > 0 ? (
                <span
                  aria-hidden
                  className={cn(
                    "flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full px-1 font-semibold text-2xs tabular-nums leading-none",
                    liveCount > 0
                      ? "bg-warning/16 text-warning-foreground ring-1 ring-warning/40"
                      : "bg-sidebar-control-surface text-sidebar-muted-foreground ring-1 ring-sidebar-border",
                  )}
                >
                  {count > 99 ? "99+" : count}
                </span>
              ) : null}
            </SidebarMenuButton>
          }
        />
        <TooltipPopup side="right">{`${label} (${boardShortcutLabel()})`}</TooltipPopup>
      </Tooltip>
    </SidebarMenuItem>
  );
}
