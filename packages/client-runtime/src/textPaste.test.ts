import { describe, expect, it } from "vite-plus/test";

import { isPasteAsFileShortcut, pastedTextDisposition } from "./textPaste.ts";

const press = (keys: Partial<Parameters<typeof isPasteAsFileShortcut>[0]>) => ({
  key: "v",
  code: "KeyV",
  metaKey: false,
  ctrlKey: false,
  altKey: true,
  shiftKey: false,
  ...keys,
});

describe("isPasteAsFileShortcut", () => {
  it("is Cmd+Option+V on macOS and Ctrl+Alt+V elsewhere", () => {
    expect(isPasteAsFileShortcut(press({ metaKey: true }), true)).toBe(true);
    // Option changes the typed character, so the physical key decides.
    expect(isPasteAsFileShortcut(press({ metaKey: true, key: "√" }), true)).toBe(true);
    expect(isPasteAsFileShortcut(press({ ctrlKey: true }), false)).toBe(true);
    expect(isPasteAsFileShortcut(press({ ctrlKey: true }), true)).toBe(false);
    expect(isPasteAsFileShortcut(press({ metaKey: true }), false)).toBe(false);
    expect(isPasteAsFileShortcut(press({ metaKey: true, ctrlKey: true }), true)).toBe(false);
  });

  it("needs Alt, without Shift", () => {
    expect(isPasteAsFileShortcut(press({ ctrlKey: true, altKey: false }), false)).toBe(false);
    expect(isPasteAsFileShortcut(press({ ctrlKey: true, shiftKey: true }), false)).toBe(false);
    expect(isPasteAsFileShortcut(press({ metaKey: true, shiftKey: true }), true)).toBe(false);
  });

  it("follows the V key on non-Latin layouts, and leaves AltGr characters to be typed", () => {
    expect(isPasteAsFileShortcut(press({ ctrlKey: true, key: "м" }), false)).toBe(true);
    expect(isPasteAsFileShortcut(press({ ctrlKey: true, key: "@" }), false)).toBe(false);
    const altGr = { ctrlKey: true, getModifierState: () => true };
    expect(isPasteAsFileShortcut(press({ ...altGr, key: "œ" }), false)).toBe(false);
    expect(isPasteAsFileShortcut(press(altGr), false)).toBe(true);
    expect(isPasteAsFileShortcut(press({ ctrlKey: true, key: "b", code: "KeyB" }), false)).toBe(
      false,
    );
  });
});

describe("pastedTextDisposition with forceAttachment", () => {
  it("attaches any length of text", () => {
    const forced = { text: "short", canAttach: true, forceAttachment: true };
    expect(pastedTextDisposition(forced)).toBe("attachment");
    expect(pastedTextDisposition({ ...forced, forceAttachment: false })).toBe("inline");
  });

  it("never makes a file from nothing, or where none can go", () => {
    expect(pastedTextDisposition({ text: "", canAttach: true, forceAttachment: true })).toBe(
      "inline",
    );
    expect(pastedTextDisposition({ text: "short", canAttach: false, forceAttachment: true })).toBe(
      "inline",
    );
  });
});
