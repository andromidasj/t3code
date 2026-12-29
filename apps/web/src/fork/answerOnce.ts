import { useEffect, useState } from "react";

/** How long a sent answer holds its request, whose thread takes a moment to show it answered. */
const SENT_HOLD_MS = 30_000;
/** When each request was answered here, over remounts: one press, one answer. */
const sentAt = new Map<string, number>();
const holdsSent = (id: string) => performance.now() - (sentAt.get(id) ?? -Infinity) < SENT_HOLD_MS;

/** The one answer a request takes from here, whichever card shows it. */
export function useAnswerOnce(id: string) {
  const [sent, setSent] = useState(() => holdsSent(id));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: an answer that never landed gives its buttons back
  useEffect(() => {
    if (!sent) return;
    const timer = setTimeout(() => setSent(false), SENT_HOLD_MS);
    return () => clearTimeout(timer);
  }, [sent]);
  return {
    sent,
    /** Takes the request's one answer; false when it has gone out already. */
    take: () => {
      if (holdsSent(id)) return false;
      sentAt.set(id, performance.now());
      setSent(true);
      return true;
    },
    release: () => {
      sentAt.delete(id);
      setSent(false);
    },
  };
}

/** What an earlier test answered. */
export const resetAnswerOnce = () => sentAt.clear();
