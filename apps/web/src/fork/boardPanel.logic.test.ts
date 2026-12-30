import { describe, expect, it } from "vite-plus/test";

import {
  BOARD_CHAT_TAB,
  BOARD_DETAILS_TAB,
  BOARD_THREAD_TAB,
  boardBaseTabs,
  boardPanelHostThreadId,
  resolveBoardActiveTab,
  boardYieldsKeyTo,
  sameBoardPanelSelection,
  shouldEscapeCloseBoardPanel,
} from "./boardPanel.logic";
import { adjacentPanelTab, panelShortcutAction, panelTabAt } from "./panelKeys.logic";

const item = { kind: "item", key: "eagle-eye/EER-12" } as const;
const thread = { kind: "thread", environmentId: "env-1", threadId: "t-1" } as const;
const PR = "pull-request:project:acme/app#42";
const PR2 = "pull-request:project:acme/app#43";

describe("board panel selections", () => {
  it("gives each selection its own right panel entry", () => {
    expect(boardPanelHostThreadId(item)).toBe("fork-board:item:eagle-eye/EER-12");
    expect(boardPanelHostThreadId(thread)).toBe("fork-board:thread:t-1");
    expect(boardPanelHostThreadId({ kind: "links" })).toBe("fork-board:links");
  });

  it("compares selections by what they point at", () => {
    expect(sameBoardPanelSelection(item, { kind: "item", key: item.key })).toBe(true);
    expect(sameBoardPanelSelection(item, thread)).toBe(false);
    expect(sameBoardPanelSelection(thread, { ...thread, environmentId: "env-2" })).toBe(false);
    expect(sameBoardPanelSelection(null, null)).toBe(true);
    expect(sameBoardPanelSelection(null, item)).toBe(false);
  });

  it("shows Details, plus Bot chat when the desk has a thread, for an item", () => {
    expect(boardBaseTabs(item, false)).toEqual([BOARD_DETAILS_TAB]);
    expect(boardBaseTabs(item, true)).toEqual([BOARD_DETAILS_TAB, BOARD_CHAT_TAB]);
    expect(boardBaseTabs(thread, true)).toEqual([BOARD_THREAD_TAB]);
    expect(boardBaseTabs({ kind: "links" }, true)).toEqual([]);
  });
});

describe("resolveBoardActiveTab", () => {
  const tabIds = [BOARD_DETAILS_TAB, BOARD_CHAT_TAB, PR];

  it("starts on the first tab", () => {
    expect(
      resolveBoardActiveTab({ tabIds, choice: undefined, storeActiveId: null, storeRevision: 0 }),
    ).toBe(BOARD_DETAILS_TAB);
    expect(
      resolveBoardActiveTab({
        tabIds: [],
        choice: undefined,
        storeActiveId: null,
        storeRevision: 0,
      }),
    ).toBeNull();
  });

  it("keeps the tab the user picked while nothing else happened", () => {
    expect(
      resolveBoardActiveTab({
        tabIds,
        choice: { tabId: BOARD_CHAT_TAB, revision: 3 },
        storeActiveId: PR,
        storeRevision: 3,
      }),
    ).toBe(BOARD_CHAT_TAB);
  });

  it("follows a pull request link opened after the pick", () => {
    expect(
      resolveBoardActiveTab({
        tabIds,
        choice: { tabId: BOARD_CHAT_TAB, revision: 3 },
        storeActiveId: PR,
        storeRevision: 4,
      }),
    ).toBe(PR);
  });

  it("falls back to the first tab when the picked or stored tab is gone", () => {
    expect(
      resolveBoardActiveTab({
        tabIds: [BOARD_DETAILS_TAB],
        choice: { tabId: BOARD_CHAT_TAB, revision: 1 },
        storeActiveId: PR,
        storeRevision: 1,
      }),
    ).toBe(BOARD_DETAILS_TAB);
  });
});

