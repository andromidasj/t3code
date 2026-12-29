import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { askPanelKey } from "./askPanelStore";
import { hasAskPicks } from "./askPicks";

const sends = new Map<string, () => void>();

export function registerAskSend(key: string, send: () => void): () => void {
  sends.set(key, send);
  return () => {
    if (sends.get(key) === send) sends.delete(key);
  };
}

/** Sends the thread's picks on their own; false when it has none. */
export function sendAskPicksAlone(ref: ScopedThreadRef | null): boolean {
  if (ref === null || !hasAskPicks(ref)) return false;
  const send = sends.get(askPanelKey(ref));
  send?.();
  return send !== undefined;
}
