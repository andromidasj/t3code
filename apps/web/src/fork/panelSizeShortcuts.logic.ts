import {
  matchesKeybindingShortcut,
  type ShortcutEventLike,
} from "@t3tools/shared/keybindingMatching";
import { parseKeybindingShortcut } from "@t3tools/shared/keybindings";

/** The right panel widths with their own shortcut, as a share of the row the panel sits in. */
export const PANEL_SIZES = [
  { id: "twoThirds", fraction: 2 / 3 },
  { id: "half", fraction: 1 / 2 },
  { id: "third", fraction: 1 / 3 },
] as const;

export type PanelSizeId = (typeof PANEL_SIZES)[number]["id"];

/** T3 shortcut strings by size; an empty string leaves that size unbound. */
export type PanelSizeShortcuts = Readonly<Record<PanelSizeId, string>>;

// Hyper (⌘⌃⌥⇧) with 4, 5 and 6.
export const DEFAULT_PANEL_SIZE_SHORTCUTS: PanelSizeShortcuts = {
  twoThirds: "mod+ctrl+alt+shift+4",
  half: "mod+ctrl+alt+shift+5",
  third: "mod+ctrl+alt+shift+6",
};

/** Stored shortcuts that parse, else the default for that size; an empty string stays unbound. */
export function normalizePanelSizeShortcuts(raw: unknown): PanelSizeShortcuts {
  const record =
    typeof raw === "object" && raw !== null ? (raw as Readonly<Record<string, unknown>>) : {};
  const pick = (id: PanelSizeId) => {
    const value = record[id];
    if (value === "") return "";
    return typeof value === "string" && parseKeybindingShortcut(value) !== null
      ? value
      : DEFAULT_PANEL_SIZE_SHORTCUTS[id];
  };
  return { twoThirds: pick("twoThirds"), half: pick("half"), third: pick("third") };
}

/** The share of the row a key press asks for, or null. Numpad digits count as the digit. */
export function panelSizeFromEvent(
  event: ShortcutEventLike,
  shortcuts: PanelSizeShortcuts,
  platform: string,
): number | null {
  const code = event.code ?? "";
  const numpadDigit = /^Numpad(\d)$/.exec(code)?.[1];
  // Copied field by field: a DOM KeyboardEvent keeps these on its prototype, which a spread drops.
  const keyEvent: ShortcutEventLike =
    numpadDigit === undefined
      ? event
      : {
          key: numpadDigit,
          code,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
        };
  for (const size of PANEL_SIZES) {
    const shortcut = parseKeybindingShortcut(shortcuts[size.id]);
    if (shortcut !== null && matchesKeybindingShortcut(keyEvent, shortcut, platform)) {
      return size.fraction;
    }
  }
  return null;
}
