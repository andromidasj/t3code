/** Horizontal travel, in pixels, that switches the Space. */
const SWIPE_THRESHOLD = 55;
/** A switch ignores the trackpad's same-direction momentum tail until quiet this long. */
export const SWIPE_QUIET_MS = 140;
/** Brief guard against trackpad lift bounce before allowing an immediate new or reverse swipe. */
export const SWIPE_REVERSE_GUARD_MS = 90;
/** A pause this long starts a new gesture. */
const SWIPE_RESET_MS = 220;
/** Minimum pixel jump above a decaying momentum tail that signals a fresh same-direction flick. */
const SWIPE_REIMPULSE_MIN_PX = 10;
const SWIPE_REIMPULSE_RATIO = 2;

export interface SpaceSwipeState {
  travel: number;
  lastAt: number;
  /** While set, decaying same-direction wheel events extend the quiet window instead of moving. */
  coolingUntil: number;
  /** Peak |dx| seen before momentum starts decaying; decay must occur before re-impulse unlocks. */
  coolingPeakAbsDx: number;
  /** Smallest |dx| seen after decay began, so a fresh flick breaks out of a long momentum tail. */
  coolingMinAbsDx: number;
  coolingDecayed: boolean;
  lastSwitchAt: number;
  lastSwitchDirection: -1 | 1 | null;
}

export function createSpaceSwipeState(): SpaceSwipeState {
  return {
    travel: 0,
    lastAt: Number.NEGATIVE_INFINITY,
    coolingUntil: Number.NEGATIVE_INFINITY,
    coolingPeakAbsDx: 0,
    coolingMinAbsDx: Number.POSITIVE_INFINITY,
    coolingDecayed: false,
    lastSwitchAt: Number.NEGATIVE_INFINITY,
    lastSwitchDirection: null,
  };
}

/** Ends post-switch cooldown immediately (e.g. when a new trackpad scroll gesture begins). */
export function resetSpaceSwipeCooldown(state: SpaceSwipeState): void {
  state.coolingUntil = Number.NEGATIVE_INFINITY;
  state.coolingPeakAbsDx = 0;
  state.coolingMinAbsDx = Number.POSITIVE_INFINITY;
  state.coolingDecayed = false;
  state.travel = 0;
}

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
  | { readonly kind: "cooling" }
  | { readonly kind: "drag"; readonly offset: number }
  | { readonly kind: "switch"; readonly direction: -1 | 1 };

/** Smooth asymptotic rubber-band offset at the ends so resistance never kinks. */
function edgeOffset(absTravel: number, maxOffset = 24): number {
  return (maxOffset * absTravel) / (absTravel + maxOffset * 2.5);
}

/**
 * One horizontal wheel event. Travel past the threshold switches once toward a Space that
 * exists; short of it, or at either end, the content follows the fingers with resistance.
 */
export function stepSpaceSwipe(
  state: SpaceSwipeState,
  input: {
    readonly dx: number;
    readonly now: number;
    readonly canGo: (direction: -1 | 1) => boolean;
    readonly deltaMode?: number;
  },
): SpaceSwipeStep {
  const absDx = Math.abs(input.dx);
  if (input.now < state.coolingUntil) {
    const incomingDirection: -1 | 1 | 0 = input.dx > 0 ? 1 : input.dx < 0 ? -1 : 0;
    const pastGuard = input.now - state.lastSwitchAt >= SWIPE_REVERSE_GUARD_MS;
    const isReverse =
      incomingDirection !== 0 &&
      state.lastSwitchDirection !== null &&
      incomingDirection !== state.lastSwitchDirection &&
      pastGuard;
    const isReimpulse =
      incomingDirection !== 0 &&
      pastGuard &&
      state.coolingDecayed &&
      absDx >= SWIPE_REIMPULSE_MIN_PX &&
      absDx >= state.coolingMinAbsDx * SWIPE_REIMPULSE_RATIO;
    const isLineWheel = incomingDirection !== 0 && input.deltaMode === 1 && pastGuard;
    if (!isReverse && !isReimpulse && !isLineWheel) {
      if (absDx > 0) {
        if (!state.coolingDecayed) {
          if (absDx >= state.coolingPeakAbsDx) {
            state.coolingPeakAbsDx = absDx;
          } else if (absDx <= state.coolingPeakAbsDx * 0.7) {
            state.coolingDecayed = true;
            state.coolingMinAbsDx = absDx;
          }
        } else {
          state.coolingMinAbsDx = Math.min(state.coolingMinAbsDx, absDx);
        }
      }
      state.coolingUntil = input.now + SWIPE_QUIET_MS;
      return { kind: "cooling" };
    }
    resetSpaceSwipeCooldown(state);
  }
  if (input.now - state.lastAt > SWIPE_RESET_MS) state.travel = 0;
  state.lastAt = input.now;
  state.travel += input.dx;
  if (state.travel === 0) return { kind: "drag", offset: 0 };
  const direction: -1 | 1 = state.travel > 0 ? 1 : -1;
  const atEdge = !input.canGo(direction);
  if (!atEdge && Math.abs(state.travel) >= SWIPE_THRESHOLD) {
    state.travel = 0;
    state.coolingUntil = input.now + SWIPE_QUIET_MS;
    state.coolingPeakAbsDx = absDx;
    state.coolingMinAbsDx = Number.POSITIVE_INFINITY;
    state.coolingDecayed = false;
    state.lastSwitchAt = input.now;
    state.lastSwitchDirection = direction;
    return { kind: "switch", direction };
  }
  return {
    kind: "drag",
    offset: atEdge ? -direction * edgeOffset(Math.abs(state.travel)) : -state.travel * 0.55,
  };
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
