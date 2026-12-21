import { describe, expect, it } from "vite-plus/test";

import {
  beginNativeSpaceSwipe,
  EDGE_BOUNCE_PX,
  edgeBounceFrames,
  endNativeSpaceSwipe,
  isHorizontalSwipe,
  SPACE_SWIPE_IDLE,
  spaceShortcutIndex,
  stepSpaceSwipe,
  SWIPE_IDLE_RESET_MS,
  SWIPE_THRESHOLD_PX,
  wheelPixels,
  type SpaceSwipeStep,
} from "./spaceSwipe.logic";

const always = () => true;

/**
 * Feeds wheel events `[dx, ms since the last, dy]` through the reducer and lists what each did.
 */
function replay(
  events: ReadonlyArray<readonly [dx: number, gap: number, dy?: number]>,
  canGo: (direction: -1 | 1) => boolean = always,
): SpaceSwipeStep[] {
  let state = SPACE_SWIPE_IDLE;
  let now = 1000;
  return events.map(([dx, gap, dy = 0]) => {
    now += gap;
    const result = stepSpaceSwipe(state, { dx, dy, now, canGo });
    state = result.state;
    return result.step;
  });
}

type NativeEvent = "begin" | "end" | readonly [dx: number, gap: number, dy?: number];

/**
 * Like replay, with Electron's trackpad scroll begin and end between the wheels (macOS desktop).
 * A begin comes in the order a busy renderer handles it, which is why it carries no time.
 */
function replayNative(events: ReadonlyArray<NativeEvent>): SpaceSwipeStep[] {
  let state = SPACE_SWIPE_IDLE;
  let now = 1000;
  return events.flatMap((event) => {
    if (event === "begin") {
      state = beginNativeSpaceSwipe(state);
      return [];
    }
    if (event === "end") {
      state = endNativeSpaceSwipe(state);
      return [];
    }
    const [dx, gap, dy = 0] = event;
    now += gap;
    const result = stepSpaceSwipe(state, { dx, dy, now, canGo: always });
    state = result.state;
    return [result.step];
  });
}

/** Round 7's diagonal flick (r7 xc#1): both axes decay, a few frames tip into vertical scrolls. */
const DIAGONAL_X = [
  18, 30, 34, 31, 28, 25, 22, 20, 18, 16, 15, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1,
];
const DIAGONAL_Y = [
  14, 24, 27, 25, 22, 21, 19, 16, 14, 13, 12, 10, 9, 8, 7, 6, 6, 5, 4, 3, 2, 2, 1,
];
const diagonalFlick = DIAGONAL_X.map((dx, index) => [dx, 16, DIAGONAL_Y[index]!] as const);

const switches = (steps: ReadonlyArray<SpaceSwipeStep>) =>
  steps.flatMap((step) => (step.kind === "switch" ? [step.direction] : []));

/** A macOS flick: a fast push, then an inertia tail decaying over about a second. */
const flick = (sign: 1 | -1): Array<readonly [number, number]> => [
  [sign * 18, 16],
  [sign * 30, 16],
  [sign * 34, 16],
  ...[28, 22, 18, 14, 11, 9, 7, 6, 5, 4, 3, 3, 2, 2, 1, 1, 1, 1, 1, 1].map(
    (dx) => [sign * dx, 16] as const,
  ),
];

