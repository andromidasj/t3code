import { composerRequiresModifier } from "@t3tools/client-runtime/composer-shortcut-context";
import type { ClientSettings } from "@t3tools/contracts/settings";

import { resolveShortcutCommand } from "~/keybindings";
import { isHTMLElementOfAnyWindow } from "~/lib/ownerWindow";
import { isMacPlatform } from "~/lib/utils";

type KeyEvent = Parameters<typeof resolveShortcutCommand>[0] & {
  readonly target?: EventTarget | null;
};

/**
 * What the key means to Send while that says what it takes, whatever it means while a turn runs:
 * "send", "next" for the key that also goes on to the next thread, or null. A setting can ask for
 * the modifier, for some texts only: a field's own, or the message box's `prompt` elsewhere.
 */
export function askSendKey(
  event: KeyEvent,
  keybindings: Parameters<typeof resolveShortcutCommand>[1],
  sendShortcut: ClientSettings["sendShortcut"],
  prompt: string,
): "send" | "next" | null {
  const target = event.target ?? null;
  const field = isHTMLElementOfAnyWindow(target) && target.localName === "textarea" ? target : null;
  const text = field === null ? prompt : (field as HTMLTextAreaElement).value;
  const needsModifier = composerRequiresModifier(sendShortcut, text);
  const command = resolveShortcutCommand(event, keybindings, {
    context: { composerFocus: true, composerRequiresModifier: needsModifier },
  });
  if (command === "composer.sendAndNextThread") return "next";
  // Set to another command, as to send into a new thread.
  if (command?.startsWith("composer.") === true) return null;
  if (event.key !== "Enter" || event.shiftKey || event.altKey) return null;
  const mac = isMacPlatform(navigator.platform);
  const [mod, other] = mac ? [event.metaKey, event.ctrlKey] : [event.ctrlKey, event.metaKey];
  return !other && mod === needsModifier ? "send" : null;
}
