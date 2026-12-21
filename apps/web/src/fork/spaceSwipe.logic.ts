/** Sideways travel, in pixels, that switches the Space; tune on a real trackpad. */
export const SWIPE_THRESHOLD_PX = 40;
/**
 * A wheel quiet this long ends the gesture, its momentum tail included. A backstop: a fresh push
 * during the tail starts the next gesture sooner (see stepSpaceSwipe).
 */
export const SWIPE_IDLE_RESET_MS = 180;
/** A spent gesture's tail has begun to decay once its speed drops to this share of its peak. */
const SWIPE_DECAY_RATIO = 0.6;
/**
 * A tail's speed is its travel over at least this long a stretch of wheels, not one wheel's gap:
 * Chromium merges queued wheels when the main thread is busy, and one wheel's timing or a pixel
 * of rounding can be off, but neither moves a few frames' total.
 */
const SWIPE_WINDOW_MS = 40;
/**
 * Once the tail decays, two stretches in a row at least this much faster (px/ms, 4 px a 16 ms
 * frame) and this many times faster than its slowest are fingers pushing again: inertia only
 * slows.
 */
const SWIPE_RISE_SPEED = 0.25;
const SWIPE_RISE_RATIO = 1.5;
/** A reverse wheel this many pixels against the spent gesture is a new push at once. */
const SWIPE_REVERSE_PX = 4;
/** Sideways travel toward a Space that doesn't exist that plays the edge bounce. */
export const EDGE_BOUNCE_PX = 12;

/** One sideways gesture so far. */
export interface SpaceSwipeState {
  /** Travel since the gesture began, until it switches. */
  readonly travel: number;
  /** When its last wheel came, for the quiet that ends it. */
  readonly lastAt: number;
  /** The way it switched or bounced, after which its tail moves nothing; null until then. */
  readonly spent: -1 | 1 | null;
  /** The spent gesture's fastest stretch (px/ms), until its tail decays. */
  readonly peak: number;
  /** The slowest stretch (px/ms) since the tail decayed; Infinity until it has. */
  readonly low: number;
  /** The current stretch's travel along the spent way, and when it began. */
  readonly stretch: number;
  readonly stretchFrom: number;
  /** A stretch's travel that rose out of the decayed tail, until the next confirms it; else 0. */
  readonly rise: number;
  /**
   * Electron's trackpad scroll bracket on macOS: "open" from scroll begin, "ended" after the end
   * of one that switched; null on the web, where the wheel's own pattern marks gestures, and on
   * desktop outside any gesture's bracket.
   */
  readonly native: "open" | "ended" | null;
  /**
   * The open bracket took over wheels that came before its begin, which a quiet before the next
   * wheel shows were another gesture's after all; false once a wheel follows.
   */
  readonly leadIn: boolean;
}

