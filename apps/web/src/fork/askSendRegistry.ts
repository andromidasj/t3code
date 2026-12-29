import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { resolveShortcutCommand } from "~/keybindings";

import { askPanelKey } from "./askPanelStore";

const panels = new Map<string, () => boolean>();

/** `send` does what the panel's send-and-next key does; false leaves the key to the message box. */
export function registerAskPanel(key: string, send: () => boolean): () => void {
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

/** The panel's send key pressed in the message box; false when the box or no panel takes it. */
export const sendFromAskPanel = (ref: ScopedThreadRef | null): boolean =>
  ref !== null && panels.get(askPanelKey(ref))?.() === true;
