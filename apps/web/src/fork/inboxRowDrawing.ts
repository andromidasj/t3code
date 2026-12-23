import { createContext, use, useState, type FocusEvent } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";

import { INBOX_LIST } from "./inboxRow";

/** About a row's height, for how many fill the screen. */
export const INBOX_ROW_HEIGHT = 56;

/** The first row in sight as a list opens (inboxFirstRow). */
export const InboxFirstRowContext = createContext(0);

// Each list's observer, which outlives no list. A screen past either edge is drawn too.
const observers = new WeakMap<Element, IntersectionObserver>();
const watching = new WeakMap<Element, (entry: IntersectionObserverEntry) => void>();

function listObserver(list: Element): IntersectionObserver {
  const existing = observers.get(list);
  if (existing !== undefined) return existing;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) watching.get(entry.target)?.(entry);
    },
    { root: list, rootMargin: "100% 0px" },
  );
  observers.set(list, observer);
  return observer;
}

/** A row in use keeps its lines, and its buttons and menu with them, wherever it is scrolled. */
const inUse = (row: Element) =>
  row.contains(document.activeElement) || row.querySelector("[data-popup-open]") !== null;

/**
 * Whether a list row (`index` in its list) draws what it shows: the first screenful as the list
 * opens, then the rows near the screen, and one that takes focus. Off screen it keeps the height
 * it had, so nothing moves.
 */
export function useInboxRowDrawn(index: number) {
  const first = use(InboxFirstRowContext);
  const [state, setState] = useState<{ readonly drawn: boolean; readonly height?: number }>(() => ({
    drawn: index >= first && index <= first + Math.ceil(window.innerHeight / INBOX_ROW_HEIGHT),
  }));
  const ref = useStableCallback((row: HTMLElement | null) => {
    const list = row?.closest(INBOX_LIST) ?? null;
    if (row === null || list === null) return;
    const observer = listObserver(list);
    watching.set(row, ({ isIntersecting, boundingClientRect }) =>
      setState((current) =>
        isIntersecting
          ? current.drawn
            ? current
            : { drawn: true }
          : !current.drawn || inUse(row)
            ? current
            : { drawn: false, height: boundingClientRect.height },
      ),
    );
    observer.observe(row);
    return () => observer.unobserve(row);
  });
  const draw = useStableCallback((event: FocusEvent<HTMLElement>) => {
    if (state.drawn) return;
    setState({ drawn: true });
    // Its lines can be taller than its place was, so the end of a row the keys reached may go
    // under the list's edge.
    const row = event.currentTarget;
    requestAnimationFrame(() => {
      const edge = row.closest(INBOX_LIST)?.getBoundingClientRect().bottom ?? Infinity;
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
