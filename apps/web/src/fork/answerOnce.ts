import { create } from "zustand";

/** How long a sent answer holds its request, whose thread takes a moment to show it answered. */
const SENT_HOLD_MS = 30_000;

/** The requests answered from here whose threads may still show them: one press, one answer. */
const useHeld = create<{ readonly keys: ReadonlySet<string> }>(() => ({ keys: new Set() }));

/** One attempt at a request's one answer, held for as long as it takes to go out. */
export interface AnswerHold {
  /** It went out: holds the request until its thread has had time to show it. */
  readonly sent: () => void;
  /** It never went out: gives the request its buttons back, unless a later attempt holds it. */
  readonly release: () => void;
}
const holds = new Map<string, AnswerHold>();

export const answerKey = (environmentId: string, threadId: string, requestId: string): string =>
  JSON.stringify([environmentId, threadId, requestId]);

/** Takes the request's one answer; null when it has gone out already, from any surface. */
export function takeAnswer(key: string): AnswerHold | null {
  if (holds.has(key)) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hold: AnswerHold = {
    sent: () => {
      if (holds.get(key) === hold) timer ??= setTimeout(hold.release, SENT_HOLD_MS);
    },
    release: () => {
      clearTimeout(timer);
      if (holds.get(key) !== hold) return;
      holds.delete(key);
      useHeld.setState({ keys: new Set(holds.keys()) });
    },
  };
  holds.set(key, hold);
  useHeld.setState({ keys: new Set(holds.keys()) });
  return hold;
}

export const isAnswerTaken = (key: string): boolean => holds.has(key);

export const useTakenAnswers = (): ReadonlySet<string> => useHeld((state) => state.keys);

/** Test seam: forgets what an earlier test answered. */
export function resetAnswerOnce(): void {
  for (const hold of holds.values()) hold.release();
}
