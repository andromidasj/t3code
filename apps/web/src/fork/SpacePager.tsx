import {
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";

import { isMomentumTail } from "~/components/HistorySwipeNavigation";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

import { SidebarSpaceContext } from "./sidebarSpace";
import { livePageAt, pagerWindow, restingPage } from "./spacePager.logic";
import type { ForkSidebarSpaces, ForkSpacesView } from "./useSidebarSpaces";

/** Rest on a Space this long opens its chat, so a swipe straight on to the next one skips it. */
const OPEN_AFTER_REST_MS = 80;
/** Page widths a second swipe goes before it holds back the chat of the Space it may pass. */
const HOLD_AFTER = 0.1;
const LIST = "[data-slot=scroll-area-viewport]";
/** What finds or names the live rows, which a copy of them must not answer to. */
const IDENTITY = [
  "id",
  "data-testid",
  "data-sidebar-row",
  "data-sidebar-parent",
  "data-fork-space-slide",
];

/** How many page widths in; right to left, scrollLeft counts down from 0. */
const readPosition = (element: HTMLElement) =>
  Math.abs(element.scrollLeft) / Math.max(1, element.clientWidth);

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
  readonly dragging: boolean;
  readonly searching: boolean;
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
  const { spaces, view, dragging, searching } = props;
  const scroller = useRef<HTMLDivElement | null>(null);
  const live = useRef<HTMLDivElement | null>(null);
  const slots = useRef(new Map<string, HTMLElement>());
  const copies = useRef(new Map<string, PageCopy>());
  /** The copies taken since the pager last rested, which still look as their Space does. */
  const fresh = useRef(new Set<string>());
  /**
   * The trackpad's scroll, which the desktop app brackets, momentum included. `ended`: the last
   * one is over and the pager not back at rest; `turning`: carryOn moves it; `again`: a new scroll
   * began while the last one's page turned. `lifted`: its sideways wheels show momentum.
   */
  const gesture = useRef<{
    down: boolean;
    ended: boolean;
    turning: boolean;
    again: boolean;
    deltas: ReadonlyArray<number>;
    lifted: boolean;
  }>({ down: false, ended: false, turning: false, again: false, deltas: [], lifted: false });
  /**
   * How far that second swipe has gone, and the Space the first one reached once it has. Until the
   * pages beyond that Space are in, the pager can't follow, and the browser drops the movement.
   */
  const carry = useRef<{ id: string | null; distance: number } | null>(null);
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

  const openResting = useStableCallback((id: string) => spaces.openResting(id));
  /** Turns the page the second swipe asked for, if the pager was still held at the one before. */
  const carryOn = useStableCallback(() => {
    const element = scroller.current;
    const from = carry.current;
    if (element === null || from === null || from.id !== anchorId) return false;
    if (gesture.current.down && !gesture.current.lifted) return false;
    if (restingPage(readPosition(element)) !== restingAt) return false;
    const direction = Math.sign(from.distance);
    const rtl = getComputedStyle(element).direction === "rtl";
    const turns =
      !dragging &&
      !searching &&
      Math.abs(from.distance) >= element.clientWidth / 2 &&
      pages[restingAt + (rtl ? -direction : direction)] !== undefined;
    // Momentum still adds to the distance and may stop the turn, so the scroll's end decides anew.
    // A turn keeps it until the next page is reached: if the browser's own glide ends just after
    // the turn begins, the browser drops the turn, and that glide's scrollend begins it again.
    if (!turns) {
      if (!gesture.current.down) carry.current = null;
      return false;
    }
    clearTimeout(openTimer.current);
    gesture.current.ended = true;
    gesture.current.turning = true;
    element.scrollTo({
      left: element.scrollLeft + direction * element.clientWidth,
      behavior: "smooth",
    });
    return true;
  });
  /** A second swipe is under way, not just the drift of one up or down. */
  const holds = () =>
    carry.current !== null &&
    Math.abs(carry.current.distance) >= HOLD_AFTER * (scroller.current?.clientWidth ?? 0);
  const settle = useStableCallback(() => {
    const element = scroller.current;
    const page = element === null ? null : restingPage(readPosition(element));
    const id = page === null ? undefined : pages[page];
    if (id === undefined) return;
    if (gesture.current.again && carry.current !== null) carry.current.id = id;
    gesture.current.ended = false;
    gesture.current.turning = false;
    gesture.current.again = false;
    if (carry.current?.id !== id) carry.current = null;
    // Back where it began, the page still has its own copy's scroll to take.
    if (id !== anchorId) fresh.current.clear();
    clearTimeout(openTimer.current);
    const opens = spaces.rest(id);
    // The second swipe may go on from here, so this Space's chat waits for its end.
    if (gesture.current.down && holds()) return;
    if (opens) openTimer.current = setTimeout(openResting, OPEN_AFTER_REST_MS, id);
  });

  const onScroll = useStableCallback(() => {
    const element = scroller.current;
    if (element === null) return;
    const position = readPosition(element);
    const at = restingPage(position);
    if (at !== restingAt) clearTimeout(openTimer.current);
    // A second swipe while the first still glides goes on from the page that one reaches.
    if (gesture.current.again && at !== null && at !== restingAt) return settle();
    const next = pages[livePageAt(position, liveAt, (page) => fresh.current.has(pages[page]!))];
    if (next === undefined || next === shownId) return;
    if (live.current !== null) {
      if (restingId === null) fresh.current.clear();
      copies.current.set(shownId, copyPage(live.current));
      fresh.current.add(shownId);
    }
    spaces.peek(next);
  });

  const onTrackpadEnd = useStableCallback(() => {
    const element = scroller.current;
    gesture.current.down = false;
    const held = carry.current !== null;
    if (element === null || carryOn()) return;
    if (held) settle();
    gesture.current.ended = restingPage(readPosition(element)) !== restingAt;
  });
  const onTrackpadBegin = useStableCallback(() => {
    const element = scroller.current;
    const { ended, turning, lifted, deltas } = gesture.current;
    carry.current = null;
    gesture.current = { ...gesture.current, down: true, ended: false, deltas: [], lifted: false };
    gesture.current.again = false;
    if (element === null || !ended) return;
    const rtl = getComputedStyle(element).direction === "rtl";
    const away = element.scrollLeft - (rtl ? -1 : 1) * restingAt * element.clientWidth;
    // Only after a swipe that turns its page: one that falls short glides home, and this one
    // starts over from there. A flick turns the way it goes, a slow drag past the middle.
    const turns =
      turning ||
      (lifted
        ? Math.sign(deltas.at(-1) ?? 0) === Math.sign(away)
        : Math.abs(away) >= element.clientWidth / 2);
    if (!turns) return;
    gesture.current.again = true;
    carry.current = { id: null, distance: 0 };
    const at = restingPage(readPosition(element));
    if (at !== null && at !== restingAt) settle();
  });
  const onSideways = useStableCallback((deltaX: number) => {
    const deltas = [...gesture.current.deltas.slice(-4), deltaX];
    gesture.current.deltas = deltas;
    if (isMomentumTail(deltas.map((delta) => delta * Math.sign(deltaX)))) {
      gesture.current.lifted = true;
    }
    if (carry.current === null) return;
    carry.current.distance += deltaX;
    if (holds()) clearTimeout(openTimer.current);
    if (gesture.current.lifted) carryOn();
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
    if (!moved) return;
    const returned = fresh.current.has(shownId);
    if (!returned && restingId === null) return;
    const top = returned ? copies.current.get(shownId)?.scrollTop : undefined;
    live.current?.querySelector(LIST)?.scrollTo({ top: top ?? 0 });
  }, [restingId, shownId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the pager on the resting Space as its neighbors, and so its own place, change
  useLayoutEffect(() => {
    const element = scroller.current;
    const page = pagesKey.split("\n").indexOf(anchorId);
    if (element === null || page < 0) return;
    const place = () => {
      const sign = getComputedStyle(element).direction === "rtl" ? -1 : 1;
      element.scrollTo({ left: sign * page * element.clientWidth, behavior: "instant" });
    };
    place();
    if (carry.current !== null && carry.current.id !== anchorId) carry.current = null;
    carryOn();
    // The closed narrow sheet keeps the sidebar mounted without a width to scroll by.
    let hidden = element.clientWidth === 0;
    return observeResize(element, () => {
      if (hidden && element.clientWidth > 0) place();
      hidden = element.clientWidth === 0;
    });
  }, [anchorId, carryOn, pagesKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the desktop app's trackpad gesture bracket tells a second swipe from the first one's momentum
  useEffect(() => {
    const bridge = window.desktopBridge;
    if (bridge === undefined) return;
    const stops = [
      bridge.onTrackpadScrollEnd(onTrackpadEnd),
      bridge.onTrackpadScrollBegin(onTrackpadBegin),
    ];
    const element = scroller.current;
    const count = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) onSideways(event.deltaX);
    };
    element?.addEventListener("wheel", count, { passive: true });
    return () => {
      for (const stop of stops) stop();
      element?.removeEventListener("wheel", count);
    };
  }, [onSideways, onTrackpadBegin, onTrackpadEnd]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- while search lists threads a sideways swipe does nothing; the pager stays a scroller, so it doesn't go Back either
  useEffect(() => {
    const element = scroller.current;
    if (element === null || !searching) return;
    const hold = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) event.preventDefault();
    };
    element.addEventListener("wheel", hold, { passive: false });
    return () => element.removeEventListener("wheel", hold);
  }, [searching]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- React has no scrollend prop typing here, and a timer must not outlive the sidebar
  useEffect(() => {
    const element = scroller.current;
    const ended = () => {
      settle();
      carryOn();
    };
    element?.addEventListener("scrollend", ended);
    return () => {
      element?.removeEventListener("scrollend", ended);
      clearTimeout(openTimer.current);
    };
  }, [carryOn, settle]);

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
        dragging ? "overflow-x-hidden" : "overflow-x-auto",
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