/** No gesture under way; also where a new physical gesture (Electron's scroll begin) starts. */
export const SPACE_SWIPE_IDLE: SpaceSwipeState = {
  travel: 0,
  lastAt: Number.NEGATIVE_INFINITY,
  spent: null,
  peak: 0,
  low: Number.POSITIVE_INFINITY,
  stretch: 0,
  stretchFrom: Number.NEGATIVE_INFINITY,
  rise: 0,
  native: null,
  leadIn: false,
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
  | { readonly kind: "switch"; readonly direction: -1 | 1 }
  /** Toward a Space that doesn't exist: one short nudge that springs back (edgeBounceFrames). */
  | { readonly kind: "bounce"; readonly direction: -1 | 1 };

/** The edge bounce's offsets in pixels, as keyframes: a few pixels out, then back to rest. */
export function edgeBounceFrames(direction: -1 | 1): ReadonlyArray<{
  readonly offset: number;
  readonly at: number;
}> {
  return [
    { offset: 0, at: 0 },
    { offset: -direction * 6, at: 0.3 },
    { offset: 0, at: 1 },
  ];
}

const isQuietSince = (state: SpaceSwipeState, now: number) =>
  now - state.lastAt > SWIPE_IDLE_RESET_MS;

/**
 * A wheel the swipe doesn't take (one a scroller inside the sidebar takes): it keeps a gesture
 * under way going, and after a quiet starts a new one from nothing.
 */
export function touchSpaceSwipe(state: SpaceSwipeState, now: number): SpaceSwipeState {
  const current = settleLeadIn(state, now);
  return isQuietSince(current, now) && current.native !== "open"
    ? { ...SPACE_SWIPE_IDLE, lastAt: now }
    : { ...current, lastAt: now };
}

/** A lead-in a quiet separates from this wheel was another gesture: the bracket starts afresh. */
function settleLeadIn(state: SpaceSwipeState, now: number): SpaceSwipeState {
  if (!state.leadIn) return state;
  return isQuietSince(state, now)
    ? { ...SPACE_SWIPE_IDLE, native: "open" }
    : { ...state, leadIn: false };
}

/**
 * Electron's trackpad scroll begin: fingers touched down. A gesture's first wheels reach the page
 * before its begin, however late a busy renderer handles it, so wheels outside any bracket since
 * the last quiet are this gesture's: a spent one stays spent and a short one keeps its travel.
 * Only wheel timestamps tell a quiet; the begin's own handling time never does.
 */
export function beginNativeSpaceSwipe(state: SpaceSwipeState): SpaceSwipeState {
  return state.native === null
    ? { ...state, native: "open", leadIn: true }
    : { ...SPACE_SWIPE_IDLE, native: "open" };
}

/**
 * Electron's trackpad scroll end, after the gesture's momentum (Chromium holds a lifted
 * gesture's end until it knows no momentum follows). Wheels after a switched gesture's end are
 * still its tail until the next begin or a quiet; after an unspent one's, the next gesture's.
 */
export function endNativeSpaceSwipe(state: SpaceSwipeState): SpaceSwipeState {
  if (state.native !== "open") return state;
  return state.spent === null ? SPACE_SWIPE_IDLE : { ...state, native: "ended" };
}

const spentAt = (state: SpaceSwipeState, direction: -1 | 1, now: number): SpaceSwipeState => ({
  ...SPACE_SWIPE_IDLE,
  native: state.native,
  lastAt: now,
  spent: direction,
  stretchFrom: now,
});

/**
 * A spent gesture's wheel: its tail (spent) or fingers pushing again (the state a new gesture
 * starts from, carrying the push's travel before this wheel). Inertia keeps its direction and
 * slows; a wheel the other way, or two stretches in a row well faster than the tail's slowest
 * once it decayed, is a new push.
 */
function readTail(
  state: SpaceSwipeState & { readonly spent: -1 | 1 },
  dx: number,
  now: number,
): SpaceSwipeState {
  const along = dx * state.spent;
  if (along <= -SWIPE_REVERSE_PX) return { ...SPACE_SWIPE_IDLE, lastAt: now };
  const stretch = state.stretch + Math.max(along, 0);
  const elapsed = now - state.stretchFrom;
  if (elapsed < SWIPE_WINDOW_MS) return { ...state, lastAt: now, stretch };
  const speed = stretch / elapsed;
  const next = { ...state, lastAt: now, stretch: 0, stretchFrom: now };
  if (state.low === Number.POSITIVE_INFINITY) {
    return speed <= state.peak * SWIPE_DECAY_RATIO
      ? { ...next, low: speed }
      : { ...next, peak: Math.max(state.peak, speed) };
  }
  const rising = speed >= state.low + SWIPE_RISE_SPEED && speed >= state.low * SWIPE_RISE_RATIO;
  if (!rising) return { ...next, low: Math.min(state.low, speed), rise: 0 };
  if (state.rise === 0) return { ...next, rise: stretch };
  return {
    ...SPACE_SWIPE_IDLE,
    lastAt: now,
    travel: (state.rise + state.stretch) * state.spent,
  };
}

/**
 * One wheel event: one Space per gesture. Sideways travel past the threshold toward a Space that
 * exists switches once; the rest of the gesture, its inertia and drift up or down included, is
 * ignored until fingers push again or the wheel goes quiet. Short of it the content follows with
 * resistance. Toward a Space that doesn't exist nothing moves until the travel plays one bounce.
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
  const settled = settleLeadIn(state, input.now);
  // An open native gesture is one gesture however long it rests or however its speed rises.
  let current =
    settled.native !== "open" && isQuietSince(settled, input.now) ? SPACE_SWIPE_IDLE : settled;
  if (current.spent !== null) {
    if (current.native !== null) {
      return { state: { ...current, lastAt: input.now }, step: { kind: "ignore" } };
    }
    current = readTail({ ...current, spent: current.spent }, input.dx, input.now);
    if (current.spent !== null) return { state: current, step: { kind: "ignore" } };
  }
  const travel = current.travel + input.dx;
  const next: SpaceSwipeState = {
    ...SPACE_SWIPE_IDLE,
    native: current.native,
    travel,
    lastAt: input.now,
  };
  if (travel === 0) return { state: next, step: { kind: "drag", offset: 0 } };
  const direction: -1 | 1 = travel > 0 ? 1 : -1;
  if (!input.canGo(direction)) {
    // Short of the bounce the content rests, so a drag that reversed past the end lets go.
    return Math.abs(travel) >= EDGE_BOUNCE_PX
      ? {
          state: spentAt(current, direction, input.now),
          step: { kind: "bounce", direction },
        }
      : { state: next, step: { kind: "drag", offset: 0 } };
  }
  if (Math.abs(travel) >= SWIPE_THRESHOLD_PX) {
    return {
      state: spentAt(current, direction, input.now),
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
