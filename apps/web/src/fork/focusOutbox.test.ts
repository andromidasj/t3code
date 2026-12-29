import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import {
  enterOutbox,
  HOLD_MS,
  inFocusOutbox,
  releaseHeldAnswer,
  takeUnsentAnswers,
  undoHeldAnswer,
  useFocusOutbox,
  type OutboxTurn,
} from "./focusOutbox";
import { useFocusStore } from "./focusView";

const UNSENT = "t3code:fork:r1:unsent-answers";
const storage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
};

/** What went out, in order; each stays out until the test ends it. */
let out: string[];
let turns: Map<string, OutboxTurn>;
let late: Array<readonly [key: string, started: boolean]>;
const enter = (
  key: string,
  options: { readonly hold?: boolean; readonly answer?: string } = {},
) => {
  const turn = enterOutbox({
    key,
    answer: options.answer ?? "Yes",
    hold: options.hold ?? false,
    onLate: (started) => late.push([key, started]),
  });
  if (turn === null) return false;
  turns.set(key, turn);
  void turn.ready.then((ready) => {
    if (ready && turn.start()) out.push(key);
  });
  return true;
};
const settle = () => vi.advanceTimersByTimeAsync(0);
const stages = () => useFocusOutbox.getState().entries.map(({ key, stage }) => `${key} ${stage}`);
const done = () => useFocusStore.getState().queues.shop?.done;

beforeEach(() => {
  vi.useFakeTimers();
  out = [];
  turns = new Map();
  late = [];
  const localStorage = storage();
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage }));
  useFocusStore.setState({ queues: { shop: { order: ["a", "b", "c"], done: ["a", "b"] } } });
});
afterEach(() => {
  for (const turn of turns.values()) turn.end(true);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("holds an answer for its moment, then sends it once", async () => {
  enter("a", { hold: true });
  await vi.advanceTimersByTimeAsync(HOLD_MS - 1);
  expect(out).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(out).toEqual(["a"]);
  expect(undoHeldAnswer()).toBeNull();
  turns.get("a")!.end(true);
  await vi.advanceTimersByTimeAsync(HOLD_MS);
  expect(out).toEqual(["a"]);
  expect(stages()).toEqual([]);
  expect(done()).toEqual(["a", "b"]);
});

it("takes the held answer back in its place, unsent", async () => {
  enter("a", { hold: true });
  expect(undoHeldAnswer()).toBe("a");
  await vi.advanceTimersByTimeAsync(HOLD_MS);
  expect(out).toEqual([]);
  expect(done()).toEqual(["b"]);
  expect(takeUnsentAnswers()).toEqual([]);
});

it("ignores a second decision on an ask until the first is over", async () => {
  expect(enter("a", { hold: true })).toBe(true);
  expect(enter("a")).toBe(false);
  // Nor does it let the held one go.
  expect(stages()).toEqual(["a held"]);
  releaseHeldAnswer();
  await settle();
  expect(enter("a")).toBe(false);
  turns.get("a")!.end(true);
  expect(inFocusOutbox("a")).toBe(false);
  expect(enter("a")).toBe(true);
});

it("sends one at a time in the order given, each held one let go by the next", async () => {
  enter("a", { hold: true });
  enter("b", { hold: true });
  enter("c");
  await settle();
  expect(out).toEqual(["a"]);
  expect(stages()).toEqual(["a sending", "b queued", "c queued"]);
  turns.get("a")!.end(true);
  await settle();
  expect(out).toEqual(["a", "b"]);
  turns.get("b")!.end(false);
  await settle();
  expect(out).toEqual(["a", "b", "c"]);
});

it("keeps the held answer held as the ones before it finish", async () => {
  enter("a");
  enter("b", { hold: true });
  await settle();
  turns.get("a")!.end(true);
  await settle();
  expect(stages()).toEqual(["b held"]);
  expect(undoHeldAnswer()).toBe("b");
});

it("goes on past one that takes too long, and never lets that one out later", async () => {
  // Takes its turn, and is still preparing when its time is up.
  const stuck = enterOutbox({
    key: "a",
    answer: "Yes",
    hold: true,
    onLate: (started) => late.push(["a", started]),
  })!;
  turns.set("a", stuck);
  enter("b");
  await vi.advanceTimersByTimeAsync(29_999);
  expect(out).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(late).toEqual([["a", false]]);
  expect(out).toEqual(["b"]);
  expect(done()).toEqual(["b"]);
  expect(stuck.start()).toBe(false);
  // Its own end, late, ends nothing of what came after.
  enter("a");
  stuck.end(true);
  expect(stages()).toEqual(["b sending", "a queued"]);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(late).toEqual([
    ["a", false],
    ["b", true],
  ]);
});

it("keeps an answer to bring back until it really goes out", async () => {
  enter("c");
  enter("a", { hold: true, answer: "Harbor photo" });
  releaseHeldAnswer();
  await settle();
  // Waiting behind another: closed now, it was never sent.
  expect(JSON.parse(localStorage.getItem(UNSENT)!)).toEqual({ a: "Harbor photo" });
  expect(takeUnsentAnswers()).toEqual([]);
  turns.get("c")!.end(true);
  await settle();
  expect(out).toEqual(["c", "a"]);
  expect(JSON.parse(localStorage.getItem(UNSENT)!)).toEqual({});
  localStorage.setItem(UNSENT, JSON.stringify({ z: "Plain blue" }));
  expect(takeUnsentAnswers()).toEqual([{ key: "z", answer: "Plain blue" }]);
  expect(takeUnsentAnswers()).toEqual([]);
});
