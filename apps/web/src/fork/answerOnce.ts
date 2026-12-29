import { create } from "zustand";

/** How long a sent answer holds its request, whose thread takes a moment to show it answered. */
const SENT_HOLD_MS = 30_000;

/** The requests answered from here whose threads may still show them: one press, one answer. */
const useHeld = create<{ readonly keys: ReadonlySet<string> }>(() => ({ keys: new Set() }));
const timers = new Map<string, ReturnType<typeof setTimeout>>();

export const answerKey = (environmentId: string, threadId: string, requestId: string): string =>
  JSON.stringify([environmentId, threadId, requestId]);

/** Gives the request its buttons back, wherever they show: its answer never went out. */
export function releaseAnswer(key: string): void {
  clearTimeout(timers.get(key));
  if (!timers.delete(key)) return;
  useHeld.setState(({ keys }) => ({ keys: new Set([...keys].filter((held) => held !== key)) }));
}

/** Takes the request's one answer; false when it has gone out already, from any surface. */
export function takeAnswer(key: string): boolean {
  if (timers.has(key)) return false;
  timers.set(
    key,
    setTimeout(() => releaseAnswer(key), SENT_HOLD_MS),
  );
  useHeld.setState(({ keys }) => ({ keys: new Set(keys).add(key) }));
  return true;
}

export const isAnswerTaken = (key: string): boolean => timers.has(key);

export const useTakenAnswers = (): ReadonlySet<string> => useHeld((state) => state.keys);

/** Test seam: forgets what an earlier test answered. */
export function resetAnswerOnce(): void {
  for (const key of timers.keys()) releaseAnswer(key);
}
