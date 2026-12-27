import { DITHER_CELL } from "~/lib/ditherCells";

export function niceScale(
  peak: number,
  count: number,
  minStep: number,
): { max: number; ticks: readonly number[] } {
  if (peak <= 0) return { max: 0, ticks: [0] };

  // One step more than asked for beats a coarser step: a peak of 205 ends at 250, not at 300.
  const rawStep = Math.max(peak / (count + 1), minStep);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const step =
    [1, 2, 2.5, 5, 10]
      .map((nice) => nice * magnitude)
      .find(
        (nice) =>
          nice >= rawStep * (1 - 1e-9) &&
          // Finer than the labels can show, 2.5 would repeat or skip one.
          Math.abs(nice / minStep - Math.round(nice / minStep)) < 1e-6,
      ) ?? 10 * magnitude;

  const max = Math.ceil(peak / step) * step;
  const ticks: number[] = [];
  for (let value = 0; value <= max + step * 1e-6; value += step) ticks.push(value);
  return { max, ticks };
}

/** The plot columns a period fills. Its first ones stay empty, so periods stand apart. */
function periodCells(index: number, columns: number, count: number) {
  const width = columns / count;
  const gap = index === 0 || width < 3 ? 0 : width < 10 ? 1 : 2;
  return {
    start: Math.round((index / count) * columns) + gap,
    end: Math.round(((index + 1) / count) * columns),
  };
}

function periodAt(x: number, columns: number, count: number): number | null {
  const index = Math.min(count - 1, Math.floor(x * count));
  return Math.floor(x * columns) < periodCells(index, columns, count).start ? null : index;
}

/** With more periods than columns, each column stands for the highest of the periods in it. */
export function highestPeriodAt(x: number, columns: number, totals: readonly number[]) {
  const count = totals.length;
  if (columns >= count) return periodAt(x, columns, count);
  const column = Math.floor(x * columns);
  let highest = Math.floor((column / columns) * count);
  const end = Math.min(count, Math.ceil(((column + 1) / columns) * count));
  for (let index = highest + 1; index < end; index += 1) {
    if (totals[index]! > totals[highest]!) highest = index;
  }
  return highest;
}

/** The middle of the cell a pointer `x` pixels in is over, as a share of the drawn columns. */
export function pointedCell(x: number, width: number) {
  // The last column may be cut off by the plot's edge, so it reaches past `width`.
  const columns = Math.ceil(width / DITHER_CELL);
  const column = Math.min(columns - 1, Math.floor(x / DITHER_CELL));
  return { column, columns, at: (column + 0.5) / columns };
}

/**
 * The period under the pointer and the cells it fills. Over bars, `totals` are what they stand for:
 * a cell shared by several periods is the highest one's. Without them it is the period drawn there.
 */
export function hoveredPeriod(
  x: number,
  width: number,
  count: number,
  totals: readonly number[] | null,
) {
  const { column, columns, at } = pointedCell(x, width);
  const drawn = Math.min(count - 1, Math.floor(at * count));
  if (columns >= count) return { index: drawn, ...periodCells(drawn, columns, count) };
  const index = totals === null ? drawn : highestPeriodAt(at, columns, totals)!;
  return { index, start: column, end: column + 1 };
}

/** Softens every period but the hovered one, cut on the same cells as the bars. */
export function focusMask({ start, end }: { readonly start: number; readonly end: number }) {
  const [from, to] = [`${start * DITHER_CELL}px`, `${end * DITHER_CELL}px`];
  const soft = "rgb(0 0 0 / 0.6)";
  return `linear-gradient(to right, ${soft} ${from}, black ${from}, black ${to}, ${soft} ${to})`;
}

/** Evenly spaced periods counted back from the latest one, so today always has its label. */
export function axisPeriods(periods: readonly string[]) {
  const last = periods.length - 1;
  const step = periods.length <= 7 ? 1 : Math.ceil(periods.length / 6);
  return periods.flatMap((period, index) => {
    const back = (last - index) / step;
    return Number.isInteger(back)
      ? [{ period, back, at: (index + 0.5) / periods.length, isLast: last > 6 && index === last }]
      : [];
  });
}
