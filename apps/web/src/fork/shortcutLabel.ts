import type { KeybindingShortcut } from "@t3tools/contracts/keybindings";
import { isMacPlatform } from "@t3tools/shared/keybindingMatching";

import { formatShortcutKeyLabel, formatShortcutLabel } from "~/keybindings";

const ARROW_GLYPHS: Readonly<Record<string, string>> = {
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
};

/** T3's shortcut label with arrows as glyphs. */
export function shortcutGlyphLabel(shortcut: KeybindingShortcut, platform: string): string {
  const arrow = ARROW_GLYPHS[shortcut.key];
  return formatShortcutLabel(shortcut, platform).replace(/(Up|Down|Left|Right)$/, (name) =>
    arrow === undefined ? name : arrow,
  );
}

const ARIA_KEY_NAMES: Readonly<Record<string, string>> = {
  escape: "Escape",
  enter: "Enter",
  tab: "Tab",
  space: "Space",
  backspace: "Backspace",
  delete: "Delete",
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
};

/** An `aria-keyshortcuts` value for a shortcut, such as `Meta+Shift+G`. */
export function ariaKeyShortcut(shortcut: KeybindingShortcut, platform: string): string {
  const mac = isMacPlatform(platform);
  const parts: string[] = [];
  if (shortcut.ctrlKey || (shortcut.modKey && !mac)) parts.push("Control");
  if (shortcut.altKey) parts.push("Alt");
  if (shortcut.shiftKey) parts.push("Shift");
  if (shortcut.metaKey || (shortcut.modKey && mac)) parts.push("Meta");
  parts.push(ARIA_KEY_NAMES[shortcut.key] ?? formatShortcutKeyLabel(shortcut.key));
  return parts.join("+");
}
