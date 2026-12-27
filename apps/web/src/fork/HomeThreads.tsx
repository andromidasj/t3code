import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, ChevronDownIcon } from "lucide-react";
import { memo, useState } from "react";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useNowMinute } from "~/hooks/useNowMinute";
import { usePrimarySettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { formatShortTimestamp } from "~/timestampFormat";

import type { BlockedThreadRules } from "./blockedThread.logic";
import { BoardHeaderMenu, BoardSectionTitle, needsYouLabel } from "./boardRows";
import { RUNNING_TEXT_CLASS } from "./runningLook";
import { activityStates, homeThreadGroups, type ActivityRow } from "./homeThreads.logic";
import { useBlockedThreadRules } from "./useBlockedThreadRules";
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
  needs: "text-warning-foreground",
  running: RUNNING_TEXT_CLASS,
  waiting: "text-violet-600 dark:text-violet-300/90",
  failed: "text-destructive-foreground",
  stopped: "text-muted-foreground",
  finished: "text-muted-foreground",
};
const rail =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-1 @lg/activity:grid-cols-[31%_minmax(0,1fr)_6rem]";
const track =
  "col-span-full row-start-2 @lg/activity:col-span-1 @lg/activity:col-start-2 @lg/activity:row-start-1";
const bar =
  "relative h-5 overflow-hidden rounded-sm border-r border-foreground/25 bg-muted/50 @lg/activity:h-6";
const block = "absolute inset-y-1 min-w-0.5 rounded-sm border border-current/70 bg-current/25";

type RunSpan = Pick<ActivityRow, "state" | "start" | "end">;

function segment(row: RunSpan, since: number, now: number) {
  const end = row.end ?? now;
  const position = (time: number) => 100 * Math.min(1, Math.max(0, (time - since) / (now - since)));
  const left = position(row.start ?? end);
  if (end < since || (row.start === null && row.end === null)) return null;
  return { left: `min(${left}%, 100% - 2px)`, width: Math.max(0, position(end) - left) + "%" };
}

const timeOfDay = (time: number, format: TimestampFormat) =>
  formatShortTimestamp(new Date(time).toISOString(), format);

function Ticks() {
  return [0, 25, 50, 75].map((tick) => (
    <span
      key={tick}
      className="absolute inset-y-0 border-l border-border"
      style={{ left: tick + "%" }}
    />
  ));
}

function RunBar({
  since,
  now,
  timestampFormat,
  ...row
}: RunSpan & { since: number; now: number; timestampFormat: TimestampFormat }) {
  const gt = useGT();
  const clock = (time: number) => timeOfDay(time, timestampFormat);
  const place = segment(row, since, now);
  const range =
    row.start !== null
      ? [clock(row.start), row.end === null ? gt`Now` : clock(row.end)].join(" – ")
      : row.end !== null
        ? gt`Ended at ${{ time: clock(row.end) }}`
        : gt`Run time unavailable`;
  return (
    <SharedTooltipTrigger
      label={range}
      render={<span className={cn(track, colors[row.state], bar)} />}
    >
      <span className="sr-only">{range}</span>
      <Ticks />
      {place && <span className={block} style={place} />}
    </SharedTooltipTrigger>
  );
}

/** One run. Memoized: pass values that keep their identity, not the list's row. */
const RunRow = memo(function RunRow(
  props: RunSpan & {
    thread: EnvironmentThreadShell;
    title: string;
    projectName: string | null;
    /** Under its group's heading. */
    nested: boolean;
    label: string;
    since: number;
    now: number;
    timestampFormat: TimestampFormat;
    onOpen: (thread: EnvironmentThreadShell) => void;
  },
) {
  const { thread, state, start, end, title, projectName, nested, label } = props;
  const { since, now, timestampFormat, onOpen } = props;
  return (
    <button
      type="button"
      className={cn(
        rail,
        "w-full rounded-md py-1.5 text-left text-xs outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
      )}
      onClick={() => onOpen(thread)}
    >
      <span
        className={cn(
          "line-clamp-2 wrap-anywhere",
          nested &&
            "relative pl-5 before:absolute before:top-0 before:left-1.5 before:h-1/2 before:w-2 before:rounded-bl before:border-b before:border-l before:border-muted-foreground/50",
        )}
      >
        {title}
        <RunProject name={projectName} />
      </span>
      <RunBar
        state={state}
        start={start}
        end={end}
        since={since}
        now={now}
        timestampFormat={timestampFormat}
      />
      <RunStatus state={state} label={label} />
    </button>
  );
});

function RunProject({ name }: { name: string | null | undefined }) {
  return name ? <span className="ml-2 text-2xs text-muted-foreground">{name}</span> : null;
}

function RunStatus({ state, label }: { state: ActivityRow["state"]; label: string }) {
  return (
    <span className={cn(colors[state], "flex items-center gap-1.5 text-2xs")}>
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {label}
    </span>
  );
}