describe("board tab navigation", () => {
  const tabIds = [BOARD_DETAILS_TAB, BOARD_CHAT_TAB, PR, PR2];

  it("cycles to the next and previous tab, wrapping", () => {
    expect(adjacentPanelTab(tabIds, BOARD_DETAILS_TAB, 1)).toBe(BOARD_CHAT_TAB);
    expect(adjacentPanelTab(tabIds, PR2, 1)).toBe(BOARD_DETAILS_TAB);
    expect(adjacentPanelTab(tabIds, BOARD_DETAILS_TAB, -1)).toBe(PR2);
    expect(adjacentPanelTab([BOARD_DETAILS_TAB], BOARD_DETAILS_TAB, 1)).toBeNull();
    expect(adjacentPanelTab(tabIds, null, 1)).toBeNull();
  });

  it("jumps by position, with 9 meaning the last tab", () => {
    expect(panelTabAt(tabIds, 1)).toBe(BOARD_DETAILS_TAB);
    expect(panelTabAt(tabIds, 3)).toBe(PR);
    expect(panelTabAt(tabIds, 9)).toBe(PR2);
    expect(panelTabAt(tabIds, 5)).toBeNull();
  });
});

describe("panelShortcutAction", () => {
  const open = { open: true, canOpen: true, tabIds: [BOARD_DETAILS_TAB, PR], activeId: PR };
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
      tabId: BOARD_DETAILS_TAB,
    });
    expect(panelShortcutAction("rightPanel.previousTab", open)).toEqual({
      type: "activate",
      tabId: BOARD_DETAILS_TAB,
    });
    expect(panelShortcutAction("rightPanel.jump.1", open)).toEqual({
      type: "activate",
      tabId: BOARD_DETAILS_TAB,
    });
    expect(panelShortcutAction("rightPanel.jump.9", open)).toEqual({
      type: "activate",
      tabId: PR,
    });
    expect(panelShortcutAction("rightPanel.jump.3", open)).toBeNull();
    expect(panelShortcutAction("rightPanel.nextTab", closed)).toBeNull();
  });

  it("ignores other commands", () => {
    expect(panelShortcutAction("chat.new", open)).toBeNull();
    expect(panelShortcutAction(null, open)).toBeNull();
  });
});

describe("boardYieldsKeyTo", () => {
  it("leaves a bound key to its command, except upstream's deferred Escape stop", () => {
    expect(boardYieldsKeyTo(null, { key: "Escape" })).toBe(false);
    expect(boardYieldsKeyTo("thread.stop", { key: "Escape" })).toBe(false);
    expect(boardYieldsKeyTo("rightPanel.close", { key: "Escape" })).toBe(true);
    expect(boardYieldsKeyTo("thread.stop", { key: "." })).toBe(true);
  });
});

describe("shouldEscapeCloseBoardPanel", () => {
  const escape = {
    key: "Escape",
    defaultPrevented: false,
    isComposing: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
  };
  const element = (matches: string[]) => ({
    closest: (selectors: string) =>
      matches.some((selector) => selectors.includes(selector)) ? {} : null,
  });

  it("closes on a plain Escape outside fields and overlays", () => {
    expect(shouldEscapeCloseBoardPanel(escape, element([]), false)).toBe(true);
    expect(shouldEscapeCloseBoardPanel(escape, null, false)).toBe(true);
  });

  it("leaves Escape to fields, editors, open overlays and handlers that took it", () => {
    expect(shouldEscapeCloseBoardPanel(escape, element(["textarea"]), false)).toBe(false);
    expect(shouldEscapeCloseBoardPanel(escape, element(["[contenteditable]"]), false)).toBe(false);
    expect(shouldEscapeCloseBoardPanel(escape, element(['[role="menu"]']), false)).toBe(false);
    expect(shouldEscapeCloseBoardPanel(escape, element([]), true)).toBe(false);
    expect(
      shouldEscapeCloseBoardPanel({ ...escape, defaultPrevented: true }, element([]), false),
    ).toBe(false);
    expect(shouldEscapeCloseBoardPanel({ ...escape, metaKey: true }, element([]), false)).toBe(
      false,
    );
    expect(shouldEscapeCloseBoardPanel({ ...escape, key: "Enter" }, element([]), false)).toBe(
      false,
    );
  });
});
