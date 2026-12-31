import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_FORK_SETTINGS, readForkSettings, updateForkSettings } from "./forkSettings";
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

describe("Spaces an older build saved", () => {
  const older = {
    spacesEnabled: false,
    boardEnabled: true,
    threadPlacementOverrides: { "a:1": "main" },
    spaces: [
      { id: "home", name: "Home", projectKeys: [], threadsInbox: false },
      { id: "work", name: "Work", projectKeys: ["a:p"] },
      { id: "desk", name: "Desk", projectKeys: [], threadsInbox: true },
    ],
    defaultSpaceId: "home",
    activeSpaceId: "work",
  };

  it("keeps every one, whatever it said of the Board or Spaces being on", () => {
    const { spaces, activeSpaceId } = readForkSettings(storage(older));
    expect(spaces.map((space) => space.id)).toEqual(["home", "work", "desk"]);
    expect(spaces.some((space) => "threadsInbox" in space)).toBe(false);
    expect(activeSpaceId).toBe("work");
  });

  it("goes back to an older build with every Space listing its threads", () => {
    let saved = "";
    updateForkSettings(
      { activeSpaceId: "home" },
      { ...storage(older), setItem: (_, value) => void (saved = value) },
    );
    const { spaces } = JSON.parse(saved) as { spaces: { threadsInbox: boolean }[] };
    expect(spaces.map((space) => space.threadsInbox)).toEqual([true, true, true]);
  });
});
