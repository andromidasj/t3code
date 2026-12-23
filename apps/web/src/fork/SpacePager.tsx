import {
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";

import { SidebarSpaceContext } from "./sidebarSpace";
import { livePageAt, pagerWindow, restingPage } from "./spacePager.logic";
import type { ForkSidebarSpaces, ForkSpacesView } from "./useSidebarSpaces";

/** Rest on a Space this long opens its chat, so a swipe straight on to the next one skips it. */
const OPEN_AFTER_REST_MS = 80;
const LIST = "[data-slot=scroll-area-viewport]";
/** What finds or names the live rows, which a copy of them must not answer to. */
const IDENTITY = [
  "id",
  "data-testid",
  "data-sidebar-row",
  "data-sidebar-parent",
  "data-fork-space-slide",
];

interface PageCopy {
  readonly node: HTMLElement;
  readonly scrollTop: number;
}

function copyPage(page: HTMLElement): PageCopy {
  const node = page.cloneNode(true) as HTMLElement;
  for (const name of IDENTITY) {
    for (const element of node.querySelectorAll(`[${name}]`)) element.removeAttribute(name);
  }
  return { node, scrollTop: page.querySelector(LIST)?.scrollTop ?? 0 };
}

interface SpacePagerProps {
  readonly spaces: ForkSidebarSpaces;
  /** While a row is dragged or search lists threads, the Spaces hold still. */
  readonly paused: boolean;
  /** Above and below the Spaces' pages: they stay put, and a swipe on them moves the pages too. */
  readonly top: ReactNode;
  readonly bottom: ReactNode;
  readonly children: ReactNode;
}

/** The sidebar's Spaces side by side, swiped between; just its contents when Spaces are off. */
export function SpacePager(props: SpacePagerProps) {
  const { view } = props.spaces;
  if (view !== null) return <Pager {...props} view={view} />;
  return (
    <>
      {props.top}
      {props.children}
      {props.bottom}
    </>
  );
}

/**
 * A real sideways scroller, so the browser moves the pages with the fingers, their momentum and
 * the edge's give off the main thread, however busy the app is. Only the shown Space is live:
 * as a neighbor comes into view the live page moves there, and a copy stands in where it was.
 */
function Pager(props: SpacePagerProps & { readonly view: ForkSpacesView }) {
  const { spaces, view, paused } = props;
  const scroller = useRef<HTMLDivElement | null>(null);
  const live = useRef<HTMLDivElement | null>(null);
  const slots = useRef(new Map<string, HTMLElement>());
  const copies = useRef(new Map<string, PageCopy>());
  /** The copies taken since the pager last rested, which still look as their Space does. */
  const fresh = useRef(new Set<string>());
  /** The Space the live page last showed. */
  const placed = useRef<string | null>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const shownId = view.shownSpace.id;
  const { restingId } = spaces;
  // A page brought in mid-swipe must not pull the pager: it stays where it last rested.
  const anchorId = restingId ?? shownId;
  const pages = pagerWindow(
    view.resolved.spaces.map((space) => space.id),
    anchorId,
  );
  const restingAt = pages.indexOf(anchorId);
  const liveAt = Math.max(0, pages.indexOf(shownId));
  const pagesKey = pages.join("\n");
  const width = `${100 / pages.length}%`;
  const start = (page: number) => `${(page * 100) / pages.length}%`;

  // Right to left, scrollLeft counts down from 0.
  const readPosition = (element: HTMLElement) =>
    Math.abs(element.scrollLeft) / Math.max(1, element.clientWidth);

  const onScroll = useStableCallback(() => {
    const element = scroller.current;
    if (element === null) return;
    const position = readPosition(element);
    if (restingPage(position) !== restingAt) clearTimeout(openTimer.current);
    const next = pages[livePageAt(position, liveAt, (page) => fresh.current.has(pages[page]!))];
    if (next === undefined || next === shownId) return;
    if (live.current !== null) {
      copies.current.set(shownId, copyPage(live.current));
      fresh.current.add(shownId);
    }
    spaces.peek(next);
  });

  const openResting = useStableCallback(() => spaces.openResting());
  const onScrollEnd = useStableCallback(() => {
    const element = scroller.current;
    const page = element === null ? null : restingPage(readPosition(element));
    const id = page === null ? undefined : pages[page];
    if (id === undefined) return;
    fresh.current.clear();
    clearTimeout(openTimer.current);
    if (spaces.rest(id)) openTimer.current = setTimeout(openResting, OPEN_AFTER_REST_MS);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- places the copies where the live page is not, before the browser paints the live page's move
  useLayoutEffect(() => {
    for (const [id, slot] of slots.current) {
      const copy = copies.current.get(id);
      if (copy === undefined || slot.firstChild === copy.node) continue;
      slot.replaceChildren(copy.node);
      copy.node.querySelector(LIST)?.scrollTo({ top: copy.scrollTop });
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a Space the swipe brings in starts at its top, and one it turns back to is where it was left
  useLayoutEffect(() => {
    const moved = placed.current !== shownId;
    placed.current = shownId;
    // Resting on the page, or a switch by key or dot, scrolls nothing here.
    if (!moved || restingId === null) return;
    const top = fresh.current.has(shownId) ? copies.current.get(shownId)?.scrollTop : undefined;
    live.current?.querySelector(LIST)?.scrollTo({ top: top ?? 0 });
  }, [restingId, shownId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the pager on the resting Space as its neighbors, and so its own place, change
  useLayoutEffect(() => {
    const element = scroller.current;
    const page = pagesKey.split("\n").indexOf(anchorId);
    if (element === null || page < 0) return;
    const sign = getComputedStyle(element).direction === "rtl" ? -1 : 1;
    element.scrollTo({ left: sign * page * element.clientWidth, behavior: "instant" });
  }, [anchorId, pagesKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- React has no scrollend prop typing here, and a timer must not outlive the sidebar
  useEffect(() => {
    const element = scroller.current;
    element?.addEventListener("scrollend", onScrollEnd);
    return () => {
      element?.removeEventListener("scrollend", onScrollEnd);
      clearTimeout(openTimer.current);
    };
  }, [onScrollEnd]);

  return (
    <div
      ref={scroller}
      data-testid="space-pager"
      onScroll={(event) => {
        // The list inside scrolls too.
        if (event.target === event.currentTarget) onScroll();
      }}
      onKeyDown={keepArrowsFromPaging}
      className={cn(
        "relative min-h-0 flex-1 snap-x snap-mandatory overflow-y-hidden overscroll-x-contain [scrollbar-width:none]",
        // The list keeps its up and down to itself and hands sideways swipes on to the pager.
        "[&_[data-slot=scroll-area-viewport]]:overscroll-x-auto",
        paused ? "overflow-x-hidden" : "overflow-x-auto",
      )}
    >
      <div className="relative flex h-full flex-col" style={{ width: `${pages.length * 100}%` }}>
        {pages.map((id, page) => (
          <div
            key={id}
            aria-hidden
            className="pointer-events-none absolute inset-y-0 snap-start snap-always"
            style={{ insetInlineStart: start(page), width }}
          />
        ))}
        <div className="sticky start-0 z-[1] shrink-0" style={{ width }}>
          {props.top}
        </div>
        <div className="relative min-h-0 flex-1">
          <div
            ref={live}
            className="absolute inset-y-0 flex flex-col"
            style={{ insetInlineStart: start(liveAt), width }}
          >
            <SidebarSpaceContext value={shownId}>{props.children}</SidebarSpaceContext>
          </div>
          {pages.map((id, page) => (
            <div
              key={id}
              ref={(node) => {
                if (node === null) return;
                slots.current.set(id, node);
                return () => void slots.current.delete(id);
              }}
              aria-hidden
              inert
              hidden={id === shownId}
              data-space-copy={id}
              className="absolute inset-y-0 [&>*]:!inset-x-0 [&>*]:!w-full"
              style={{ insetInlineStart: start(page), width }}
            />
          ))}
        </div>
        <div className="sticky start-0 shrink-0" style={{ width }}>
          {props.bottom}
        </div>
      </div>
    </div>
  );
}

/** Left and Right on a focused row would scroll the pager, as in any scroller. */
function keepArrowsFromPaging(event: ReactKeyboardEvent) {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  if (event.target instanceof Element && event.target.closest("input, textarea, [contenteditable]"))
    return;
  event.preventDefault();
}
