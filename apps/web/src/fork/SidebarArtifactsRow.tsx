import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { LayersIcon } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { SidebarMenuButton, SidebarMenuItem, useSidebar } from "~/components/ui/sidebar";
import { cn } from "~/lib/utils";

import { focusArtifactList } from "./artifactKeys";
import { ARTIFACTS_PATH } from "./artifactsView";
import { FORK_SIDEBAR_ICON, FORK_SIDEBAR_TEXT } from "./ForkSidebarMenu";
import { useSpacePeeked } from "./shownSpace";
import { useArtifacts } from "./useArtifacts";

/** The Artifacts page's row, with how many of the Space's changed since the user looked. */
export function SidebarArtifactsRow() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  const { changed } = useArtifacts();
  const onPage = useLocation({ select: (location) => location.pathname === ARTIFACTS_PATH });
  const onList = useLocation({
    select: (location) =>
      location.pathname === ARTIFACTS_PATH && location.search.artifact === undefined,
  });
  const peeked = useSpacePeeked();
  const active = onPage && !peeked;
  const name = gt({ context: "sidebar link to the pages, plans and images bots made" })`Artifacts`;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        aria-current={active ? "page" : undefined}
        aria-label={changed === 0 ? name : gt`Artifacts, ${{ count: changed }} changed`}
        onClick={() => {
          if (isMobile) setOpenMobile(false);
          void navigate({ to: ARTIFACTS_PATH });
          if (onList) focusArtifactList();
        }}
      >
        <LayersIcon aria-hidden className={FORK_SIDEBAR_ICON} />
        <span className={cn("min-w-0 flex-1 truncate", FORK_SIDEBAR_TEXT)}>{name}</span>
        {changed === 0 ? null : (
          <Badge size="sm" variant="outline">
            <span className="tabular-nums">{changed > 99 ? "99+" : changed}</span>
          </Badge>
        )}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
