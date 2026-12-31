import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { isContextMenuOpen } from "~/contextMenuFallback";
import { isModelPickerOpen } from "~/modelPickerVisibility";
import { blockConfirmationShortcut, isInsideKeybindingCapture } from "~/shortcuts/dispatcher";

// Base UI keeps some closed popups mounted (the mobile sidebar, the PR composer); match only open
// or closing ones, as upstream's TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR does.
const OPEN = ":is([data-open],[data-ending-style])";
const OPEN_LAYERS = ["dialog", "alertdialog", "menu", "listbox"]
  .map((role) => `[role="${role}"]${OPEN}`)
  .join(", ");

export const MENUS = '[role="menu"], [role="listbox"]';
// Dialogs outside Base UI (the preview's Browser dialog) carry no open marker to look for.
const DIALOGS = '[role="dialog"], [role="alertdialog"]';

/**
 * Whether something over the app has the keyboard as `event` goes down: a dialog,
 * the command palette, model picker, context menu, stash drawer, a keybinding recorder
 * or a confirmation (which then claims the key).
 */
export function overlayHasKeyboard(event: KeyboardEvent): boolean {
  // The stash drawer keeps focus in the editor, so its being open is what counts.
  // blockConfirmationShortcut runs last: inside a confirmation it also claims the key.
  return (
    document.querySelector(OPEN_LAYERS) !== null ||
    isCommandPaletteOpen() ||
    isModelPickerOpen() ||
    isContextMenuOpen() ||
    (event.target instanceof Element && event.target.closest(DIALOGS) !== null) ||
    document.querySelector("[data-composer-stash-drawer]") !== null ||
    isInsideKeybindingCapture(event.target) ||
    blockConfirmationShortcut(event)
  );
}

/** overlayHasKeyboard, or focus in an open menu or list box. */
export const overlayOwnsKey = (event: KeyboardEvent): boolean =>
  overlayHasKeyboard(event) ||
  (event.target instanceof Element && event.target.closest(MENUS) !== null);
