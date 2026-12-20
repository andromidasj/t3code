/** Sideways travel, in pixels, that switches the Space; tune on a real trackpad. */
export const SWIPE_THRESHOLD_PX = 40;
/**
 * A wheel quiet this long ends the gesture, its momentum tail included, so the next wheel starts
 * a new one. Any wheel, sideways or not, keeps it going; tune on a real trackpad.
 */
export const SWIPE_IDLE_RESET_MS = 180;

/** One sideways gesture so far. */
export interface SpaceSwipeState {
  /** Travel since the gesture began, until it switches. */
  readonly travel: number;
  /** When its last wheel came, for the quiet that ends it. */
  readonly lastAt: number;
  /** It already switched: the rest of it, trackpad inertia included, moves nothing. */
  readonly spent: boolean;
}

/** No gesture under way; also where a new physical gesture (Electron's scroll begin) starts. */
export const SPACE_SWIPE_IDLE: SpaceSwipeState = {
  travel: 0,
  lastAt: Number.NEGATIVE_INFINITY,
  spent: false,
};

/** The wheel's travel in pixels; line-mode wheels report lines. */
export function wheelPixels(event: Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode">): {
  readonly dx: number;
  readonly dy: number;
} {
  const scale = event.deltaMode === 1 ? 16 : 1;
  return { dx: event.deltaX * scale, dy: event.deltaY * scale };
}

export function isHorizontalSwipe(dx: number, dy: number): boolean {
  return Math.abs(dx) > Math.abs(dy) * 1.2;
}

export type SpaceSwipeStep =
  /** Not a sideways wheel: the list scrolls as usual. */
  | { readonly kind: "scroll" }
  | { readonly kind: "ignore" }
  | { readonly kind: "drag"; readonly offset: number }
  | { readonly kind: "switch"; readonly direction: -1 | 1 };

/** Smooth asymptotic rubber-band offset at the ends so resistance never kinks. */
function edgeOffset(absTravel: number, maxOffset = 24): number {
  return (maxOffset * absTravel) / (absTravel + maxOffset * 2.5);
}

const isQuietSince = (state: SpaceSwipeState, now: number) =>
  now - state.lastAt > SWIPE_IDLE_RESET_MS;

/**
 * A wheel the swipe doesn't take (one a scroller inside the sidebar takes): it keeps a gesture
 * under way going, and after a quiet starts a new one from nothing.
 */
export function touchSpaceSwipe(state: SpaceSwipeState, now: number): SpaceSwipeState {
  return isQuietSince(state, now)
    ? { ...SPACE_SWIPE_IDLE, lastAt: now }
    : { ...state, lastAt: now };
}

/**
 * One wheel event: one Space per gesture, however long its tail. Sideways travel past the
 * threshold toward a Space that exists switches once; the rest of the gesture is ignored until
 * the wheel goes quiet, its drift up or down included. Short of it, or at either end, the content
 * follows with resistance.
 */
export function stepSpaceSwipe(
  state: SpaceSwipeState,
  input: {
    readonly dx: number;
    readonly dy: number;
    readonly now: number;
    readonly canGo: (direction: -1 | 1) => boolean;
  },
): { readonly state: SpaceSwipeState; readonly step: SpaceSwipeStep } {
  if (!isHorizontalSwipe(input.dx, input.dy)) {
    return { state: touchSpaceSwipe(state, input.now), step: { kind: "scroll" } };
  }
  const fresh = isQuietSince(state, input.now);
  if (state.spent && !fresh) {
    return { state: { ...state, lastAt: input.now }, step: { kind: "ignore" } };
  }
  const travel = (fresh ? 0 : state.travel) + input.dx;
  const next = { travel, lastAt: input.now, spent: false };
  if (travel === 0) return { state: next, step: { kind: "drag", offset: 0 } };
  const direction: -1 | 1 = travel > 0 ? 1 : -1;
  if (!input.canGo(direction)) {
    return {
      state: next,
      step: { kind: "drag", offset: -direction * edgeOffset(Math.abs(travel)) },
    };
  }
  if (Math.abs(travel) >= SWIPE_THRESHOLD_PX) {
    return {
      state: { travel: 0, lastAt: input.now, spent: true },
      step: { kind: "switch", direction },
    };
  }
  return { state: next, step: { kind: "drag", offset: -travel * 0.55 } };
}

/** The wheel is over something that scrolls sideways itself, not the sidebar's vertical list. */
export function scrollsHorizontally(target: Element | null, boundary: Element): boolean {
  for (
    let element = target;
    element !== null && element !== boundary;
    element = element.parentElement
  ) {
    // The sidebar's ScrollArea viewport uses `overflow: auto` for vertical scrolling; transient
    // horizontal overflow (e.g. a Space slide animation or wide row) must not block Space swipes.
    if (element.getAttribute("data-slot") === "scroll-area-viewport") continue;
    if (element.scrollWidth <= element.clientWidth + 1) continue;
    const { overflowX } = getComputedStyle(element);
    if (overflowX === "auto" || overflowX === "scroll") return true;
  }
  return false;
}

/** The digit of a Ctrl+1 to Ctrl+9 press with no other modifier, else null. */
export function spaceShortcutIndex(
  event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
): number | null {
  if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null;
  return /^[1-9]$/u.test(event.key) ? Number(event.key) - 1 : null;
}
