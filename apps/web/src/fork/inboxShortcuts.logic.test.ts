import type { KeybindingCommand } from "@t3tools/contracts";
import { parseKeybindingShortcut } from "@t3tools/shared/keybindings";
import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_INBOX_SHORTCUTS,
  inboxAnswerFromEvent,
  inboxShortcutConflicts,
  normalizeInboxShortcuts,
  type InboxShortcutId,
  type InboxShortcuts,
} from "./inboxShortcuts.logic";

const MAC = "MacIntel";

const binding = (key: string, command: string, when = "") => ({
  command: command as KeybindingCommand,
  shortcut: parseKeybindingShortcut(key)!,
  when,
});

const conflicts = (id: InboxShortcutId, shortcuts: InboxShortcuts = DEFAULT_INBOX_SHORTCUTS) =>
  inboxShortcutConflicts({
    id,
    shortcuts,
    appKeybindings: [
      ...["1", "2", "3"].map((digit) => binding(`mod+${digit}`, `thread.jump.${digit}`)),
      binding("mod+1", "modelPicker.jump.1", "modelPickerOpen"),
      binding("mod+alt+2", "rightPanel.jump.2"),
      binding("mod+shift+[", "thread.previous"),
      binding("escape", "thread.stop"),
      binding("mod+g", "thread.settle", "false"),
      binding("mod+shift+y", "thread.pin"),
    ],
    forkShortcuts: [{ label: "Toggle the Board", shortcuts: [parseKeybindingShortcut("mod+b")!] }],
    platform: MAC,
    commandLabel: (command) => command,
    inboxLabel: (other) => `inbox.${other}`,
  });

describe("inboxShortcutConflicts", () => {
  it("names what an Inbox key takes over apart from what it clashes with", () => {
    // The thread jumps it overlaps read as one; it yields to an open model picker.
    expect(conflicts("answer")).toEqual({ clashes: [], takesOver: ["thread.jump.1–3"] });
    expect(conflicts("previous")).toEqual({ clashes: [], takesOver: ["thread.previous"] });
    expect(conflicts("back")).toEqual({ clashes: [], takesOver: ["thread.stop"] });
    // An unassigned binding is no clash.
    expect(conflicts("conversation")).toEqual({ clashes: [], takesOver: [] });
  });

  it("warns about app, Inbox and fork shortcuts a remapped key shares", () => {
    const remapped = {
      ...DEFAULT_INBOX_SHORTCUTS,
      answer: "mod+alt+5",
      conversation: "mod+shift+y",
      switchView: "mod+b",
      next: "mod+shift+y",
    };
    expect(conflicts("answer", remapped).clashes).toEqual(["rightPanel.jump.2"]);
    expect(conflicts("conversation", remapped).clashes).toEqual(["thread.pin", "inbox.next"]);
    expect(conflicts("switchView", remapped).clashes).toEqual(["Toggle the Board"]);
  });
});

describe("inboxShortcuts", () => {
  it("keeps stored keys that parse, an empty one unbound, and defaults the rest", () => {
    expect(
      normalizeInboxShortcuts({ conversation: "mod+y", switchView: "", answer: "mod+a", next: 3 }),
    ).toEqual({ ...DEFAULT_INBOX_SHORTCUTS, conversation: "mod+y", switchView: "" });
  });

  it("answers by any digit with the answer key's modifiers, Numpad included", () => {
    const shortcuts = { ...DEFAULT_INBOX_SHORTCUTS, answer: "mod+shift+4" };
    const press = (code: string, key: string, shiftKey = true) =>
      inboxAnswerFromEvent(
        { code, key, metaKey: true, ctrlKey: false, shiftKey, altKey: false },
        shortcuts,
        MAC,
      );
    expect(press("Digit7", "&")).toBe(7);
    expect(press("Numpad2", "2")).toBe(2);
    expect(press("Digit7", "7", false)).toBeNull();
    expect(press("Digit0", ")")).toBeNull();
  });
});
