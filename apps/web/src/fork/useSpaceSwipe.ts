import { useEffect } from "react";

import { claimHistorySwipe } from "~/components/HistorySwipeNavigation";
import { useStableCallback } from "~/hooks/useStableCallback";
import { isMacPlatform } from "~/lib/utils";

import {
  beginNativeSpaceSwipe,
  edgeBounceFrames,
  endNativeSpaceSwipe,
  isHorizontalSwipe,
  scrollsHorizontally,
  SPACE_SWIPE_IDLE,
  stepSpaceSwipe,
  SWIPE_IDLE_RESET_MS,
  touchSpaceSwipe,
  wheelPixels,
} from "./spaceSwipe.logic";

const SLIDE_SELECTOR = "[data-fork-space-slide]";
const SPRING_BACK_MS = 180;
const EDGE_BOUNCE_MS = 260;

function cancelSlideAnimations(frame: HTMLElement) {
  for (const element of frame.querySelectorAll<HTMLElement>(SLIDE_SELECTOR)) {
    for (const animation of element.getAnimations()) animation.cancel();
  }
}

function setSlideOffset(frame: HTMLElement, offset: number, animate: boolean) {
  for (const element of frame.querySelectorAll<HTMLElement>(SLIDE_SELECTOR)) {
    element.style.transition = animate
      ? `transform ${SPRING_BACK_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`
      : offset === 0
        ? ""
        : "none";
    element.style.transform = offset === 0 ? "" : `translateX(${offset}px)`;
  }
}

function clearSlideStyles(frame: HTMLElement) {
  for (const element of frame.querySelectorAll<HTMLElement>(SLIDE_SELECTOR)) {
    element.style.transition = "";
    element.style.transform = "";
  }
}

/** One nudge out and back, on its own clock, so the gesture's tail can't hold it out. */
function playEdgeBounce(frame: HTMLElement, direction: -1 | 1) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const keyframes = edgeBounceFrames(direction).map((point) => ({
    transform: point.offset === 0 ? "none" : `translateX(${point.offset}px)`,
    offset: point.at,
  }));
  for (const element of frame.querySelectorAll<HTMLElement>(SLIDE_SELECTOR)) {
    element.animate(keyframes, {
      duration: EDGE_BOUNCE_MS,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    });
  }
}

/**
 * Two-finger horizontal swipes on the sidebar switch Spaces, one per gesture (stepSpaceSwipe). The
 * content follows the fingers until the switch, springs back when the gesture stops short, and
 * bounces once past the first or last Space.
 */
export function useSpaceSwipe(
  frame: HTMLElement | null,
  options: {
    readonly enabled: boolean;
    readonly canGo: (direction: -1 | 1) => boolean;
    readonly onSwitch: (direction: -1 | 1) => void;
  },
): void {
  const canGo = useStableCallback(options.canGo);
  const onSwitch = useStableCallback(options.onSwitch);
  const { enabled } = options;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the sidebar wheel listener (and on macOS desktop the trackpad gesture bracket) while Spaces can switch, so a sideways swipe never also scrolls or navigates back
  useEffect(() => {
    if (frame === null || !enabled) return;
    let state = SPACE_SWIPE_IDLE;
    let releaseTimer: ReturnType<typeof setTimeout> | undefined;
    let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
    let dragging = false;
    const bridge = window.desktopBridge;
    // macOS desktop marks each trackpad gesture, momentum included, with Electron's scroll begin
    // and end. Chromium sends them only for a gesture whose first wheel the page let through, so
    // there the wheels are never cancelled; the web reads gestures from the wheel's pattern.
    const native =
      bridge !== undefined && isMacPlatform(navigator.platform)
        ? [
            bridge.onTrackpadScrollBegin(() => {
              state = beginNativeSpaceSwipe(state, performance.now());
            }),
            bridge.onTrackpadScrollEnd(() => {
              state = endNativeSpaceSwipe(state);
            }),
          ]
        : null;
    // The gesture ends with the quiet that resets its travel.
    const releaseOnQuiet = () => {
      clearTimeout(releaseTimer);
      releaseTimer = setTimeout(() => {
        dragging = false;
        setSlideOffset(frame, 0, true);
        cleanupTimer = setTimeout(() => clearSlideStyles(frame), SPRING_BACK_MS + 20);
      }, SWIPE_IDLE_RESET_MS);
    };
    const onWheel = (event: WheelEvent) => {
      const { dx, dy } = wheelPixels(event);
      // When the wheel happened, not when a busy main thread got to it.
      const now = event.timeStamp;
      // Only defer to an inner horizontal scroller before a Space drag starts; once dragging,
      // our own translateX must never abort the gesture.
      if (
        isHorizontalSwipe(dx, dy) &&
        !dragging &&
        scrollsHorizontally(event.target instanceof Element ? event.target : null, frame)
      ) {
        state = touchSpaceSwipe(state, now);
        return;
      }
      const result = stepSpaceSwipe(state, { dx, dy, now, canGo });
      state = result.state;
      const { step } = result;
      if (step.kind === "scroll") {
        if (dragging) releaseOnQuiet();
        return;
      }
      if (native === null) event.preventDefault();
      clearTimeout(releaseTimer);
      clearTimeout(cleanupTimer);
      if (step.kind === "ignore") return;
      if (step.kind === "bounce") {
        dragging = false;
        // A bounce, like a switch, is the gesture's whole effect: no Back or Forward when it ends.
        claimHistorySwipe();
        cancelSlideAnimations(frame);
        clearSlideStyles(frame);
        playEdgeBounce(frame, step.direction);
        return;
      }
      if (step.kind === "switch") {
        dragging = false;
        clearSlideStyles(frame);
        claimHistorySwipe();
        onSwitch(step.direction);
        return;
      }
      if (!dragging) {
        if (step.offset === 0) return;
        dragging = true;
        cancelSlideAnimations(frame);
      }
      setSlideOffset(frame, step.offset, false);
      releaseOnQuiet();
    };
    frame.addEventListener("wheel", onWheel, { passive: native !== null });
    return () => {
      clearTimeout(releaseTimer);
      clearTimeout(cleanupTimer);
      for (const unsubscribe of native ?? []) unsubscribe();
      frame.removeEventListener("wheel", onWheel);
      clearSlideStyles(frame);
    };
  }, [canGo, enabled, frame, onSwitch]);
}
