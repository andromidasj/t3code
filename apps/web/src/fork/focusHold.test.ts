import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  heldAnswerOut,
  HOLD_MS,
  holdAnswer,
  leftAnswerDelay,
  releaseHeldAnswer,
  releaseHeldBefore,
  takeLeftAnswers,
  undoHeldAnswer,
  useFocusHold,
} from "./focusHold";
import { useFocusStore } from "./focusView";

/** The browser's storage, whose stored keys are its own properties. */
const storage = (): Storage =>
  Object.create({
    getItem(this: Record<string, string>, key: string) {
      return this[key] ?? null;
    },
    setItem(this: Record<string, string>, key: string, value: string) {
      this[key] = value;
    },
    removeItem(this: Record<string, string>, key: string) {
      delete this[key];
    },
  });

const queue = () => useFocusStore.getState().queues.shop;

beforeEach(() => {
  vi.useFakeTimers();
  // As over plain http: without locks a send starts in the same turn.
  vi.stubGlobal("navigator", {});
  const localStorage = storage();
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage }));
  useFocusStore.setState({ queues: { shop: { order: ["a", "b", "c"], done: ["a", "b"] } } });
});
afterEach(() => {
  undoHeldAnswer();
  vi.unstubAllGlobals();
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

it("keeps holding the next answer while the one before goes out, and lets it go before any other", async () => {
  const next = vi.fn(() => Promise.resolve(true));
  holdAnswer("a", "Yes", () => {
    releaseHeldBefore("a");
    return new Promise(() => {});
  });
  holdAnswer("b", "No", next);
  releaseHeldBefore("a");
  expect(next).not.toHaveBeenCalled();
  releaseHeldBefore("c");
  expect(next).toHaveBeenCalledOnce();
  useFocusHold.setState({ going: [] });
  await vi.advanceTimersByTimeAsync(HOLD_MS);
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

it("holds back what is decided next until the held answer went out, but not for long", async () => {
  const order: string[] = [];
  let arrive = () => {};
  holdAnswer(
    "a",
    "Yes",
    () =>
      new Promise((resolve) => {
        arrive = () => resolve(true);
      }),
  );
  void heldAnswerOut().then(() => order.push("next"));
  await vi.advanceTimersByTimeAsync(100);
  expect(order).toEqual([]);
  // The one after waits for it too, though it was let go before.
  void heldAnswerOut().then(() => order.push("after"));
  arrive();
  await vi.advanceTimersByTimeAsync(0);
  expect(order).toEqual(["next", "after"]);
  holdAnswer("b", "No", () => new Promise(() => {}));
  void heldAnswerOut().then(() => order.push("slow"));
  await vi.advanceTimersByTimeAsync(5_000);
  expect(order).toEqual(["next", "after", "slow"]);
  useFocusHold.setState({ going: [] });
});

it("puts an ask back when its answer doesn't go out", async () => {
  holdAnswer("a", "Yes", () => Promise.resolve(false));
  releaseHeldAnswer();
  await vi.advanceTimersByTimeAsync(0);
  expect(queue()?.done).toEqual(["b"]);
  expect(useFocusHold.getState().going).toEqual([]);
});

describe("answers of other windows", () => {
  const PREFIX = "t3code:fork:r1:held-answer:";
  const other = (until: number) =>
    localStorage.setItem(`${PREFIX}other`, JSON.stringify({ key: "z", answer: "Later", until }));

  it("leaves another window's answer alone, and takes one only once its window can't send it", () => {
    vi.setSystemTime(0);
    other(HOLD_MS);
    holdAnswer("a", "Yes", () => Promise.resolve(true));
    undoHeldAnswer();
    expect(localStorage.getItem(`${PREFIX}other`)).not.toBeNull();
    expect(takeLeftAnswers()).toEqual([]);
    vi.advanceTimersByTime(leftAnswerDelay()!);
    expect(takeLeftAnswers()).toEqual([{ key: "z", answer: "Later" }]);
    expect(leftAnswerDelay()).toBeNull();
  });

  it("sends nothing another window already took back", () => {
    const send = vi.fn(() => Promise.resolve(true));
    holdAnswer("a", "Yes", send);
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(PREFIX)) localStorage.removeItem(key);
    }
    releaseHeldAnswer();
    expect(send).not.toHaveBeenCalled();
    expect(queue()?.done).toEqual(["b"]);
  });
});
