import { resolveShortcutCommand } from "~/keybindings";

/** Whether the key is the one that sends and goes on, whatever it means while a turn runs. */
export const isAskSendKey = (
  event: Parameters<typeof resolveShortcutCommand>[0],
  keybindings: Parameters<typeof resolveShortcutCommand>[1],
): boolean =>
  resolveShortcutCommand(event, keybindings, { context: { composerFocus: true } }) ===
  "composer.sendAndNextThread";
