import type { AnyRouter } from "@tanstack/react-router";
import type { KeybindingShortcut } from "@t3tools/contracts/keybindings";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

import { isCommandPaletteOpen } from "~/commandPaletteBus";
import {
  isComposerEditorElement,
  pendingQuestionShortcutDigit,
} from "~/components/chat/ComposerPendingUserInputPanel";
import { isContextMenuOpen } from "~/contextMenuFallback";
import { isAppModalPage } from "~/components/sidebar/mainAppLocation";
import { shortcutKeyFromEvent } from "~/keybindings";
import { isEditableFocused } from "~/lib/editableFocus";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { isWorkspaceElementVisible } from "~/lib/workspaceFocus";
import { isModelPickerOpen } from "~/modelPickerVisibility";
import { blockConfirmationShortcut, isInsideKeybindingCapture } from "~/shortcuts/dispatcher";

import { boardOverlayOpen } from "./boardPanel.logic";
import {
  inboxKeyAllowed,
  inboxShortcut,
  matchesInboxShortcut,
  type InboxShortcutId,
  type InboxShortcuts,
} from "./inboxShortcuts.logic";
import { inAnotherInboxRow } from "./inboxRow";
import { focusInboxEdge, INBOX_SEARCH_INPUT, INBOX_SPLIT_PANE, moveInboxFocus } from "./inboxView";

/** Where an Inbox key handler lives, for the gate (see inboxKeyAllowed). */
export interface InboxKeyScope {
  readonly router: Pick<AnyRouter, "state">;
  /** An element of the handler's surface: its keys act only while it shows. */
  readonly surface?: HTMLElement | null;
}

/**
 * Whether the open ask's thread shows a provider question (see InboxItemComposerBar), or a thread
 * request's does: its chat's own question panel.
 */
const inboxPendingQuestionShown = () =>
  document.querySelector("[data-fork-inbox-composer-bar][data-pending-question]") !== null ||
  (document.querySelector("[data-inbox-request-bar]") !== null &&
    document.querySelector("[data-pending-user-input-toggle]") !== null);

const MENUS = '[role="menu"], [role="listbox"]';
// Dialogs outside Base UI (the preview's Browser dialog) carry no open marker to look for.
const DIALOGS = '[role="dialog"], [role="alertdialog"]';

/** The chord `event` presses, to gate a key the app's bindings resolved rather than the Inbox's. */
export const pressedShortcut = (event: KeyboardEvent): KeybindingShortcut => ({
  key: shortcutKeyFromEvent(event, navigator.platform),
  metaKey: event.metaKey,
  ctrlKey: event.ctrlKey,
  shiftKey: event.shiftKey,
  altKey: event.altKey,
  modKey: false,
});

/**
 * Whether something over the app has the keyboard as `event` goes down: a dialog, the Board's
 * overlay, the command palette, model picker, context menu, stash drawer, a keybinding recorder
 * or a confirmation (which then claims the key).
 */
function inboxInputOwned(event: KeyboardEvent): boolean {
  // On a narrow window the Split layout's panel is a dialog over its list, whose keys are its ask's.
  const splitSheet = document.querySelector(INBOX_SPLIT_PANE)?.closest(DIALOGS) ?? null;
  const dialog = event.target instanceof Element ? event.target.closest(DIALOGS) : null;
  // The stash drawer keeps focus in the editor, so its being open is what counts.
  // blockConfirmationShortcut runs last: inside a confirmation it also claims the key.
  return (
    boardOverlayOpen(document, splitSheet) ||
    isCommandPaletteOpen() ||
    isModelPickerOpen() ||
    isContextMenuOpen() ||
    (dialog !== null && dialog !== splitSheet) ||
    document.querySelector("[data-composer-stash-drawer]") !== null ||
    isInsideKeybindingCapture(event.target) ||
    blockConfirmationShortcut(event)
  );
}

/** inboxInputOwned, or focus in an open menu or list box. */
export const overlayOwnsKey = (event: KeyboardEvent): boolean =>
  inboxInputOwned(event) ||
  (event.target instanceof Element && event.target.closest(MENUS) !== null);

/**
 * inboxKeyAllowed, read from the document at the moment `event` goes down, for `shortcut`: the
 * action's Inbox key unless the caller passes the chord actually pressed.
 */
export function inboxKeyActs(
  event: KeyboardEvent,
  id: InboxShortcutId,
  shortcuts: InboxShortcuts,
  scope: InboxKeyScope,
  shortcut = inboxShortcut(shortcuts, id),
): boolean {
  if (shortcut === null) return false;
  if (id === "answer" && inAnotherInboxRow(event.target)) return false;
  // Thread Find closes on Escape from wherever focus is, after this capture handler.
  if (shortcut.key === "escape" && document.querySelector("[data-thread-find-bar]") !== null) {
    return false;
  }
  // The Cite toolbar over a selection closes on Escape first.
  if (shortcut.key === "escape" && document.querySelector("[data-assistant-cite-action]")) {
    return false;
  }
  const { surface } = scope;
  const surfaceActive =
    !scope.router.state.matches.some((match) => isAppModalPage(match.pathname)) &&
    (surface === undefined || (surface !== null && isWorkspaceElementVisible(surface)));
  return inboxKeyAllowed(id, shortcut, {
    surfaceActive,
    inputOwned: inboxInputOwned(event),
    terminalFocused: isTerminalFocused(),
    focus: isComposerEditorElement(event.target)
      ? "composer"
      : isEditableFocused(event.target) ||
          (event.target instanceof Element && event.target.closest(MENUS) !== null)
        ? "field"
        : null,
    // Every Inbox key yields a question's digits, whichever action a custom binding gave them.
    questionKey: inboxPendingQuestionShown() && pendingQuestionShortcutDigit(event) !== null,
  });
}

const LIST_KEYS = ["listDown", "listUp", "listTop", "listBottom", "listOpen"] as const;

/**
 * The Inbox's list keys on a container of `[data-inbox-row]` rows: move up and down, to the top
 * and bottom (also from the list's search field, over its results; no other field), open.
 */
export function onInboxListKeyDown(
  event: ReactKeyboardEvent<HTMLElement>,
  shortcuts: InboxShortcuts,
  scope: InboxKeyScope,
): void {
  const native = event.nativeEvent;
  const platform = navigator.platform;
  const id = LIST_KEYS.find((candidate) =>
    matchesInboxShortcut(native, shortcuts, candidate, platform),
  );
  if (id === undefined || !inboxKeyActs(native, id, shortcuts, scope)) return;
  if (id === "listTop" || id === "listBottom") {
    const target = event.target instanceof Element ? event.target : null;
    const inField =
      isEditableFocused(target) || (target !== null && target.closest(MENUS) !== null);
    if (inField && !target?.matches(INBOX_SEARCH_INPUT)) return;
    if (focusInboxEdge(event.currentTarget, id === "listTop" ? "top" : "bottom")) {
      event.preventDefault();
    }
    return;
  }
  if (id !== "listOpen") {
    if (moveInboxFocus(event.currentTarget, id === "listDown" ? 1 : -1)) event.preventDefault();
    return;
  }
  const row = event.target instanceof HTMLElement ? event.target.closest("[data-inbox-row]") : null;
  if (!(row instanceof HTMLElement)) return;
  event.preventDefault();
  row.click();
}
