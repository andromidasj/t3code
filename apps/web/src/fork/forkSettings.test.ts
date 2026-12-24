import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_FORK_SETTINGS,
  normalizeThreadPlacementOverrides,
  readForkSettings,
} from "./forkSettings";
import { FORK_SETTINGS_STORAGE_KEY } from "./forkSettingsKey";

const storage = (value: unknown) => ({
  getItem: (key: string) => (key === FORK_SETTINGS_STORAGE_KEY ? JSON.stringify(value) : null),
  setItem: () => {},
});

describe("disableHistorySwipeNavigation", () => {
  it("is on by default, including for settings saved before it existed", () => {
    expect(DEFAULT_FORK_SETTINGS.disableHistorySwipeNavigation).toBe(true);
    expect(readForkSettings(storage({ spacesEnabled: true })).disableHistorySwipeNavigation).toBe(
      true,
    );
  });

  it("keeps a saved choice", () => {
    expect(
      readForkSettings(storage({ disableHistorySwipeNavigation: false }))
        .disableHistorySwipeNavigation,
    ).toBe(false);
  });
});

describe("openInSidePanelOnClick", () => {
  it("is on by default, including for settings saved before it existed", () => {
    expect(DEFAULT_FORK_SETTINGS.openInSidePanelOnClick).toBe(true);
    expect(readForkSettings(storage({ spacesEnabled: true })).openInSidePanelOnClick).toBe(true);
    expect(readForkSettings(storage({ openInSidePanelOnClick: "no" })).openInSidePanelOnClick).toBe(
      true,
    );
  });

  it("keeps a saved choice", () => {
    expect(
      readForkSettings(storage({ openInSidePanelOnClick: false })).openInSidePanelOnClick,
    ).toBe(false);
  });
});

describe("threadPlacementOverrides", () => {
  it("defaults to none, including for settings saved before it existed", () => {
    expect(DEFAULT_FORK_SETTINGS.threadPlacementOverrides).toEqual({});
    expect(readForkSettings(storage({ spacesEnabled: true })).threadPlacementOverrides).toEqual({});
  });

  it("keeps only main and background values", () => {
    expect(
      readForkSettings(
        storage({
          threadPlacementOverrides: { "a:1": "main", "a:2": "background", "a:3": "x", "a:4": 1 },
        }),
      ).threadPlacementOverrides,
    ).toEqual({ "a:1": "main", "a:2": "background" });
  });

  it("reads anything that is not a map as empty", () => {
    for (const raw of [null, "main", ["main"], 3]) {
      expect(normalizeThreadPlacementOverrides(raw)).toEqual({});
    }
  });
});

describe("inboxShortcuts", () => {
  it("drops the switch key of settings saved before Open Needs you and binds that to its default", () => {
    const saved = readForkSettings(
      storage({
        spacesEnabled: true,
        inboxShortcuts: { conversation: "mod+y", switchView: "mod+shift+\\", next: "mod+shift+]" },
      }),
    ).inboxShortcuts;
    expect(saved).not.toHaveProperty("switchView");
    expect(saved).toEqual({
      ...DEFAULT_FORK_SETTINGS.inboxShortcuts,
      conversation: "mod+y",
      openInbox: "mod+alt+shift+i",
    });
  });
});

describe("inboxLayout", () => {
  it("opens asks in Split until Full is chosen, and reads anything else as Split", () => {
    expect(readForkSettings(storage({ spacesEnabled: true })).inboxLayout).toBe("split");
    expect(readForkSettings(storage({ inboxLayout: "wide" })).inboxLayout).toBe("split");
    expect(readForkSettings(storage({ inboxLayout: "full" })).inboxLayout).toBe("full");
    expect(readForkSettings(storage({ inboxLayout: "split" })).inboxLayout).toBe("split");
  });
});
