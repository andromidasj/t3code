import { useLocation, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { LayoutGridIcon } from "lucide-react";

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
import { useVisibleThreadShells } from "~/state/entities";

import { countNeedsMe, countReadyBoardItems } from "./board.logic";
import { useToggleBoard } from "./boardNavigation";
import { boardShortcutLabel } from "./boardShortcut";
import { useAnsweredBoardData } from "./boardSentAnswers";
import { useForkSettings } from "./forkSettings";

/**
 * The Board's row at the top of the sidebar, while this Mac shows the Board. Pull requests,
 * Issues and Usage stay in upstream's footer, under its Navigation entries setting.
 */
export function SidebarPagesNav() {
  const { boardEnabled } = useForkSettings();
  if (!boardEnabled) return null;
  return (
    <SidebarMenu className="mt-1">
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
    select: (location) => location.pathname === "/board",
  });
  const active = onBoardPage || boardTabShown;
  const { boardUrl } = useForkSettings();
  const board = useAnsweredBoardData(boardUrl);
  const liveCount = countNeedsMe(useVisibleThreadShells());
  const count = liveCount + countReadyBoardItems(board.data);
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
