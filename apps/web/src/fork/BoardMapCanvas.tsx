import { Tooltip, TooltipTrigger, TooltipPopup } from "~/components/ui/tooltip";
import { useGT } from "gt-react";
import {
  ArrowRightIcon,
  ChevronRightIcon,
  FlagIcon,
  MaximizeIcon,
  MinusIcon,
  PlusIcon,
} from "lucide-react";
import { useState } from "react";
import { cn } from "~/lib/utils";
import { boardPath, mapKind, nodeTitle, type BoardNode, type BoardGraph } from "./boardMap";
import { goalDate, arrangeGoal, milestoneClusters } from "./boardMilestones";
import { IconAction } from "./boardPanels";

export const colors = {
  decision: "var(--color-board-decision)",
  active: "var(--color-board-active)",
  blocked: "var(--color-board-blocked)",
  waiting: "var(--color-board-waiting)",
  goal: "var(--color-board-goal)",
  later: "var(--color-board-later)",
  reference: "var(--color-board-reference)",
};
export function useKinds() {
  const gt = useGT();
  return {
    decision: gt`Needs me`,
    active: gt`In progress`,
    blocked: gt`Blocked`,
    waiting: gt`Waiting`,
    goal: gt`Milestone`,
    later: gt`Later`,
    reference: gt`Reference`,
  };
}

function Status({ node }: { node: BoardNode }) {
  const kind = mapKind(node);
  const kinds = useKinds();
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1.5 text-xs"
      style={{ color: colors[kind] }}
    >
      <span className="size-1.5 rounded-full bg-current" />
      {kinds[kind]}
    </span>
  );
}

interface MapProps {
  graph: BoardGraph;
  selected: BoardNode | undefined;
  onPick: (node: BoardNode) => void;
}

function TaskRow({ node, selected, onPick }: Omit<MapProps, "graph"> & { node: BoardNode }) {
  return (
    <button
      type="button"
      data-map-node={node.key}
      aria-label={nodeTitle(node)}
      aria-pressed={selected?.key === node.key}
      className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left text-sm text-foreground/85 hover:bg-accent/60 aria-pressed:bg-accent"
      onClick={() => onPick(node)}
    >
      <span className="min-w-0 wrap-anywhere">{nodeTitle(node)}</span>
      <Status node={node} />
    </button>
  );
}

