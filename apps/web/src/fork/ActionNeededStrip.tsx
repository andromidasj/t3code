import { useGT, part, plural } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { ProjectFavicon, type ProjectFaviconProject } from "~/components/ProjectFavicon";
import { RelativeTime } from "~/components/RelativeTime";
import { TopStatusIcon } from "~/components/sidebar/SidebarThreadRow";
import { Badge } from "~/components/ui/badge";
import { cn } from "~/lib/utils";

import type { ActionNeededRow, ActionNeededThread } from "./actionNeeded.logic";
import { SpaceTag } from "./spaceLook";
import type { SidebarSpace } from "./spaces.logic";
import { useWorkstreamsMode } from "./workstreamsMode";

type Row = ActionNeededRow<ActionNeededThread>;

// The sidebar row's Approval and Input status colors.
const KIND_BADGE_CLASS = {
  approval: "bg-warning-surface text-warning-foreground",
  input: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-300",
} as const;

/**
 * Background threads waiting on the user that the sidebar does not show right now, above the
 * list. Takes no room while there are none.
 */
export function ActionNeededStrip(props: {
  readonly rows: readonly Row[];
  readonly projectByKey: ReadonlyMap<string, ProjectFaviconProject>;
  readonly spaceById: ReadonlyMap<string, SidebarSpace>;
  readonly onOpen: (row: Row) => void;
}) {
  const gt = useGT();
  const { rows } = props;
  // The overview lists this Space's; the other Spaces' wait behind one line.
  const folds = useWorkstreamsMode();
  const [open, setOpen] = useState(false);
  if (rows.length === 0) return null;
  const approvals = rows.filter((row) => row.kind === "approval").length;
  const inputs = rows.length - approvals;
  const summary =
    approvals > 0 && inputs > 0
      ? gt({ context: "how the waiting threads are ordered" })`approvals first`
      : approvals > 0
        ? gt`${plural({ count: approvals }, { one: part`${{ count: approvals }} approval`, other: part`${{ count: approvals }} approvals` })}`
        : gt`${plural({ count: inputs }, { one: part`${{ count: inputs }} question`, other: part`${{ count: inputs }} questions` })}`;
  const heading = (
    <>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
      <span className="font-medium text-sidebar-foreground">
        {folds
          ? gt({
              context: "sidebar strip of other Spaces' threads waiting on the user",
            })`In other Spaces`
          : gt({ context: "sidebar strip of threads waiting on the user" })`Action needed`}
      </span>
      <Badge size="sm" variant="warning">
        {rows.length}
      </Badge>
      <span className="ms-auto truncate text-2xs text-sidebar-muted-foreground">{summary}</span>
    </>
  );
  return (
    <section
      data-testid="action-needed-strip"
      aria-label={gt`Action needed`}
      // Under the saved views, whose chips can wrap down to it, it keeps the gap it leaves the list.
      className="mx-2 mb-1.5 overflow-hidden [[data-testid=sidebar-filter-bar]+&]:mt-1.5 rounded-lg border border-sidebar-border bg-sidebar-control-surface/50"
    >
      {folds ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
        >
          {heading}
          <ChevronDownIcon
            aria-hidden
            className={cn("size-3 shrink-0 text-sidebar-muted-foreground", !open && "-rotate-90")}
          />
        </button>
      ) : (
        <div className="flex h-7 items-center gap-1.5 px-2.5 text-xs">{heading}</div>
      )}
      {folds && !open ? null : (
        <ul className="flex max-h-64 flex-col gap-px overflow-y-auto px-1 pb-1">
          {rows.map((row) => (
            <ActionNeededRowView
              key={row.key}
              row={row}
              project={
                row.parent === null
                  ? (props.projectByKey.get(projectKeyOf(row.thread)) ?? null)
                  : (props.projectByKey.get(projectKeyOf(row.parent)) ?? null)
              }
              space={row.spaceId === null ? null : (props.spaceById.get(row.spaceId) ?? null)}
              onOpen={props.onOpen}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

const projectKeyOf = (thread: ActionNeededThread) => `${thread.environmentId}:${thread.projectId}`;

function ActionNeededRowView(props: {
  readonly row: Row;
  readonly project: ProjectFaviconProject | null;
  readonly space: SidebarSpace | null;
  readonly onOpen: (row: Row) => void;
}) {
  const gt = useGT();
  const { row, project, space } = props;
  const title = row.thread.title.trim() === "" ? gt`Untitled thread` : row.thread.title;
  const parentTitle =
    row.parent === null
      ? null
      : row.parent.title.trim() === ""
        ? gt`Untitled thread`
        : row.parent.title;
  const approval = row.kind === "approval";
  const kindLabel = approval
    ? gt({ context: "thread status: needs approval" })`Approval`
    : gt({ context: "thread status: needs user input" })`Input`;
  return (
    <li className="list-none">
      <button
        type="button"
        data-testid="action-needed-row"
        data-kind={row.kind}
        data-thread-key={row.key}
        aria-label={gt`${{ kind: kindLabel }}: ${{ title }}`}
        className="group/action flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-start outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={() => props.onOpen(row)}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              className={cn(
                "inline-flex h-4.5 shrink-0 items-center gap-1 rounded-sm px-1 text-2xs font-medium",
                KIND_BADGE_CLASS[row.kind],
              )}
            >
              <TopStatusIcon icon={row.kind} className="size-3" />
              {kindLabel}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm text-sidebar-foreground">{title}</span>
          </span>
          <span className="flex min-w-0 items-center gap-1 text-2xs text-sidebar-muted-foreground">
            {project !== null ? (
              <ProjectFavicon project={project} className="size-3 shrink-0" />
            ) : null}
            {parentTitle !== null ? <span className="min-w-0 truncate">{parentTitle}</span> : null}
            {space !== null ? <SpaceTag space={space} data-testid="action-needed-space" /> : null}
            {project !== null || parentTitle !== null || space !== null ? (
              <span aria-hidden className="shrink-0">
                ·
              </span>
            ) : null}
            <span className="shrink-0 tabular-nums">
              <RelativeTime timestamp={row.thread.updatedAt} />
            </span>
          </span>
        </span>
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 shrink-0 text-sidebar-muted-foreground transition-transform group-hover/action:translate-x-0.5 motion-reduce:transform-none motion-reduce:transition-none"
        />
      </button>
    </li>
  );
}
