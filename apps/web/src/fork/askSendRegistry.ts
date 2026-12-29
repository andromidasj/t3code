import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { resolveShortcutCommand } from "~/keybindings";

import { askPanelKey } from "./askPanelStore";

const panels = new Map<string, () => void>();

/** `send` does what the panel's send-and-next key does. */
export function registerAskPanel(key: string, send: () => void): () => void {
  panels.set(key, send);
  return () => {
    if (panels.get(key) === send) panels.delete(key);
  };
}

/** Whether the key is the one the panel names, whatever it means while a turn runs. */
export const isAskSendKey = (
  event: Parameters<typeof resolveShortcutCommand>[0],
  keybindings: Parameters<typeof resolveShortcutCommand>[1],
): boolean =>
  resolveShortcutCommand(event, keybindings, { context: { composerFocus: true } }) ===
  "composer.sendAndNextThread";

/** Whether a thread's panel asks something, which makes the key it names its own. */
export const askPanelListens = (ref: ScopedThreadRef | null): boolean =>
  ref !== null && panels.has(askPanelKey(ref));

/** The panel's send key pressed in an empty message box; false without a panel to take it. */
export function sendFromAskPanel(ref: ScopedThreadRef | null): boolean {
  if (ref === null || !askPanelListens(ref)) return false;
  panels.get(askPanelKey(ref))?.();
  return true;
}
