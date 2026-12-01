import type { BoardItemGroup, BoardItemLists, BoardItemRow } from "./board.logic";
import { isFreeBoardKey, type BoardKeyEvent, type BoardKeyTarget } from "./boardPanel.logic";

/**
 * The items prev/next steps through: ready items in the order their groups show, then the Not
 * ready and Later folds, as the Needs me list reads top to bottom.
 */
export function boardItemSequence(
  groups: ReadonlyArray<BoardItemGroup>,
  lists: Pick<BoardItemLists, "notReady" | "later">,
): ReadonlyArray<BoardItemRow> {
  return [...groups.flatMap((group) => group.rows), ...lists.notReady, ...lists.later];
}

export interface BoardItemStep {
  /** 1-based. */
  readonly position: number;
  readonly total: number;
  readonly previousKey: string | null;
  readonly nextKey: string | null;
}

/** Where an open item sits in the sequence; null when the view does not list it. No wrapping. */
export function boardItemStep(
  sequence: ReadonlyArray<Pick<BoardItemRow, "key">>,
  key: string | null,
): BoardItemStep | null {
  if (key === null) return null;
  const index = sequence.findIndex((row) => row.key === key);
  if (index < 0) return null;
  return {
    position: index + 1,
    total: sequence.length,
    previousKey: sequence[index - 1]?.key ?? null,
    nextKey: sequence[index + 1]?.key ?? null,
  };
}

export type BoardKey =
  | { readonly type: "move"; readonly step: 1 | -1; readonly arrow: boolean }
  | { readonly type: "close" }
  | { readonly type: "open-full" };

/**
 * The Board's own keys: j/k and the arrows move, Escape closes, ⌘Enter (Ctrl+Enter) opens full
 * screen. Null for anything else, with another modifier, while composing, in a field, or while
 * `layerBlocks`. Plain Enter stays with the focused row's button.
 */
export function boardKeyFromEvent(
  event: BoardKeyEvent,
  target: BoardKeyTarget,
  layerBlocks: boolean,
): BoardKey | null {
  if (layerBlocks || !isFreeBoardKey(event, target)) return null;
  if (event.metaKey || event.ctrlKey) return event.key === "Enter" ? { type: "open-full" } : null;
  switch (event.key) {
    // Caps Lock sends capitals without Shift.
    case "j":
    case "J":
      return { type: "move", step: 1, arrow: false };
    case "k":
    case "K":
      return { type: "move", step: -1, arrow: false };
    case "ArrowDown":
      return { type: "move", step: 1, arrow: true };
    case "ArrowUp":
      return { type: "move", step: -1, arrow: true };
    case "Escape":
      return { type: "close" };
    default:
      return null;
  }
}

/** Where the Board's keys act from: its list, an open item's details, the Board tab. */
const BOARD_KEYS_REGION = "[data-board-keys]";

const OPEN_MENUS = '[role="menu"], [role="listbox"]';
const OPEN_DIALOGS = '[role="dialog"], [role="alertdialog"]';

/**
 * The Board region that owns a key: the one around its target in the DOM (a React portal such as
 * an image preview is outside it), or `bodyRegion` when nothing has focus. Null while a menu is
 * open, or a dialog that does not hold the region: the narrow right panel is a sheet around the tab.
 */
export function boardKeyRegion(
  root: Pick<Document, "body" | "querySelector" | "querySelectorAll">,
  target: Element | null,
  bodyRegion: Element | null,
): Element | null {
  const region =
    target === null || target === root.body ? bodyRegion : target.closest(BOARD_KEYS_REGION);
  if (region === null || root.querySelector(OPEN_MENUS) !== null) return null;
  const dialogs = [...root.querySelectorAll(OPEN_DIALOGS)];
  return dialogs.every((dialog) => dialog.contains(region)) ? region : null;
}
