import { useGT } from "gt-react";

import { cn } from "~/lib/utils";

import type { BoardChunkState } from "./boardData";

const CENTER = 20;
const RADIUS = 17;

const SEGMENT: Readonly<Record<BoardChunkState, string>> = {
  done: "stroke-success",
  active: "stroke-primary",
  waiting: "stroke-warning",
  todo: "stroke-foreground/13",
};

const at = (degrees: number) => {
  const angle = (degrees * Math.PI) / 180;
  const x = CENTER + RADIUS * Math.sin(angle);
  const y = CENTER - RADIUS * Math.cos(angle);
  return `${x.toFixed(2)} ${y.toFixed(2)}`;
};

/** Segment `index` of `count` around the ring, clockwise from the top, with a gap at each end. */
function segmentPath(index: number, count: number) {
  const span = 360 / count;
  const gap = Math.min(10, span / 4);
  const from = at(index * span + gap / 2);
  const to = at((index + 1) * span - gap / 2);
  return `M${from}A${RADIUS} ${RADIUS} 0 0 1 ${to}`;
}

/** A project's milestones as a ring, one segment each, with how many are done in the middle. */
export function ProjectRing(props: {
  readonly states: ReadonlyArray<BoardChunkState>;
  readonly className?: string;
  /** Too small for the count: thicker segments, and no number. */
  readonly small?: boolean;
}) {
  const gt = useGT();
  const { states } = props;
  const count = states.length;
  const done = states.filter((state) => state === "done").length;
  return (
    <span
      {...(count === 0
        ? { "aria-hidden": true }
        : { role: "img", "aria-label": gt`${{ done }} of ${{ count }} done` })}
      data-project-ring
      className={cn("relative grid shrink-0 place-items-center", props.className)}
    >
      <svg
        viewBox="0 0 40 40"
        fill="none"
        strokeWidth={props.small ? 5 : 3}
        className="absolute inset-0 size-full"
      >
        {count < 2 ? (
          <circle cx={CENTER} cy={CENTER} r={RADIUS} className={SEGMENT[states[0] ?? "todo"]} />
        ) : (
          states.map((state, index) => (
            <path
              // oxlint-disable-next-line react/no-array-index-key -- a plan's milestones are its own fixed list
              key={index}
              data-milestone-state={state}
              d={segmentPath(index, count)}
              className={SEGMENT[state]}
            />
          ))
        )}
      </svg>
      {count === 0 || props.small ? null : (
        <span className="font-semibold text-foreground text-xs tabular-nums">{done}</span>
      )}
    </span>
  );
}
