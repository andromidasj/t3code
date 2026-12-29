import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import {
  enterOutbox,
  HOLD_MS,
  inFocusOutbox,
  recoverUnsentAnswers,
  releaseHeldAnswer,
  undoHeldAnswer,
  useFocusOutbox,
  type OutboxTurn,
  type UnsentAnswer,
} from "./focusOutbox";
import { useFocusStore } from "./focusView";

const UNSENT = "t3code:fork:r1:unsent:";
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
/** Every window's lock manager: a lock goes to the next in line once its holder is done. */
const lockManager = () => {
  const lines = new Map<string, Promise<unknown>>();
  return {
    request: (name: string, ...rest: ReadonlyArray<unknown>) => {
      const run = rest.at(-1) as () => unknown;
      const turn = (lines.get(name) ?? Promise.resolve()).then(run);
      lines.set(name, turn);
      return turn;
    },
  };
};
/** The answers kept in case their window closes. */
const kept = () =>
  Object.keys(localStorage)
    .filter((key) => key.startsWith(UNSENT))
    .map((key) => JSON.parse(localStorage.getItem(key)!).answers);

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
  vi.stubGlobal("navigator", {});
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
  expect(kept()).toEqual([]);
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
  expect(kept()).toEqual([{ a: "Harbor photo" }]);
  turns.get("c")!.end(true);
  await settle();
  expect(out).toEqual(["c", "a"]);
  expect(kept()).toEqual([]);
});

it.each([
  ["with locks", () => ({ locks: lockManager() })],
  ["without them, as over plain http", () => ({})],
])("leaves another window's answer to it while it can still send it, %s", async (_, navigator) => {
  vi.stubGlobal("navigator", navigator());
  // Behind one that takes all its time.
  enter("c");
  enter("a", { hold: true, answer: "Harbor photo" });
  await settle();
  vi.resetModules();
  const other = await import("./focusOutbox");
  const back: UnsentAnswer[] = [];
  other.recoverUnsentAnswers((unsent) => back.push(unsent), new AbortController().signal);
  await vi.advanceTimersByTimeAsync(29_999);
  expect(kept()).toEqual([{ a: "Harbor photo" }]);
  await vi.advanceTimersByTimeAsync(1);
  expect(out).toEqual(["c", "a"]);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(back).toEqual([]);
});

it("without locks, sends nothing after its window slept past the time another one takes it back", async () => {
  vi.resetModules();
  const own = await import("./focusOutbox");
  const turn = own.enterOutbox({
    key: "a",
    answer: "Yes",
    hold: true,
    onLate: (started) => late.push(["a", started]),
  })!;
  vi.setSystemTime(Date.now() + 120_000);
  // One given since doesn't bring it back.
  own.enterOutbox({ key: "b", answer: "No", hold: true, onLate: () => {} });
  expect(kept()).toEqual([{ b: "No" }]);
  await vi.advanceTimersByTimeAsync(HOLD_MS);
  expect(await turn.ready).toBe(true);
  expect(turn.start()).toBe(false);
  expect(late).toEqual([["a", false]]);
  own.__resetFocusOutboxForTests();
  expect(kept()).toEqual([]);
});

it("without locks, brings an answer back once its window could no longer send it", async () => {
  vi.setSystemTime(1_000_000);
  localStorage.setItem(
    `${UNSENT}gone`,
    JSON.stringify({ locked: false, until: 1_010_000, answers: { z: "Plain blue" } }),
  );
  const back: UnsentAnswer[] = [];
  recoverUnsentAnswers((unsent) => back.push(unsent), new AbortController().signal);
  await vi.advanceTimersByTimeAsync(9_999);
  expect(back).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(back).toEqual([{ key: "z", answer: "Plain blue" }]);
  expect(kept()).toEqual([]);
});
