import type { CSSProperties } from "react";

import { useForkSettings } from "~/fork/forkSettings";
import { cellAlpha, DITHER_CELL } from "~/lib/ditherCells";
import { cn } from "~/lib/utils";

/** How far a bar fades, in cells. A wide one fades longer, so its start never runs flat. */
const REACH = { bar: 144, wide: 320 } as const;
const ROWS = 8;
/** Longer than any bar, so one image draws the whole fill and nothing meets halfway. */
const LENGTH = 1024;
/** Drawn above its size, so cells stay square on dense displays. */
const SCALE = 4;

/** A smooth bar's opacity at its end and its start. Close enough that black never turns gray. */
const SMOOTH = { end: 0.95, start: 0.6 } as const;

const masks = new Map<number, string>();

/** Anchored to the end, a short bar is the solid part of a long one, and one image serves them all. */
function ditherMask(reach: number) {
  const known = masks.get(reach);
  if (known !== undefined) return known;
  const canvas = document.createElement("canvas");
  canvas.width = LENGTH * SCALE;
  canvas.height = ROWS * SCALE;
  const context = canvas.getContext("2d");
  if (context)
    for (let column = 0; column < LENGTH; column++)
      for (let row = 0; row < ROWS; row++) {
        context.globalAlpha = cellAlpha(LENGTH - 1 - column, reach, row, column);
        context.fillRect(column * SCALE, row * SCALE, SCALE, SCALE);
      }
  const mask = context
    ? `url("${canvas.toDataURL()}") right top / ${LENGTH * DITHER_CELL}px ${ROWS * DITHER_CELL}px repeat-y`
    : "";
  masks.set(reach, mask);
  return mask;
}

const smoothMask = (reach: number) =>
  `linear-gradient(to left, rgb(0 0 0 / ${SMOOTH.end}), rgb(0 0 0 / ${SMOOTH.start}) ${reach * DITHER_CELL}px)`;

/** Clears 2px on both sides of a mark, but for a hairline that keeps the bar in one piece. */
const notch = (left: string): CSSProperties => ({
  maskImage: `linear-gradient(to right, #000 calc(${left} - 2px), transparent 0 calc(${left} + 2px), #000 0), linear-gradient(#000, #000)`,
  maskSize: "100% 100%, 100% 2px",
  maskPosition: "center",
  maskRepeat: "no-repeat",
});

/** Keeps the whole mark on the bar at both ends. */
const markLeft = (mark: number) => `clamp(2px, ${mark}%, calc(100% - 2px))`;

/** A bar in the text color that fills its positioned parent. */
export function UsageMeter({
  fill,
  track = false,
  wide = false,
  mark = null,
}: {
  fill: number;
  track?: boolean;
  wide?: boolean;
  /** Cuts a small line into the bar at this percent, such as where an even pace would be. */
  mark?: number | null;
}) {
  const dither = useForkSettings().usageDither;
  const reach = REACH[wide ? "wide" : "bar"];
  return (
    <>
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[inherit]"
        style={mark === null ? undefined : notch(markLeft(mark))}
      >
        <span
          className={cn(
            "absolute inset-0 overflow-hidden rounded-[inherit]",
            track && "bg-current/10",
          )}
        >
          <span
            className="absolute inset-y-0 left-0 rounded-[inherit] bg-current forced-colors:bg-[Highlight]! forced-colors:[mask-image:none]!"
            style={{
              // A small amount still gets a cell.
              width: fill > 0 ? `max(${Math.min(100, fill)}%, ${DITHER_CELL}px)` : 0,
              mask: dither ? ditherMask(reach) : smoothMask(reach),
            }}
          />
        </span>
      </span>
      {mark === null
        ? null
        : (["-top-px", "-bottom-px"] as const).map((edge) => (
            <span
              key={edge}
              aria-hidden
              className={cn(
                "pointer-events-none absolute h-[3px] w-0.5 -translate-x-1/2 rounded-full bg-foreground/70",
                edge,
              )}
              style={{ left: markLeft(mark) }}
            />
          ))}
    </>
  );
}
