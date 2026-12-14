import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_PANEL_SIZE_SHORTCUTS,
  normalizePanelSizeShortcuts,
  panelSizeFromEvent,
} from "./panelSizeShortcuts.logic";

const hyper = { metaKey: true, ctrlKey: true, altKey: true, shiftKey: true };
const MAC = "MacIntel";

describe("panelSizeFromEvent", () => {
  it("matches Hyper+4/5/6 on the digit row, where Shift types a symbol, and on the numpad", () => {
    expect(
      panelSizeFromEvent({ ...hyper, key: "$", code: "Digit4" }, DEFAULT_PANEL_SIZE_SHORTCUTS, MAC),
    ).toBe(2 / 3);
    expect(
      panelSizeFromEvent({ ...hyper, key: "%", code: "Digit5" }, DEFAULT_PANEL_SIZE_SHORTCUTS, MAC),
    ).toBe(1 / 2);
    expect(
      panelSizeFromEvent(
        { ...hyper, key: "6", code: "Numpad6" },
        DEFAULT_PANEL_SIZE_SHORTCUTS,
        MAC,
      ),
    ).toBe(1 / 3);
    expect(
      panelSizeFromEvent(
        { ...hyper, key: "ArrowLeft", code: "Numpad4" },
        DEFAULT_PANEL_SIZE_SHORTCUTS,
        MAC,
      ),
    ).toBe(2 / 3);
  });

  it("ignores the digits without the full modifier set, and unbound sizes", () => {
    expect(
      panelSizeFromEvent(
        { ...hyper, shiftKey: false, key: "4", code: "Digit4" },
        DEFAULT_PANEL_SIZE_SHORTCUTS,
        MAC,
      ),
    ).toBeNull();
    const unbound = { ...DEFAULT_PANEL_SIZE_SHORTCUTS, half: "" };
    expect(panelSizeFromEvent({ ...hyper, key: "%", code: "Digit5" }, unbound, MAC)).toBeNull();
  });
});

describe("normalizePanelSizeShortcuts", () => {
  it("keeps cleared and valid keys and restores unreadable ones", () => {
    expect(
      normalizePanelSizeShortcuts({ twoThirds: "", half: "mod+1", third: "not a key++" }),
    ).toEqual({
      twoThirds: "",
      half: "mod+1",
      third: DEFAULT_PANEL_SIZE_SHORTCUTS.third,
    });
    expect(normalizePanelSizeShortcuts(undefined)).toEqual(DEFAULT_PANEL_SIZE_SHORTCUTS);
  });
});
