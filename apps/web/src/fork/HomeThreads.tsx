import { Tooltip, TooltipTrigger, TooltipPopup } from "~/components/ui/tooltip";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";

import { BoardHeaderMenu } from "./boardRows";
import { activityStates, homeThreadGroups, type ActivityRow } from "./homeThreads.logic";
import { readForkLauncherEdges } from "./useLaunchedLanes";

interface HomeThreadsProps {
  threads: readonly EnvironmentThreadShell[];
  connectedIds: readonly EnvironmentId[];
  openThread: (thread: EnvironmentThreadShell) => void;
  hours: 1 | 24;
  projectNames: ReadonlyMap<string, string>;
}

const PAGE = 6;
const colors = {
  needs: "text-warning-foreground dark:text-board-decision",
  running: "text-success-foreground dark:text-board-active",
  waiting: "text-info-foreground dark:text-board-blocked",
  failed: "text-destructive-foreground",
  stopped: "text-muted-foreground",
  finished: "text-muted-foreground",
};
const rail =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-1 @lg/activity:grid-cols-[31%_minmax(0,1fr)_6rem]";
const track =
  "col-span-full row-start-2 @lg/activity:col-span-1 @lg/activity:col-start-2 @lg/activity:row-start-1";
const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const bar =
  "relative h-5 overflow-hidden rounded-sm border-r border-board-active/50 bg-muted/50 @lg/activity:h-6";
const block = "absolute inset-y-1 min-w-0.5 rounded-sm border border-current/70 bg-current/25";

function segment(row: ActivityRow, since: number, now: number) {
  const end = row.end ?? now;
  const position = (time: number) => 100 * Math.min(1, Math.max(0, (time - since) / (now - since)));
  const left = position(row.start ?? end);
  if (end < since || (row.start === null && row.end === null)) return null;
  return { left: `min(${left}%, 100% - 2px)`, width: Math.max(0, position(end) - left) + "%" };
}

function Ticks() {
  return [0, 25, 50, 75].map((tick) => (
    <span
      key={tick}
      className="absolute inset-y-0 border-l border-border"
      style={{ left: tick + "%" }}
    />
  ));
}

function RunBar({ row, since, now }: { row: ActivityRow; since: number; now: number }) {
  const gt = useGT();
  const place = segment(row, since, now);
  const range =
    row.start !== null
      ? [clock.format(row.start), row.end === null ? gt`Now` : clock.format(row.end)].join(" – ")
      : row.end !== null
        ? gt`Ended at ${{ time: clock.format(row.end) }}`
        : gt`Run time unavailable`;
  return (
    <Tooltip>
      <TooltipTrigger render={<span />} className={cn(track, colors[row.state], bar)}>
        <span className="sr-only">{range}</span>
        <Ticks />
        {place && <span className={block} style={place} />}
      </TooltipTrigger>
      <TooltipPopup>{range}</TooltipPopup>
    </Tooltip>
  );
}

/** Every run in a group on one track, the most urgent drawn on top. */
function GroupBar({
  rows,
  since,
  now,
}: {
  rows: readonly ActivityRow[];
  since: number;
  now: number;
}) {
  const gt = useGT();
  const placed = rows.flatMap((row) => {
    const place = segment(row, since, now);
    return place ? [{ row, place }] : [];
  });
  const first = Math.min(...placed.map(({ row }) => row.start ?? row.end ?? now));
  const live = placed.some(({ row }) => row.end === null);
  const last = Math.max(...placed.map(({ row }) => row.end ?? now));
  const range =
    placed.length === 0
      ? gt`Run time unavailable`
      : [clock.format(first), live ? gt`Now` : clock.format(last)].join(" – ");
  const runs = placed.length;
  return (
    <Tooltip>
      <TooltipTrigger render={<span />} className={cn(track, bar)}>
        <span className="sr-only">{range}</span>
        <Ticks />
        {placed.toReversed().map(({ row, place }) => (
          <span key={row.key} className={cn(block, colors[row.state])} style={place} />
        ))}
      </TooltipTrigger>
      <TooltipPopup>{gt`${{ runs }} runs · ${{ range }}`}</TooltipPopup>
    </Tooltip>
  );
}

// The sidebar already learns same-machine launchers. Recheck its cache on the shared minute tick.
function timeline(
  threads: HomeThreadsProps["threads"],
  connectedIds: HomeThreadsProps["connectedIds"],
  since: number,
) {
  return homeThreadGroups(threads, connectedIds, since, readForkLauncherEdges(threads));
}

