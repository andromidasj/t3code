import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { answerKey, isAnswerTaken, resetAnswerOnce, takeAnswer } from "./answerOnce";

const key = answerKey("env", "thread", "request");

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  resetAnswerOnce();
  vi.useRealTimers();
});

it("holds a request for as long as its answer takes to go out, then until its thread shows it", () => {
  const hold = takeAnswer(key)!;
  vi.advanceTimersByTime(120_000);
  expect(takeAnswer(key)).toBeNull();
  hold.sent();
  vi.advanceTimersByTime(29_000);
  expect(isAnswerTaken(key)).toBe(true);
  vi.advanceTimersByTime(2_000);
  expect(isAnswerTaken(key)).toBe(false);
});

it("lets a late failure release only its own attempt", () => {
  const first = takeAnswer(key)!;
  first.release();
  const second = takeAnswer(key)!;
  first.release();
  first.sent();
  vi.advanceTimersByTime(60_000);
  expect(isAnswerTaken(key)).toBe(true);
  second.release();
  expect(isAnswerTaken(key)).toBe(false);
});
