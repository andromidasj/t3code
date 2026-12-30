import type { KeybindingCommand } from "@t3tools/contracts/keybindings";

import { OPEN_LAYERS } from "./overlays";

/**
 * What the Board's right panel shows: a Board item, a live thread, or only the pull requests
 * opened from the Today list.
 */
export type BoardPanelSelection =
  | { readonly kind: "item"; readonly key: string }
  | { readonly kind: "thread"; readonly environmentId: string; readonly threadId: string }
  | { readonly kind: "links" };

/**
 * The thread id of the right panel store entry that holds a selection's pull request tabs. Each
 * selection keeps its own tabs, as each thread does beside the chat.
 */
export function boardPanelHostThreadId(selection: BoardPanelSelection): string {
  switch (selection.kind) {
    case "item":
      return `fork-board:item:${selection.key}`;
    case "thread":
      return `fork-board:thread:${selection.threadId}`;
    case "links":
      return "fork-board:links";
  }
}

export function sameBoardPanelSelection(
  a: BoardPanelSelection | null,
  b: BoardPanelSelection | null,
): boolean {
  if (a === null || b === null) return a === b;
  if (a.kind === "item" && b.kind === "item") return a.key === b.key;
  if (a.kind === "thread" && b.kind === "thread") {
    return a.environmentId === b.environmentId && a.threadId === b.threadId;
  }
  return a.kind === b.kind;
}

/** The Board's own tabs; pull request tabs use their right panel surface ids. */
export const BOARD_DETAILS_TAB = "board:details";
export const BOARD_CHAT_TAB = "board:chat";
export const BOARD_THREAD_TAB = "board:thread";

/** The tabs a selection always has, before any pull request tabs. */
export function boardBaseTabs(
  selection: BoardPanelSelection,
  hasDeskThread: boolean,
): ReadonlyArray<string> {
  switch (selection.kind) {
    case "item":
      return hasDeskThread ? [BOARD_DETAILS_TAB, BOARD_CHAT_TAB] : [BOARD_DETAILS_TAB];
    case "thread":
      return [BOARD_THREAD_TAB];
    case "links":
      return [];
  }
}

/**
 * A tab the user picked, valid while the right panel store has seen no other action on this
 * selection since: opening or closing a pull request tab there moves the panel to what the store
 * shows, as it would beside a thread.
 */
export interface BoardTabChoice {
  readonly tabId: string;
  readonly revision: number;
}

export function resolveBoardActiveTab(input: {
  readonly tabIds: ReadonlyArray<string>;
  readonly choice: BoardTabChoice | undefined;
  readonly storeActiveId: string | null;
  readonly storeRevision: number;
}): string | null {
  const { tabIds, choice } = input;
  if (choice !== undefined && choice.revision === input.storeRevision) {
    if (tabIds.includes(choice.tabId)) return choice.tabId;
  }
  if (input.storeActiveId !== null && tabIds.includes(input.storeActiveId)) {
    return input.storeActiveId;
  }
  return tabIds[0] ?? null;
}

const TYPING_TARGETS = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
export type BoardKeyEvent = Pick<
  KeyboardEvent,
  "key" | "defaultPrevented" | "isComposing" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
>;
export type BoardKeyTarget = { closest(selectors: string): unknown } | null;

/** A key nothing handled yet, outside any field, without Shift or Option. */
export function isFreeBoardKey(event: BoardKeyEvent, target: BoardKeyTarget): boolean {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return false;
  return target?.closest(TYPING_TARGETS) == null;
}

/**
 * Whether a key bound to `command` belongs to that command rather than the Board. Upstream's
 * default Escape `thread.stop` runs only when nothing else took Escape, so it claims nothing.
 */
export function boardYieldsKeyTo(
  command: KeybindingCommand | null,
  event: Pick<KeyboardEvent, "key">,
): boolean {
  return command !== null && !(command === "thread.stop" && event.key === "Escape");
}

/**
 * Whether Escape should close the Board's panel: nothing handled it yet, and focus is not in a
 * field, and no dialog, popover or menu is open to take it first.
 */
export function shouldEscapeCloseBoardPanel(
  event: BoardKeyEvent,
  target: BoardKeyTarget,
  layerOpen: boolean,
): boolean {
  if (event.key !== "Escape" || event.metaKey || event.ctrlKey || layerOpen) return false;
  return isFreeBoardKey(event, target) && target?.closest(OPEN_LAYERS) == null;
}