export function HomeThreads({
  threads,
  connectedIds,
  hours,
  projectNames,
  openThread,
}: HomeThreadsProps) {
  const gt = useGT();
  const minute = useNowMinute();
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [rowLimits, setRowLimits] = useState<Record<string, number>>({});
  const now = Date.parse(minute + ":00Z");
  const since = now - hours * 3_600_000;
  const groups = timeline(threads, connectedIds, since);
  const projects = new Set(groups.map((group) => group.project));
  const project = projects.has(filter) ? filter : "";
  const selected = project ? groups.filter((group) => group.project === project) : groups;
  const shown = selected.slice(0, limit);
  const expandable = shown.filter((group) => group.grouped);
  const isOpen = (group: (typeof groups)[number]) =>
    expanded[group.key] ?? group.rows[0]!.state === "needs";
  const allOpen = expandable.every(isOpen);
  const labels = {
    needs: gt`Needs me`,
    running: gt`Running`,
    waiting: gt`Waiting`,
    finished: gt`Finished`,
    stopped: gt`Stopped`,
    failed: gt`Failed`,
  };

  return (
    <section className="@container/activity flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold tracking-tight">{gt`Worker activity`}</h2>
        {projects.size > 1 && (
          <div className="flex min-w-0 max-w-full [&>button]:max-w-full">
            <BoardHeaderMenu
              compact
              label={gt`Project`}
              value={project}
              onChange={(key) => {
                setFilter(key);
                setLimit(PAGE);
              }}
              options={[
                { value: "", label: gt`All projects` },
                ...Array.from(projects, (value) => ({
                  value,
                  label: projectNames.get(value) ?? gt`Unknown project`,
                })),
              ]}
            />
          </div>
        )}
        {expandable.length > 0 && (
          <Button
            variant="ghost"
            size="xs"
            onClick={() =>
              setExpanded(Object.fromEntries(expandable.map(({ key }) => [key, !allOpen])))
            }
          >
            {allOpen ? gt`Collapse all` : gt`Expand all`}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {connectedIds.length === 0
          ? gt`No connected environments.`
          : groups.length === 0
            ? gt`No active or recent runs in this window.`
            : gt`Latest run per thread. Colors show current status.`}
      </p>
      {groups.length > 0 && (
        <div className={cn(rail, "text-2xs text-muted-foreground")}>
          <span>{gt`Thread`}</span>
          <span className={cn(track, "relative h-4 font-mono tabular-nums")}>
            {[0, 1, 2, 3].map((tick) => (
              <span
                className={cn("absolute", tick > 0 && "-translate-x-1/2")}
                key={tick}
                style={{ left: tick * 25 + "%" }}
              >
                {clock.format(since + ((now - since) * tick) / 4)}
              </span>
            ))}
            <span className="absolute right-0 text-success-foreground dark:text-board-active">{gt`Now`}</span>
          </span>
          <span>{gt`Status`}</span>
        </div>
      )}
      <div className="divide-y divide-border">
        {shown.map((group) => {
          const { key, parent, rows, grouped } = group;
          const open = isOpen(group);
          const title = parent.title || gt`Untitled thread`;
          const projectName = projectNames.get(group.project);
          const rowLimit = rowLimits[key] ?? PAGE;
          return (
            <div key={key} className="py-1">
              {grouped && (
                <div className={cn(rail, "rounded-md py-1.5 text-xs hover:bg-muted")}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setExpanded({ ...expanded, [key]: !open })}
                    className="flex min-w-0 flex-col gap-0.5 text-left"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <ChevronRightIcon className={cn("size-3.5 shrink-0", open && "rotate-90")} />
                      <span className="line-clamp-2 font-medium wrap-anywhere">{title}</span>
                      <span className="max-w-1/3 truncate text-muted-foreground">
                        {projectName}
                      </span>
                    </span>
                    <span className="flex flex-wrap gap-x-2 pl-5 text-2xs tabular-nums">
                      {activityStates.map((state) => {
                        const count = rows.filter((row) => row.state === state).length;
                        return (
                          count > 0 && (
                            <span key={state} className={colors[state]}>
                              {count} {labels[state]}
                            </span>
                          )
                        );
                      })}
                    </span>
                  </button>
                  <GroupBar rows={rows} since={since} now={now} />
                  <span className="flex items-center justify-between gap-1">
                    <span
                      className={cn(colors[rows[0]!.state], "flex items-center gap-1.5 text-2xs")}
                    >
                      <span className="size-1.5 rounded-full bg-current" />
                      {labels[rows[0]!.state]}
                    </span>
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      aria-label={gt`Open ${{ title }}`}
                      onClick={() => openThread(parent)}
                    >
                      <ArrowUpRightIcon />
                    </Button>
                  </span>
                </div>
              )}
              {(!grouped || open) &&
                rows.slice(0, rowLimit).map((row) => (
                  <button
                    type="button"
                    key={row.key}
                    className={cn(
                      rail,
                      "w-full rounded-md py-1.5 text-left text-xs hover:bg-muted",
                    )}
                    onClick={() => openThread(row.thread)}
                  >
                    <span
                      className={cn(
                        "line-clamp-2 wrap-anywhere",
                        grouped &&
                          "relative pl-5 before:absolute before:top-0 before:left-1.5 before:h-1/2 before:w-2 before:rounded-bl before:border-b before:border-l before:border-muted-foreground/50",
                      )}
                    >
                      {grouped && row.key === key
                        ? gt`Orchestrator`
                        : row.thread.title || gt`Untitled thread`}
                      {!grouped && projectName && (
                        <span className="ml-2 text-2xs text-muted-foreground">{projectName}</span>
                      )}
                    </span>
                    <RunBar row={row} since={since} now={now} />
                    <span className={cn(colors[row.state], "flex items-center gap-1.5 text-2xs")}>
                      <span className="size-1.5 rounded-full bg-current" />
                      {labels[row.state]}
                    </span>
                  </button>
                ))}
              {open && rows.length > rowLimit && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setRowLimits({ ...rowLimits, [key]: rowLimit + PAGE })}
                >
                  {gt`Show more threads`}
                </Button>
              )}
            </div>
          );
        })}
      </div>
      {selected.length > PAGE && (
        <div className="flex gap-2">
          {selected.length > limit && (
            <Button variant="ghost" size="xs" onClick={() => setLimit(limit + PAGE)}>
              {gt`Show more`}
            </Button>
          )}
          {limit > PAGE && (
            <Button variant="ghost" size="xs" onClick={() => setLimit(PAGE)}>
              {gt`Show less`}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
