import {
  RIGHT_PANEL_JUMP_KEYBINDING_COMMANDS,
  type KeybindingCommand,
} from "@t3tools/contracts/keybindings";

/** The tab `step` places from the active one, wrapping; null without another tab. */
export function adjacentPanelTab(
  tabIds: ReadonlyArray<string>,
  activeId: string | null,
  step: 1 | -1,
): string | null {
  if (activeId === null || tabIds.length < 2) return null;
  const index = tabIds.indexOf(activeId);
  if (index < 0) return null;
  return tabIds[(index + step + tabIds.length) % tabIds.length] ?? null;
}

/** The tab at 1-based `position`, with 9 meaning the last tab like browser tabs. */
export function panelTabAt(tabIds: ReadonlyArray<string>, position: number): string | null {
  return (position === 9 ? tabIds.at(-1) : tabIds[position - 1]) ?? null;
}

export type PanelAction =
  | { readonly type: "toggle" }
  | { readonly type: "close" }
  | { readonly type: "activate"; readonly tabId: string };

const JUMP_COMMANDS: ReadonlyArray<KeybindingCommand> = RIGHT_PANEL_JUMP_KEYBINDING_COMMANDS;

/**
 * What a right panel command does on a page's own panel, or null to let it through. Tab commands need
 * the panel open, as they do beside a thread.
 */
export function panelShortcutAction(
  command: KeybindingCommand | null,
  panel: {
    readonly open: boolean;
    readonly canOpen: boolean;
    readonly tabIds: ReadonlyArray<string>;
    readonly activeId: string | null;
  },
): PanelAction | null {
  if (command === "rightPanel.toggle") {
    return panel.open || panel.canOpen ? { type: "toggle" } : null;
  }
  if (!panel.open) return null;
  if (command === "rightPanel.close") return { type: "close" };
  let tabId: string | null = null;
  if (command === "rightPanel.nextTab") tabId = adjacentPanelTab(panel.tabIds, panel.activeId, 1);
  else if (command === "rightPanel.previousTab") {
    tabId = adjacentPanelTab(panel.tabIds, panel.activeId, -1);
  } else if (command !== null && JUMP_COMMANDS.includes(command)) {
    tabId = panelTabAt(panel.tabIds, JUMP_COMMANDS.indexOf(command) + 1);
  }
  return tabId === null ? null : { type: "activate", tabId };
}
