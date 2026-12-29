import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";

/** Room kept over a row that opens, under the page's faded top edge. */
const TOP_ROOM = 12;

/**
 * Keeps the open row where it is on screen: rows that arrive, leave or change size above it don't
 * move it. A row just opened also comes fully into view, as far as it fits, until the user scrolls,
 * types or clicks.
 */
export function useDeskScroll(
  listRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  rowKey: string | null,
): void {
  const last = useRef<{ readonly key: string; readonly top: number } | null>(null);
  const revealing = useRef<string | null>(null);
  const settle = useStableCallback(() => {
    const list = listRef.current;
    const row =
      rowKey === null
        ? null
        : list?.querySelector<HTMLElement>(`[data-desk-row="${CSS.escape(rowKey)}"]`);
    if (!list || !row || rowKey === null) {
      last.current = null;
      return;
    }
    const topInList = () =>
      row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    const top = topInList();
    if (last.current?.key !== rowKey) revealing.current = rowKey;
    else if (top !== last.current.top) list.scrollTop += top - last.current.top;
    last.current = { key: rowKey, top };
    if (revealing.current !== rowKey) return;
    const [view, box] = [list.getBoundingClientRect(), row.getBoundingClientRect()];
    const above = box.top - view.top - TOP_ROOM;
    const below = box.bottom - view.bottom + TOP_ROOM;
    if (above < 0) list.scrollTop += above;
    else if (below > 0) list.scrollTop += Math.min(below, above);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the rows this render laid out before they paint
  useLayoutEffect(settle);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- watches the page's own size and the user's input, which React doesn't report: a reply or an image loads, the message box grows
  useEffect(() => {
    const stops = [listRef.current, contentRef.current].flatMap((element) =>
      element === null ? [] : [observeResize(element, () => settle())],
    );
    const end = () => {
      revealing.current = null;
    };
    const options = { capture: true, passive: true };
    for (const type of ["wheel", "pointerdown", "keydown"]) {
      window.addEventListener(type, end, options);
    }
    return () => {
      for (const stop of stops) stop();
      for (const type of ["wheel", "pointerdown", "keydown"]) {
        window.removeEventListener(type, end, options);
      }
    };
  }, [contentRef, listRef, settle]);
}