describe("Space swipe", () => {
  it("counts only clearly sideways wheels, in pixels", () => {
    expect(isHorizontalSwipe(30, 20)).toBe(true);
    expect(isHorizontalSwipe(30, 26)).toBe(false);
    expect(wheelPixels({ deltaX: 2, deltaY: 1, deltaMode: 1 })).toEqual({ dx: 32, dy: 16 });
    expect(wheelPixels({ deltaX: 2, deltaY: 1, deltaMode: 0 })).toEqual({ dx: 2, dy: 1 });
  });

  it("switches once per flick and ignores its whole inertia tail", () => {
    const steps = replay(flick(1));
    expect(switches(steps)).toEqual([1]);
    const at = steps.findIndex((step) => step.kind === "switch");
    expect(steps.slice(0, at).every((step) => step.kind === "drag")).toBe(true);
    expect(steps.slice(at + 1).every((step) => step.kind === "ignore")).toBe(true);
  });

  it("switches again for a second swipe that starts during the first one's inertia", () => {
    // 250 ms after the first began, its tail is a few pixels a frame.
    const first = flick(1);
    const elapsed = (events: ReadonlyArray<readonly [number, number]>) =>
      events.reduce((sum, [, gap]) => sum + gap, 0);
    const beforeSecond = first.filter((_, index) => elapsed(first.slice(0, index + 1)) <= 250);
    expect(switches(replay([...beforeSecond, ...flick(1)]))).toEqual([1, 1]);
    // Either way, with no quiet between them.
    expect(switches(replay([...beforeSecond, ...flick(-1)]))).toEqual([1, -1]);
  });

  it("takes tail wheels that arrive merged for the tail, not a new swipe", () => {
    // Chromium sums queued wheels into one when the main thread is busy, as after a switch.
    const decay: number[] = [];
    for (let dx = 28; Math.floor(dx) >= 1; dx *= 0.93) decay.push(Math.floor(dx));
    const smooth = [6, 12, 20, 28, 32, 30, ...decay].map((dx) => [dx, 8] as const);
    const pair = decay.indexOf(12);
    expect(decay.slice(pair, pair + 2)).toEqual([12, 11]);
    const merged = [...smooth.slice(0, 6 + pair), [23, 16] as const, ...smooth.slice(6 + pair + 2)];
    expect(switches(replay(smooth))).toEqual([1]);
    expect(switches(replay(merged))).toEqual([1]);
    // Two tail samples batched as one: the same travel over the same time.
    const start = [18, 30, 34, 31, 28, 25, 22, 20].map((dx) => [dx, 16] as const);
    const end = [15, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((dx) => [dx, 16] as const);
    expect(switches(replay([...start, [18, 16], [16, 16], ...end]))).toEqual([1]);
    expect(switches(replay([...start, [34, 32], ...end]))).toEqual([1]);
    for (const events of [merged, [...start, [34, 32] as const, ...end]]) {
      expect(replay(events, () => false).filter((step) => step.kind === "bounce")).toHaveLength(1);
    }
  });

  it("takes a tail with one late wheel or a few pixels of rounding for the tail", () => {
    const decay: number[] = [];
    for (let dx = 28; Math.floor(dx) >= 1; dx *= 0.93) decay.push(Math.floor(dx));
    const smooth = [6, 12, 20, 28, 32, 30, ...decay];
    const at = (deltas: ReadonlyArray<number>, late = -1, by = 0) =>
      deltas.map(
        (dx, index) =>
          [
            dx,
            index === 0 ? 8 : 8 + (index === late ? by : 0) - (index === late + 1 ? by : 0),
          ] as const,
      );
    const rounded = [...smooth];
    rounded.splice(rounded.indexOf(4), 4, 3, 5, 5, 2);
    for (const events of [at(smooth), at(rounded)]) {
      expect(switches(replay(events))).toEqual([1]);
      expect(replay(events, () => false).filter((step) => step.kind === "bounce")).toHaveLength(1);
    }
    for (let late = 1; late < smooth.length; late += 1) {
      for (const by of [6, -6]) {
        expect(switches(replay(at(smooth, late, by)))).toEqual([1]);
        expect(
          replay(at(smooth, late, by), () => false).filter((step) => step.kind === "bounce"),
        ).toHaveLength(1);
      }
    }
    // A second push 248 ms in still switches again.
    expect(switches(replay(at([...smooth.slice(0, 31), ...smooth])))).toEqual([1, 1]);
  });

  it("never switches twice for a decaying tail with seeded pixel and timing jitter", () => {
    const decay: number[] = [];
    for (let dx = 28; Math.floor(dx) >= 1; dx *= 0.93) decay.push(Math.floor(dx));
    const smooth = [6, 12, 20, 28, 32, 30, ...decay];
    for (let seed = 1; seed <= 300; seed += 1) {
      let value = seed;
      const random = () => (value = (value * 16807) % 2147483647) / 2147483647;
      const jitter = (spread: number) => Math.round((random() * 2 - 1) * spread);
      const events = smooth.map((dx) => [Math.max(0, dx + jitter(1)), 8 + jitter(6)] as const);
      expect(switches(replay(events)), `seed ${seed}`).toEqual([1]);
      expect(
        replay(events, () => false).filter((step) => step.kind === "bounce"),
        `seed ${seed}`,
      ).toHaveLength(1);
    }
  });

  it("takes jitter in an inertia tail for the tail, not a new swipe", () => {
    const jittery = [34, 30, 22, 16, 12, 9, 11, 8, 6, 9, 5, 4, 6, 3, 5, 2, 3, 1, 2, 1, -1, 1];
    const steps = replay([[20, 16], [30, 16], ...jittery.map((dx) => [dx, 16] as const)]);
    expect(switches(steps)).toEqual([1]);
    expect(steps.slice(2).every((step) => step.kind === "ignore")).toBe(true);
  });

  it("keeps a switched gesture going through its drift up or down, which still scrolls", () => {
    const drift = Array.from({ length: 14 }, () => [1, 16, 5] as const);
    const steps = replay([[42, 16], ...drift, [42, 16]]);
    expect(switches(steps)).toEqual([1]);
    expect(steps.slice(1, -1).every((step) => step.kind === "scroll")).toBe(true);
    expect(steps.at(-1)).toEqual({ kind: "ignore" });
    // A vertical scroll after the quiet starts nothing: the next push is a new gesture.
    const later = replay([
      [42, 16],
      [0, SWIPE_IDLE_RESET_MS + 1, 30],
      [42, 16],
    ]);
    expect(switches(later)).toEqual([1, 1]);
  });

  it("follows a slow swipe until it travels the threshold, then switches once", () => {
    const steps = replay(Array.from({ length: 40 }, () => [3, 30] as const));
    expect(switches(steps)).toEqual([1]);
    const at = steps.findIndex((step) => step.kind === "switch");
    // 3 px a step reaches 40 px on the 14th.
    expect(at).toBe(Math.ceil(SWIPE_THRESHOLD_PX / 3) - 1);
    expect(steps[0]).toEqual({ kind: "drag", offset: -3 * 0.55 });
    expect(steps.slice(at + 1).every((step) => step.kind === "ignore")).toBe(true);
  });

  it("switches again for a second swipe once the wheel went quiet, either way", () => {
    const quiet = SWIPE_IDLE_RESET_MS + 1;
    const second = (sign: 1 | -1) => {
      const [first, ...rest] = flick(sign);
      return [[first![0], quiet] as const, ...rest];
    };
    expect(switches(replay([...flick(1), ...second(1), ...second(-1)]))).toEqual([1, 1, -1]);
  });

  it("starts a gesture over after a pause short of the threshold", () => {
    const steps = replay([
      [30, 16],
      [30, SWIPE_IDLE_RESET_MS + 1],
    ]);
    expect(steps.map((step) => step.kind)).toEqual(["drag", "drag"]);
  });

  it("bounces once at either end, moving nothing else and coming back to rest", () => {
    const steps = replay(flick(-1), () => false);
    expect(steps.filter((step) => step.kind === "bounce")).toEqual([
      { kind: "bounce", direction: -1 },
    ]);
    // Short of the bounce, and for the rest of the gesture, nothing moves.
    expect(steps.every((step) => step.kind === "bounce" || step.kind === "ignore")).toBe(true);
    // The flick's first wheel already travels past EDGE_BOUNCE_PX.
    expect(Math.abs(flick(-1)[0]![0])).toBeGreaterThanOrEqual(EDGE_BOUNCE_PX);
    expect(steps[0]).toEqual({ kind: "bounce", direction: -1 });
    // A few pixels out, against the swipe, and back to zero offset.
    const frames = edgeBounceFrames(-1);
    expect(frames.at(0)).toEqual({ offset: 0, at: 0 });
    expect(frames.at(-1)).toEqual({ offset: 0, at: 1 });
    expect(Math.max(...frames.map((frame) => Math.abs(frame.offset)))).toBeLessThanOrEqual(8);
    expect(frames.find((frame) => frame.offset !== 0)?.offset).toBeGreaterThan(0);
    // A short drag that reverses past the end comes back to rest.
    const toNext = (direction: -1 | 1) => direction === 1;
    expect(
      replay(
        [
          [8, 16],
          [8, 16],
          [-22, 16],
        ],
        toNext,
      ).at(-1),
    ).toEqual({
      kind: "drag",
      offset: 0,
    });
    expect(
      replay(
        [
          [26, 16],
          [-32, 16],
        ],
        toNext,
      ).at(-1),
    ).toEqual({ kind: "drag", offset: 0 });
    // A second swipe bounces again, at once.
    expect(
      replay([...flick(-1).slice(0, 12), ...flick(-1)], () => false).filter(
        (step) => step.kind === "bounce",
      ),
    ).toHaveLength(2);
  });
});

describe("Space swipe on macOS desktop (native gesture bracket)", () => {
  it("switches once for one diagonal flick that the web rule would switch twice", () => {
    expect(switches(replay(diagonalFlick))).toEqual([1, 1]);
    expect(switches(replayNative(["begin", ...diagonalFlick, "end"]))).toEqual([1]);
  });

  it("switches again at once for a second gesture right behind the first", () => {
    const steps = replayNative([
      "begin",
      ...diagonalFlick.slice(0, 8),
      "end",
      "begin",
      ...diagonalFlick,
      "end",
    ]);
    expect(switches(steps)).toEqual([1, 1]);
  });

  it("gives momentum after the end to the ended gesture, however it speeds up", () => {
    const rising = [2, 1, 1, 8, 14, 20, 1, 1].map((dx) => [dx, 16] as const);
    const steps = replayNative(["begin", [42, 16], "end", ...rising]);
    expect(switches(steps)).toEqual([1]);
    expect(steps.slice(1).every((step) => step.kind === "ignore")).toBe(true);
  });

  it("keeps a switch from the gesture's first wheel, which arrives before its begin", () => {
    const steps = replayNative([
      "begin",
      [42, 16],
      "end",
      [42, 300],
      "begin",
      [30, 16],
      [30, 16],
      "end",
    ]);
    expect(switches(steps)).toEqual([1, 1]);
  });

  it("switches once when the begin is handled well after a first-wheel switch (r1 x1#1)", () => {
    // Reviewer 2's flick: the switch's re-render holds the begin back 64 ms.
    const flick = replayNative([
      [20, 0],
      [25, 16],
      "begin",
      ...[34, 31, 28, 25, 22].map((dx, index) => [dx, index === 0 ? 66 : 16] as const),
      "end",
    ]);
    expect(switches(flick)).toEqual([1]);
    // A begin handled 70 ms late, then a queued wheel stamped before it.
    expect(switches(replayNative([[-42, 0], "begin", [-44, 16], "end"]))).toEqual([-1]);
  });

  it("keeps a short first wheel's travel through the begin (r1 x1#1)", () => {
    expect(replayNative([[25, 0], "begin", [20, 16]]).at(-1)).toEqual({
      kind: "switch",
      direction: 1,
    });
  });

  it("switches twice for back-to-back gestures split by a quiet or an end and begin", () => {
    const flick = [
      [42, 0],
      [30, 16],
      [20, 16],
    ] as const;
    const quiet = [
      [42, SWIPE_IDLE_RESET_MS + 20],
      [30, 16],
      [20, 16],
    ] as const;
    expect(switches(replayNative([...flick, "begin", "end", ...quiet, "begin", "end"]))).toEqual([
      1, 1,
    ]);
    expect(
      switches(replayNative(["begin", ...flick, "end", "begin", [42, 16], [30, 16], "end"])),
    ).toEqual([1, 1]);
    // The lead-in a quiet separates from the begin's own wheels is another gesture's.
    expect(switches(replayNative([[42, 0], "begin", [42, SWIPE_IDLE_RESET_MS + 20]]))).toEqual([
      1, 1,
    ]);
  });

  it("switches once for a flick whose first wheel follows an unspent bracket's end (r2 #1)", () => {
    // A vertical scroll's bracket ends; the flick's first wheel lands 90 ms or 250 ms after its
    // last wheel, before the flick's own begin.
    for (const gap of [74, 234]) {
      const steps = replayNative([
        "begin",
        [0, 0, 18],
        [0, 16, 9],
        "end",
        [42, gap],
        "begin",
        [34, 16],
        [31, 16],
        "end",
      ]);
      expect(switches(steps)).toEqual([1]);
    }
    // A switched bracket's tail after its end stays its own; the next begin switches again.
    expect(
      switches(
        replayNative(["begin", [42, 0], "end", [42, 74], "begin", [34, 16], [31, 16], "end"]),
      ),
    ).toEqual([1, 1]);
  });
});

describe("Space shortcuts", () => {
  const press = (
    key: string,
    modifiers: Partial<Record<"ctrl" | "meta" | "alt" | "shift", boolean>>,
  ) => ({
    key,
    ctrlKey: modifiers.ctrl ?? false,
    metaKey: modifiers.meta ?? false,
    altKey: modifiers.alt ?? false,
    shiftKey: modifiers.shift ?? false,
  });

  it("reads Ctrl+1 to Ctrl+9 and nothing else", () => {
    expect(spaceShortcutIndex(press("1", { ctrl: true }))).toBe(0);
    expect(spaceShortcutIndex(press("9", { ctrl: true }))).toBe(8);
    expect(spaceShortcutIndex(press("0", { ctrl: true }))).toBeNull();
    expect(spaceShortcutIndex(press("1", {}))).toBeNull();
    expect(spaceShortcutIndex(press("1", { ctrl: true, meta: true }))).toBeNull();
    expect(spaceShortcutIndex(press("1", { ctrl: true, shift: true }))).toBeNull();
  });
});
