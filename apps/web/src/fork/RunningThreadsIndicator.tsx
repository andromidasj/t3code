import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";

import { EnvironmentMachineIcon } from "~/components/EnvironmentMachineIcon";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import { RelativeTime } from "~/components/RelativeTime";
import { Badge } from "~/components/ui/badge";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useSidebar } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { useProjects, useQuietThreadShells } from "~/state/entities";
import {
  useEnvironmentIdentities,
  useEnvironmentMachines,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { buildThreadRouteParams } from "~/threadRoutes";

import { useForkSettings } from "./forkSettings";
import { RUNNING_TEXT_CLASS } from "./runningLook";
import {
  buildRunningThreads,
  runningThreadsBreakdown,
  type RunningThreadGroup,
  type RunningThreadRow,
} from "./runningThreads.logic";

/**
 * The count of threads working right now, across every connected machine, at the right end of the
 * sidebar's title row, and the popover that lists them by machine. Nothing while none run, and
 * nothing with the sidebar hierarchy off. `onBackdrop` when the row has a picture behind it.
 */
export function RunningThreadsIndicator(props: { readonly onBackdrop?: boolean }) {
  const { sidebarHierarchyEnabled } = useForkSettings();
  return sidebarHierarchyEnabled ? <RunningThreadsPill {...props} /> : null;
}

function useRunningThreads() {
  const gt = useGT();
  const { threadPlacementOverrides } = useForkSettings();
  const threads = useQuietThreadShells();
  const environments = useEnvironmentIdentities();
  const machines = useEnvironmentMachines();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  return buildRunningThreads({
    threads,
    labelByEnvironmentId: new Map(
      environments.map((environment) => [environment.environmentId, environment.label] as const),
    ),
    machineByEnvironmentId: machines,
    primaryEnvironmentId,
    fallbackLabel: gt({ context: "machine location" })`Remote`,
    placementOverrides: threadPlacementOverrides,
  });
}

function RunningThreadsPill(props: { readonly onBackdrop?: boolean }) {
  const gt = useGT();
  const model = useRunningThreads();
  if (model.totalCount === 0) return null;
  const machineCount = model.groups.length;
  return (
    <RunningThreadsPopover
      onBackdrop={props.onBackdrop ?? false}
      totalCount={model.totalCount}
      tooltip={
        machineCount > 1
          ? gt`${{ count: model.totalCount }} running across ${{ machines: machineCount }} machines (${{ breakdown: runningThreadsBreakdown(model) }})`
          : gt`${{ count: model.totalCount }} running`
      }
    />
  );
}

/** Its own component, so a thread change that leaves the count alone does not render it again. */
function RunningThreadsPopover(props: {
  readonly onBackdrop: boolean;
  readonly totalCount: number;
  readonly tooltip: string;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <div className="relative z-10 ml-auto shrink-0 [-webkit-app-region:no-drag]">
      <SharedTooltipTrigger
        render={<span className="flex shrink-0" />}
        label={props.tooltip}
        side="bottom"
        disabled={open}
      >
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={
              <button
                type="button"
                data-testid="running-threads-pill"
                aria-label={gt`${{ count: props.totalCount }} running threads`}
                className={cn(
                  "flex h-6 cursor-pointer items-center gap-1.5 rounded-full border px-2 text-xs tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset",
                  props.onBackdrop
                    ? "border-white/30 text-white/90 hover:bg-white/10 hover:text-white focus-visible:ring-white"
                    : "border-sidebar-border text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-ring",
                  open &&
                    (props.onBackdrop
                      ? "bg-white/10 text-white"
                      : "bg-sidebar-row-hover text-sidebar-foreground"),
                )}
              />
            }
          >
            <span className={cn("inline-flex", !props.onBackdrop && RUNNING_TEXT_CLASS)}>
              <Spinner aria-hidden role="presentation" size="xs" />
            </span>
            <span>{props.totalCount}</span>
          </PopoverTrigger>
          <PopoverPopup
            side="bottom"
            align="end"
            width="md"
            padding="compact"
            collisionAvoidance={{ side: "flip", align: "shift" }}
            aria-label={gt`Running now`}
          >
            <RunningThreadsList onClose={() => setOpen(false)} />
          </PopoverPopup>
        </Popover>
      </SharedTooltipTrigger>
    </div>
  );
}

/** Mounted only while the popover is open. */
function RunningThreadsList(props: { readonly onClose: () => void }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  const model = useRunningThreads();
  const projects = useProjects();
  const projectByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );
  const openThread = (row: RunningThreadRow) => {
    props.onClose();
    if (isMobile) setOpenMobile(false);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(row.thread.environmentId, row.thread.id)),
    });
  };
  return (
    <div data-testid="running-threads-popover" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="font-medium text-sm">
          {gt({ context: "popover title, threads working right now" })`Running now`}
        </span>
        <Badge size="sm" variant="secondary">
          {model.totalCount}
        </Badge>
      </div>
      {model.groups.map((group) => (
        <MachineGroup
          key={group.environmentId}
          group={group}
          projectByKey={projectByKey}
          onOpen={openThread}
        />
      ))}
    </div>
  );
}

function MachineGroup(props: {
  readonly group: RunningThreadGroup;
  readonly projectByKey: ReadonlyMap<string, Parameters<typeof ProjectFavicon>[0]["project"]>;
  readonly onOpen: (row: RunningThreadRow) => void;
}) {
  const { group } = props;
  return (
    <section
      data-testid={`running-threads-group-${group.environmentId}`}
      className="flex flex-col gap-0.5"
    >
      <div className="flex items-center gap-1.5 px-1 text-muted-foreground text-xs">
        <EnvironmentMachineIcon aria-hidden kind={group.machine} className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-medium">{group.label}</span>
        <Badge size="sm" variant="secondary">
          {group.threads.length}
        </Badge>
      </div>
      {group.threads.map((row) => (
        <ThreadRow
          key={row.key}
          row={row}
          project={props.projectByKey.get(
            `${row.thread.environmentId as EnvironmentId}:${row.thread.projectId}`,
          )}
          onOpen={props.onOpen}
        />
      ))}
    </section>
  );
}

function ThreadRow(props: {
  readonly row: RunningThreadRow;
  readonly project: Parameters<typeof ProjectFavicon>[0]["project"] | undefined;
  readonly onOpen: (row: RunningThreadRow) => void;
}) {
  const gt = useGT();
  const { row, project } = props;
  const title = row.thread.title.trim() === "" ? gt`Untitled thread` : row.thread.title;
  return (
    <button
      type="button"
      data-testid="running-thread-row"
      className="flex h-7 w-full cursor-pointer items-center gap-2 rounded-sm px-1 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onClick={() => props.onOpen(row)}
    >
      <span className="flex size-4 shrink-0 items-center justify-center">
        {project === undefined ? (
          <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground/60" />
        ) : (
          <ProjectFavicon project={project} className="size-3.5" />
        )}
      </span>
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {row.background ? (
        <Badge size="sm" variant="outline">
          {gt({ context: "short tag, a bot's background thread" })`Background`}
        </Badge>
      ) : null}
      <span className="shrink-0 whitespace-nowrap text-right text-muted-foreground text-xs tabular-nums">
        <RelativeTime timestamp={row.since} />
      </span>
    </button>
  );
}
