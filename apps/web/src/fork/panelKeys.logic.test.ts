import { describe, expect, it } from "vite-plus/test";

import { adjacentPanelTab, panelShortcutAction, panelTabAt } from "./panelKeys.logic";

const DETAILS = "details";
const CHAT = "chat";
const FILE = "file:a.md";
const OTHER_FILE = "file:b.md";

describe("panel tab navigation", () => {
  const tabIds = [DETAILS, CHAT, FILE, OTHER_FILE];

  it("cycles to the next and previous tab, wrapping", () => {
    expect(adjacentPanelTab(tabIds, DETAILS, 1)).toBe(CHAT);
    expect(adjacentPanelTab(tabIds, OTHER_FILE, 1)).toBe(DETAILS);
    expect(adjacentPanelTab(tabIds, DETAILS, -1)).toBe(OTHER_FILE);
    expect(adjacentPanelTab([DETAILS], DETAILS, 1)).toBeNull();
    expect(adjacentPanelTab(tabIds, null, 1)).toBeNull();
  });

  it("jumps by position, with 9 meaning the last tab", () => {
    expect(panelTabAt(tabIds, 1)).toBe(DETAILS);
    expect(panelTabAt(tabIds, 3)).toBe(FILE);
    expect(panelTabAt(tabIds, 9)).toBe(OTHER_FILE);
    expect(panelTabAt(tabIds, 5)).toBeNull();
  });
});

describe("panelShortcutAction", () => {
  const open = { open: true, canOpen: true, tabIds: [DETAILS, FILE], activeId: FILE };
  const closed = { ...open, open: false };

  it("toggles the panel, but only reopens when there is something to show", () => {
    expect(panelShortcutAction("rightPanel.toggle", open)).toEqual({ type: "toggle" });
    expect(panelShortcutAction("rightPanel.toggle", closed)).toEqual({ type: "toggle" });
    expect(panelShortcutAction("rightPanel.toggle", { ...closed, canOpen: false })).toBeNull();
  });

  it("closes an open panel and lets the shortcut through otherwise", () => {
    expect(panelShortcutAction("rightPanel.close", open)).toEqual({ type: "close" });
    expect(panelShortcutAction("rightPanel.close", closed)).toBeNull();
  });

  it("cycles and jumps between tabs of an open panel", () => {
    expect(panelShortcutAction("rightPanel.nextTab", open)).toEqual({
      type: "activate",
      tabId: DETAILS,
    });
    expect(panelShortcutAction("rightPanel.previousTab", open)).toEqual({
      type: "activate",
      tabId: DETAILS,
    });
    expect(panelShortcutAction("rightPanel.jump.1", open)).toEqual({
      type: "activate",
      tabId: DETAILS,
    });
    expect(panelShortcutAction("rightPanel.jump.9", open)).toEqual({
      type: "activate",
      tabId: FILE,
    });
    expect(panelShortcutAction("rightPanel.jump.3", open)).toBeNull();
    expect(panelShortcutAction("rightPanel.nextTab", closed)).toBeNull();
  });

  it("ignores other commands", () => {
    expect(panelShortcutAction("chat.new", open)).toBeNull();
    expect(panelShortcutAction(null, open)).toBeNull();
  });
});