/** Every run in a group on one track, the most urgent drawn on top. */
function GroupBar({
  rows,
  since,
  now,
  timestampFormat,
}: {
  rows: readonly ActivityRow[];
  since: number;
  now: number;
  timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  const clock = (time: number) => timeOfDay(time, timestampFormat);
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
      : [clock(first), live ? gt`Now` : clock(last)].join(" – ");
  const runs = placed.length;
  return (
    <SharedTooltipTrigger
      label={gt`${{ runs }} runs · ${{ range }}`}
      render={<span className={cn(track, bar)} />}
    >
      <span className="sr-only">{range}</span>
      <Ticks />
      {placed.toReversed().map(({ row, place }) => (
        <span key={row.key} className={cn(block, colors[row.state])} style={place} />
      ))}
    </SharedTooltipTrigger>
  );
}

// The sidebar already learns same-machine launchers. Recheck its cache on the shared minute tick.
function timeline(
  threads: HomeThreadsProps["threads"],
  connectedIds: HomeThreadsProps["connectedIds"],
  since: number,
  rules: BlockedThreadRules,
) {
  return homeThreadGroups(threads, connectedIds, since, readForkLauncherEdges(threads), rules);
}

export function HomeThreads({
  threads,
  connectedIds,
  hours,
  projectNames,
  openThread,
}: HomeThreadsProps) {
  const gt = useGT();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const minute = useNowMinute();
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [rowLimits, setRowLimits] = useState<Record<string, number>>({});
  const now = Date.parse(minute + ":00Z");
  const since = now - hours * 3_600_000;
  const tickLabel = (tick: number) =>
    timeOfDay(since + ((now - since) * tick) / 4, timestampFormat);
  const groups = timeline(threads, connectedIds, since, useBlockedThreadRules(threads));
  const projects = new Set(groups.map((group) => group.project));
  const project = projects.has(filter) ? filter : "";
  const selected = project ? groups.filter((group) => group.project === project) : groups;
  const shown = selected.slice(0, limit);
  const expandable = shown.filter((group) => group.grouped);
  const isOpen = (group: (typeof groups)[number]) =>
    expanded[group.key] ?? group.rows[0]!.state === "needs";
  const allOpen = expandable.every(isOpen);
  const labels = {
    needs: needsYouLabel(gt),
    running: gt`Running`,
    waiting: gt`Waiting`,
    finished: gt`Finished`,
    stopped: gt`Stopped`,
    failed: gt`Failed`,
  };

  return (
    <section className="@container/activity flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <BoardSectionTitle title={gt`Worker activity`} />
        </div>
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
          <span className={cn(track, "relative h-4 tabular-nums")}>
            <span className="absolute left-0">{tickLabel(0)}</span>
            {/* The first label isn't centered on its line, so only the second can run into it. The
                hidden copies measure that: with no room, the second wraps out of view. */}
            <span className="absolute left-0 flex h-full w-1/2 flex-wrap justify-center overflow-hidden">
              <span className="h-full" />
              <span className="flex gap-0.5 whitespace-nowrap">
                <span aria-hidden className="invisible">
                  {tickLabel(0)}
                </span>
                {tickLabel(1)}
                <span aria-hidden className="invisible">
                  {tickLabel(0)}
                </span>
              </span>
            </span>
            {[2, 3].map((tick) => (
              <span
                className="absolute -translate-x-1/2"
                key={tick}
                style={{ left: tick * 25 + "%" }}
              >
                {tickLabel(tick)}
              </span>
            ))}
            <span className="absolute right-0">{gt`Now`}</span>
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
                <div className={cn(rail, "rounded-md py-1.5 text-xs hover:bg-accent/60")}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setExpanded({ ...expanded, [key]: !open })}
                    className="flex min-w-0 flex-col gap-0.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span className="flex min-w-0 items-start gap-1.5">
                      <ChevronDownIcon
                        aria-hidden
                        className={cn(
                          "mt-0.5 size-3 shrink-0 text-muted-foreground transition-transform",
                          !open && "-rotate-90",
                        )}
                      />
                      <span className="line-clamp-2 wrap-anywhere">
                        <span className="font-medium">{title}</span>
                        <RunProject name={projectName} />
                      </span>
                    </span>
                    <span className="flex flex-wrap gap-x-2 pl-4.5 text-2xs tabular-nums">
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
                  <GroupBar rows={rows} since={since} now={now} timestampFormat={timestampFormat} />
                  <span className="flex items-center justify-between gap-1">
                    <RunStatus state={rows[0]!.state} label={labels[rows[0]!.state]} />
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
                rows
                  .slice(0, rowLimit)
                  .map((row) => (
                    <RunRow
                      key={row.key}
                      thread={row.thread}
                      state={row.state}
                      start={row.start}
                      end={row.end}
                      title={
                        grouped && row.key === key
                          ? gt`Orchestrator`
                          : row.thread.title || gt`Untitled thread`
                      }
                      projectName={grouped ? null : (projectName ?? null)}
                      nested={grouped}
                      label={labels[row.state]}
                      since={since}
                      now={now}
                      timestampFormat={timestampFormat}
                      onOpen={openThread}
                    />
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