export function MapOverview({
  graph,
  complete,
  goals,
  selected,
  onPick,
  onGoal,
}: MapProps & {
  complete: BoardGraph;
  goals: BoardNode[];
  onGoal: (key: string) => void;
}) {
  const gt = useGT();
  const { clusters, other } = milestoneClusters(complete, goals, graph);
  return (
    <div className="space-y-5">
      {clusters.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-4">
          {clusters.map(({ goal, steps, supporting, requiredCount }) => (
            <article
              key={goal.key}
              className="flex min-w-0 flex-col rounded-xl border border-border bg-card p-4 shadow-sm"
            >
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <FlagIcon className="size-3.5 shrink-0 text-board-goal" />
                <span className="truncate">{goal.desk.name}</span>
                <span className="ml-auto shrink-0">{goalDate(goal.goal?.due ?? "")}</span>
              </div>
              <h3 className="my-3 text-base font-semibold text-foreground">
                <button
                  type="button"
                  className="text-left break-words hover:underline"
                  onClick={() => onGoal(goal.key)}
                >
                  {nodeTitle(goal)}
                </button>
              </h3>
              <div className="-mx-2 mb-3 flex-1">
                {steps.length > 0 && (
                  <p className="mb-1 px-2 text-xs font-medium text-muted-foreground">{gt`Blocked by`}</p>
                )}
                {steps.slice(0, 3).map((node) => (
                  <TaskRow key={node.key} node={node} selected={selected} onPick={onPick} />
                ))}
                {!steps.length && (
                  <p className="px-2 py-2 text-sm text-muted-foreground">
                    {requiredCount ? gt`No matching Board items.` : gt`No required steps`}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                <span>
                  {gt`${{ count: steps.length + supporting.length }} linked`}
                  {supporting.length > 0 && (
                    <>
                      {" "}
                      · {gt`Supporting work`}: {supporting.length}
                    </>
                  )}
                </span>
                <button
                  type="button"
                  className="flex items-center gap-1.5 font-medium text-board-goal hover:underline"
                  onClick={() => onGoal(goal.key)}
                >
                  {gt`View path`} <ArrowRightIcon className="size-3.5" />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
      {other.length > 0 && (
        <details
          className="group rounded-xl border border-border bg-card p-4"
          open={!clusters.length || other.some((node) => selected?.key === node.key)}
        >
          <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium text-foreground">
            <ChevronRightIcon className="size-4 group-open:rotate-90" />
            <span>{gt`Other work`}</span>{" "}
            <span className="text-xs text-muted-foreground">{other.length}</span>
          </summary>
          <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] gap-x-6">
            {other.map((node) => (
              <TaskRow key={node.key} node={node} selected={selected} onPick={onPick} />
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

const width = 224;
const height = 108;
const column = width + 58;
const row = height + 24;

export function MilestonePath({ graph, goal, selected, onPick }: MapProps & { goal: BoardNode }) {
  const gt = useGT();
  const [zoom, setZoom] = useState(1);
  const [hover, setHover] = useState("");
  const active = graph.get(hover) ?? selected;
  const path =
    active &&
    new Set(
      boardPath(graph, active, Infinity)
        .flat()
        .map((node) => node.key),
    );
  const { points, edges, critical, cyclic, supporting } = arrangeGoal(graph, goal);
  const pathWidth = Math.max(...points.map((point) => point.x)) * column + width;
  const pathHeight = Math.max(...points.map((point) => point.y)) * row + height + 16;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {cyclic ? (
          <span className="text-board-decision">{gt`Dependency cycle`}</span>
        ) : (
          critical.size > 0 && (
            <span className="inline-flex items-center gap-2 text-board-goal">
              <span className="w-5 border-t-2 border-current" />
              {gt`Longest required path`}
            </span>
          )
        )}
        <div className="ml-auto flex items-center gap-1 rounded-lg border border-border bg-accent [&_button]:text-foreground/85">
          <IconAction label={gt`Zoom out`} onClick={() => setZoom(Math.max(0.5, zoom - 0.1))}>
            <MinusIcon />
          </IconAction>
          <span className="w-10 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
          <IconAction label={gt`Zoom in`} onClick={() => setZoom(Math.min(2, zoom + 0.1))}>
            <PlusIcon />
          </IconAction>
          <IconAction label={gt`Reset zoom`} onClick={() => setZoom(1)}>
            <MaximizeIcon />
          </IconAction>
        </div>
      </div>
      <div className="scrollbar-gutter-both max-h-[65vh] overflow-auto pb-2">
        <div className="relative m-auto" style={{ width: pathWidth, height: pathHeight, zoom }}>
          <svg
            width={pathWidth}
            height={pathHeight}
            aria-hidden
            className="pointer-events-none absolute inset-0 overflow-visible"
          >
            {edges.map(({ from, to, critical: primary }) => {
              const left = from.x * column + width;
              const right = to.x * column;
              const start = from.y * row + height / 2;
              const end = to.y * row + height / 2;
              const direct = to.x === from.x + 1;
              const bend = from.y * row + height + 12;
              const color = primary ? colors.goal : colors.reference;
              const line =
                to.node.before.size > 5
                  ? `M${left} ${start} H${left + 24} V${end} H${right}`
                  : `M${left} ${start} C${left + 30} ${start},${right - 30} ${end},${right} ${end}`;
              return (
                <g
                  key={JSON.stringify([from.node.key, to.node.key])}
                  opacity={path && (!path.has(from.node.key) || !path.has(to.node.key)) ? 0.25 : 1}
                >
                  <path
                    fill="none"
                    stroke={color}
                    strokeWidth={primary ? 2 : 1.5}
                    d={
                      direct
                        ? line
                        : `M${left} ${start} h16 V${bend} H${right - 16} V${end} H${right}`
                    }
                  />
                  <path d={`M${right - 8} ${end - 4} l8 4 -8 4Z`} fill={color} />
                </g>
              );
            })}
          </svg>
          {points.map(({ node, x, y }) => (
            <button
              key={node.key}
              type="button"
              data-map-node={node.key}
              aria-label={nodeTitle(node)}
              aria-pressed={selected?.key === node.key}
              className={cn(
                "absolute flex flex-col gap-2 rounded-xl border bg-card p-3 text-left text-sm text-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:border-foreground",
                critical.has(node.key) ? "border-board-goal/70" : "border-border",
                path && !path.has(node.key) && "opacity-60",
              )}
              style={{ left: x * column, top: y * row, width, height }}
              onMouseEnter={() => setHover(node.key)}
              onMouseLeave={() => setHover("")}
              onClick={() => onPick(node)}
            >
              <span className="flex w-full items-center justify-between gap-2">
                <Status node={node} />
                {node.goal && <FlagIcon className="size-4 text-board-goal" />}
              </span>
              <Tooltip>
                <TooltipTrigger
                  render={<span />}
                  className="line-clamp-3 w-full font-medium break-words leading-5"
                >
                  {nodeTitle(node)}
                </TooltipTrigger>
                <TooltipPopup>{nodeTitle(node)}</TooltipPopup>
              </Tooltip>
            </button>
          ))}
        </div>
      </div>
      {supporting.length > 0 && (
        <section className="rounded-xl border border-dashed border-border bg-card p-4">
          <h3 className="mb-2 text-sm font-medium text-foreground/85">
            {gt`Supporting work`} · {supporting.length}
          </h3>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] gap-x-6">
            {supporting.map((node) => (
              <TaskRow key={node.key} node={node} selected={selected} onPick={onPick} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
