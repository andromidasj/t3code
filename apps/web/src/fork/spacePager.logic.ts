/** Scroll positions this close to a page rest on it; a fractional width never lands exactly. */
const REST = 0.01;

/** The pages the pager can reach from a resting Space: itself and its neighbors, one a swipe. */
export function pagerWindow(
  spaceIds: ReadonlyArray<string>,
  restingId: string,
): ReadonlyArray<string> {
  const at = spaceIds.indexOf(restingId);
  return at < 0 ? [] : spaceIds.slice(Math.max(0, at - 1), at + 2);
}

/** The page the pager rests on at `position` (in page widths), or null while between two. */
export function restingPage(position: number): number | null {
  const page = Math.round(position);
  return Math.abs(position - page) < REST ? page : null;
}

/**
 * Which page the live sidebar shows at `position`: the one coming into view, once the page it
 * leaves can stand as a copy taken during this gesture; else it stays where it is.
 */
export function livePageAt(
  position: number,
  live: number,
  hasFreshCopy: (page: number) => boolean,
): number {
  const resting = restingPage(position);
  if (resting !== null) return resting;
  const pages = [Math.floor(position), Math.ceil(position)];
  const uncovered = pages.find((page) => page !== live && !hasFreshCopy(page));
  if (uncovered !== undefined) return uncovered;
  return pages.includes(live) ? live : Math.round(position);
}
