import { useLayoutEffect, useState, type FocusEvent } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { observeIntersection } from "~/lib/observeIntersection";

import { INBOX_LIST, OPEN_INBOX_ROW } from "./inboxRow";

/** About a row's height, for how many fill the screen. */
export const INBOX_ROW_HEIGHT = 56;

/** A row in use keeps its lines, and its buttons and menu with them, wherever it is scrolled. */
const inUse = (row: Element) =>
  row.contains(document.activeElement) || row.querySelector("[data-popup-open]") !== null;

// The row the list keeps where it is while others are drawn, and how far down the list it was.
let held: {
  readonly list: Element;
  readonly row: Element;
  readonly top: number;
  readonly time: number;
} | null = null;

const topInList = (list: Element, row: Element) => row.getBoundingClientRect().top + list.scrollTop;

/** Behind a maximized panel the list has no width, so its rows are none of their heights. */
const hidden = (list: Element) => list.clientWidth === 0;

/** Before rows are drawn: holds the one in focus, else the open one, else the first in sight. */
function holdPlace(list: Element, time: number): void {
  if (held?.time === time || hidden(list)) return;
  const edges = list.getBoundingClientRect();
  const inSight = (row: Element | null | undefined) => {
    const box = row?.getBoundingClientRect();
    return box !== undefined && box.bottom > edges.top && box.top < edges.bottom;
  };
  const row = [
    document.activeElement,
    list.querySelector(OPEN_INBOX_ROW),
    ...list.querySelectorAll("[data-inbox-row]"),
  ].find((element) => element !== null && list.contains(element) && inSight(element));
  held = row ? { list, row, top: topInList(list, row), time } : null;
}

/** As they are drawn, some taller than their places were: scrolls the held row back to its place. */
function keepPlace(): void {
  if (held === null) return;
  const { list, row, top } = held;
  held = null;
  if (!row.isConnected || hidden(list)) return;
  // A jump may have scrolled the list elsewhere since.
  const edges = list.getBoundingClientRect();
  const place = top - list.scrollTop;
  if (place > edges.bottom || place + row.getBoundingClientRect().height < edges.top) return;
  const moved = topInList(list, row) - top;
  if (moved !== 0) list.scrollTop += moved;
}

/**
 * Whether a list row (`index` from the first in sight as the list opens) draws what it shows: the
 * first screenful at first, then the rows near the screen, and one that takes focus. Off screen it
 * keeps the height it had, and what is in sight stays put as others are drawn.
 */
export function useInboxRowDrawn(index: number) {
  const [state, setState] = useState<{ readonly drawn: boolean; readonly height?: number }>(() => ({
    drawn: index >= 0 && index <= Math.ceil(window.innerHeight / INBOX_ROW_HEIGHT),
  }));
  const cross = useStableCallback((list: Element, entry: IntersectionObserverEntry) => {
    const { isIntersecting, boundingClientRect, rootBounds, target, time } = entry;
    // It was hidden as this was measured.
    if (rootBounds?.width === 0) return;
    if (isIntersecting && !state.drawn) holdPlace(list, time);
    setState((current) =>
      isIntersecting
        ? current.drawn
          ? current
          : { drawn: true }
        : !current.drawn || inUse(target)
          ? current
          : { drawn: false, height: boundingClientRect.height },
    );
  });
  const ref = useStableCallback((row: HTMLElement | null) => {
    const list = row?.closest(INBOX_LIST) ?? null;
    if (row === null || list === null) return;
    // A screen past either edge is drawn too.
    return observeIntersection(row, (entry) => cross(list, entry), {
      root: list,
      rootMargin: "100% 0px",
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- corrects the list's scroll in the commit that draws its rows, before it paints
  useLayoutEffect(() => {
    if (state.drawn) keepPlace();
  }, [state.drawn]);
  const draw = useStableCallback((event: FocusEvent<HTMLElement>) => {
    const row = event.currentTarget;
    const list = row.closest(INBOX_LIST);
    if (state.drawn || list === null) return;
    // It can take focus out of sight, as the list opens at its last scroll.
    holdPlace(list, event.timeStamp);
    setState({ drawn: true });
    // Its lines can be taller than its place was, so the end of a row the keys reached may go
    // under the list's edge.
    requestAnimationFrame(() => {
      const edge = list.getBoundingClientRect().bottom;
      const { top, bottom } = row.getBoundingClientRect();
      if (top < edge && bottom > edge) row.scrollIntoView({ block: "nearest" });
    });
  });
  return {
    drawn: state.drawn,
    ref,
    onFocus: draw,
    style: state.drawn || state.height === undefined ? undefined : { minHeight: state.height },
  };
}
