import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import {
  HOLD_MS,
  holdAnswer,
  leftAnswerDelay,
  releaseHeldAnswer,
  undoHeldAnswer,
  useFocusHold,
} from "./focusHold";
import { useFocusStore } from "./focusView";

const queue = () => useFocusStore.getState().queues.shop;

beforeEach(() => {
  vi.useFakeTimers();
  useFocusStore.setState({ queues: { shop: { order: ["a", "b", "c"], done: ["a", "b"] } } });
});
afterEach(() => {
  undoHeldAnswer();
  vi.useRealTimers();
});

it("sends an answer once its moment is over, and offers it nowhere while it goes", async () => {
  const send = vi.fn(() => Promise.resolve(true));
  holdAnswer("a", "Yes", send);
  await vi.advanceTimersByTimeAsync(HOLD_MS - 1);
  expect(send).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(send).toHaveBeenCalledOnce();
  expect(useFocusHold.getState()).toEqual({ held: null, going: ["a"] });
  expect(undoHeldAnswer()).toBeNull();
  await vi.advanceTimersByTimeAsync(HOLD_MS);
  expect(send).toHaveBeenCalledOnce();
  expect(useFocusHold.getState().going).toEqual([]);
  expect(queue()?.done).toEqual(["a", "b"]);
});

it("takes an answer back in its place, unsent", async () => {
  const send = vi.fn(() => Promise.resolve(true));
  holdAnswer("a", "Yes", send);
  expect(undoHeldAnswer()).toBe("a");
  await vi.advanceTimersByTimeAsync(HOLD_MS);
  expect(send).not.toHaveBeenCalled();
  expect(queue()).toEqual({ order: ["a", "b", "c"], done: ["b"] });
  expect(leftAnswerDelay()).toBeNull();
});

it("holds one at a time: the next one sends the one before", () => {
  const first = vi.fn(() => Promise.resolve(true));
  const second = vi.fn(() => Promise.resolve(true));
  holdAnswer("a", "Yes", first);
  holdAnswer("b", "No", second);
  expect(first).toHaveBeenCalledOnce();
  expect(second).not.toHaveBeenCalled();
  expect(undoHeldAnswer()).toBe("b");
});

it("puts an ask back when its answer doesn't go out", async () => {
  holdAnswer("a", "Yes", () => Promise.resolve(false));
  releaseHeldAnswer();
  await vi.advanceTimersByTimeAsync(0);
  expect(queue()?.done).toEqual(["b"]);
  expect(useFocusHold.getState().going).toEqual([]);
});
