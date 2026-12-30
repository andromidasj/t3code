import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { WorkflowIcon } from "lucide-react";

import { useWorkflowEnvironmentIds } from "~/components/workflows/useWorkflowEnvironmentIds";
import { Badge } from "~/components/ui/badge";
import { SidebarMenuButton, SidebarMenuItem, useSidebar } from "~/components/ui/sidebar";
import { cn } from "~/lib/utils";

import { FORK_SIDEBAR_ICON, FORK_SIDEBAR_TEXT, ForkSidebarMenu } from "./ForkSidebarMenu";
import { useSpacePeeked } from "./activeSpace";
import { SidebarArtifactsRow } from "./SidebarArtifactsRow";
import type { SidebarSpace } from "./spaces.logic";
import { useThreadsInboxSpace } from "./threadsInboxMode";
import { useWorkflowWaits } from "./useSpaceWorkflows";

/** The places above the threads where they are the inbox: Workflows and Artifacts. */
export function ThreadsInboxNav(props: { readonly hidden: boolean }) {
  const gt = useGT();
  const space = useThreadsInboxSpace();
  if (space === null || props.hidden) return null;
  return (
    <nav data-fork-space-slide aria-label={gt`Places`} className="pt-1 pb-2 not-pointer-fine:pt-4">
      <ForkSidebarMenu>
        <SidebarWorkflowsRow space={space} />
        <SidebarArtifactsRow />
      </ForkSidebarMenu>
    </nav>
  );
}

/**
 * The Workflows page's row, with the Space's open questions and the runs paused for a person on
 * every connected machine. A machine with more than it lists adds a "+": those runs' Space is
 * unknown.
 */
function SidebarWorkflowsRow({ space }: { readonly space: SidebarSpace }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  const available = useWorkflowEnvironmentIds().length > 0;
  const onPage = useLocation({ select: (location) => location.pathname === "/workflows" });
  const active = !useSpacePeeked() && onPage;
  const { bySpace, unlisted } = useWorkflowWaits();
  const waits = bySpace.get(space.id);
  const count = waits?.count ?? 0;
  if (!available && !onPage && count === 0) return null;
  const machines = waits?.machines ?? [];
  const unreached = machines.reduce(
    (sum, machine) => (machine.reached ? sum : sum + machine.questions + machine.paused.length),
    0,
  );
  const name = gt({ context: "sidebar link to workflow runs" })`Workflows`;
  const shown = `${count > 99 ? "99" : count}${count > 99 || unlisted > 0 ? "+" : ""}`;
  const label =
    unlisted > 0
      ? gt`Workflows, ${{ count }} waiting on you here, and ${{ more: unlisted }} more in an older run whose Space is unknown`
      : unreached > 0
        ? gt`Workflows, ${{ count }} waiting on you, ${{ unreached }} of them when last seen on a machine that can't be reached now`
        : count > 0
          ? gt`Workflows, ${{ count }} waiting on you`
          : name;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        aria-current={active ? "page" : undefined}
        aria-label={label}
        title={unlisted > 0 || unreached > 0 ? label : undefined}
        onClick={() => {
          if (isMobile) setOpenMobile(false);
          const env = (machines.find((machine) => machine.reached) ?? machines[0])?.environmentId;
          void navigate({
            to: "/workflows",
            search: { space: space.id, view: "queue", ...(env === undefined ? {} : { env }) },
          });
        }}
      >
        <WorkflowIcon aria-hidden className={FORK_SIDEBAR_ICON} />
        <span className={cn("min-w-0 flex-1 truncate", FORK_SIDEBAR_TEXT)}>{name}</span>
        {count === 0 && unlisted === 0 ? null : (
          <Badge size="sm" variant="warning" data-testid="workflows-count">
            <span className="tabular-nums">{shown}</span>
          </Badge>
        )}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
