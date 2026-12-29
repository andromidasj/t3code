import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { planAdvanceToNextThread } from "~/advanceToNextThread";

import { askPanelKey } from "./askPanelStore";
import { hasAskPicks, skippedAllAsks } from "./askPicks";

const sends = new Map<string, () => void>();

export function registerAskSend(key: string, send: () => void): () => void {
  sends.set(key, send);
  return () => {
    if (sends.get(key) === send) sends.delete(key);
  };
}

/**
 * What send-and-next does with nothing typed: sends the thread's picks on their own, or goes on
 * when its asks were all left for later. False when neither applies.
 */
export function sendAskPicksAlone(ref: ScopedThreadRef | null): boolean {
  if (ref === null) return false;
  if (skippedAllAsks(ref)) {
    const advance = planAdvanceToNextThread(ref);
    advance?.();
    return advance !== null;
  }
  if (!hasAskPicks(ref)) return false;
  const send = sends.get(askPanelKey(ref));
  send?.();
  return send !== undefined;
}
