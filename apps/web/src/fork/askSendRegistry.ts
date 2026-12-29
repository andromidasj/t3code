import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { askPanelKey } from "./askPanelStore";

const panels = new Map<string, () => boolean>();

/** `send` does what the panel's send-and-next key does, or returns false with nothing to send. */
export function registerAskPanel(key: string, send: () => boolean): () => void {
  panels.set(key, send);
  return () => {
    if (panels.get(key) === send) panels.delete(key);
  };
}

/** The send-and-next key pressed in an empty message box; false when the panel has no use for it. */
export const sendFromAskPanel = (ref: ScopedThreadRef | null): boolean =>
  ref !== null && panels.get(askPanelKey(ref))?.() === true;
