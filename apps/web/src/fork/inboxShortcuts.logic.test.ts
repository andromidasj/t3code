import type { KeybindingCommand } from "@t3tools/contracts/keybindings";
import { DEFAULT_KEYBINDINGS, parseKeybindingShortcut } from "@t3tools/shared/keybindings";
import { describe, expect, it } from "vite-plus/test";

import { formatShortcutLabel } from "~/keybindings";

import { BOARD_SHORTCUT, HOME_SHORTCUT } from "./boardShortcut";
import {
  DEFAULT_INBOX_SHORTCUTS,
  desktopDevToolsShortcut,
  inboxAnswerLabel,
  inboxDigitChordLabels,
  inboxDigitFromEvent,
  inboxKeyAllowed,
  inboxShortcut,
  inboxShortcutConflicts,
  inboxShortcutLabel,
  normalizeInboxShortcuts,
  type InboxKeyContext,
  type InboxShortcutId,
  type InboxShortcuts,
} from "./inboxShortcuts.logic";
import { DEFAULT_PANEL_SIZE_SHORTCUTS } from "./panelSizeShortcuts.logic";

const MAC = "MacIntel";

const binding = (key: string, command: string, when = "") => ({
  command: command as KeybindingCommand,
  labels: [formatShortcutLabel(parseKeybindingShortcut(key)!, MAC)],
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
      binding("mod+shift+]", "terminal.next", "terminalFocus"),
      binding("escape", "thread.stop"),
      binding("mod+g", "thread.settle", "false"),
      binding("mod+shift+y", "thread.pin"),
      binding("mod+f", "chat.find", "!terminalFocus && !previewFocus"),
      binding("mod+f", "preview.find", "previewFocus"),
    ],
    forkShortcuts: [{ label: "Toggle the Board", shortcuts: [parseKeybindingShortcut("mod+b")!] }],
    platform: MAC,
    commandLabel: (command) => command,
    inboxLabel: (other) => `inbox.${other}`,
  });

describe("inboxShortcutConflicts", () => {
  it("names what an Inbox key takes over apart from what it clashes with", () => {
    // Unbound by default, Open Ask 1–9 leaves the thread jumps alone.
    expect(conflicts("jumpToAsk")).toEqual({ clashes: [], takesOver: [] });
    // Bound onto them, the jumps it overlaps read as one; it yields to an open model picker.
    const onJumps = { ...DEFAULT_INBOX_SHORTCUTS, jumpToAsk: "mod+1" };
    expect(conflicts("jumpToAsk", onJumps)).toEqual({
      clashes: [],
      takesOver: ["thread.jump.1–3"],
    });
    // Off the jumps' chord, it takes nothing over.
    expect(conflicts("jumpToAsk", { ...DEFAULT_INBOX_SHORTCUTS, jumpToAsk: "ctrl+1" })).toEqual({
      clashes: [],
      takesOver: [],
    });
    expect(conflicts("answer")).toEqual({ clashes: [], takesOver: [] });
    expect(conflicts("previous")).toEqual({ clashes: [], takesOver: ["thread.previous"] });
    // The Inbox yields its keys to a focused terminal, so a terminal-only binding is no clash.
    expect(conflicts("next")).toEqual({ clashes: [], takesOver: [] });
    expect(conflicts("back")).toEqual({ clashes: [], takesOver: ["thread.stop"] });
    // An unassigned binding is no clash.
    expect(conflicts("conversation")).toEqual({ clashes: [], takesOver: [] });
    // Search the List takes a thread's Find while the Inbox is in front; a preview keeps its own.
    expect(conflicts("searchList")).toEqual({ clashes: [], takesOver: ["chat.find"] });
  });

  it("warns about app, Inbox and fork shortcuts a remapped key shares", () => {
    const remapped = {
      ...DEFAULT_INBOX_SHORTCUTS,
      answer: "mod+alt+5",
      conversation: "mod+shift+y",
      openInbox: "mod+b",
      next: "mod+shift+y",
    };
    expect(conflicts("answer", remapped).clashes).toEqual(["rightPanel.jump.2"]);
    expect(conflicts("conversation", remapped).clashes).toEqual(["thread.pin", "inbox.next"]);
    expect(conflicts("openInbox", remapped).clashes).toEqual(["Toggle the Board"]);
  });

  it("leaves Open Needs you's and Top and Bottom of List's defaults clear of T3's keys, the fork's and the desktop menu's", () => {
    const appKeybindings = DEFAULT_KEYBINDINGS.flatMap((rule) => {
      const shortcut = parseKeybindingShortcut(rule.key);
      return shortcut === null
        ? []
        : [
            {
              command: rule.command,
              labels: [formatShortcutLabel(shortcut, MAC)],
              when: rule.when ?? "",
            },
          ];
    });
    const forkShortcuts = [
      { label: "Toggle the Board", shortcuts: [BOARD_SHORTCUT] },
      { label: "Open Home", shortcuts: [HOME_SHORTCUT] },
      ...Object.values(DEFAULT_PANEL_SIZE_SHORTCUTS).map((key) => ({
        label: key,
        shortcuts: [parseKeybindingShortcut(key)!],
      })),
      { label: "Toggle Developer Tools", shortcuts: [desktopDevToolsShortcut(MAC)] },
    ];
    const check = (shortcuts: InboxShortcuts, id: InboxShortcutId = "openInbox") =>
      inboxShortcutConflicts({
        id,
        shortcuts,
        appKeybindings,
        forkShortcuts,
        platform: MAC,
        commandLabel: (command) => command,
        inboxLabel: (other) => `inbox.${other}`,
      });
    expect(check(DEFAULT_INBOX_SHORTCUTS)).toEqual({ clashes: [], takesOver: [] });
    expect(check(DEFAULT_INBOX_SHORTCUTS, "listTop")).toEqual({ clashes: [], takesOver: [] });
    expect(check(DEFAULT_INBOX_SHORTCUTS, "listBottom")).toEqual({ clashes: [], takesOver: [] });
    // Remapped onto another Inbox key, the check names it.
    expect(
      check({ ...DEFAULT_INBOX_SHORTCUTS, listBottom: "mod+arrowup" }, "listBottom").clashes,
    ).toEqual(["inbox.listTop"]);
    // ⌥⌘I is the desktop menu's Developer Tools, which the clash check names.
    expect(check({ ...DEFAULT_INBOX_SHORTCUTS, openInbox: "mod+alt+i" }).clashes).toEqual([
      "Toggle Developer Tools",
    ]);
  });

  it("compares against the chords bindings take in effect, not their stored keys", () => {
    // With ⌘Enter to send, Send and Next Thread takes ⇧⌘Enter, as the Keybindings page previews.
    const result = inboxShortcutConflicts({
      id: "next",
      shortcuts: { ...DEFAULT_INBOX_SHORTCUTS, next: "mod+shift+enter" },
      appKeybindings: [
        {
          command: "composer.sendAndNextThread" as KeybindingCommand,
          labels: [formatShortcutLabel(parseKeybindingShortcut("mod+shift+enter")!, MAC)],
          when: "",
        },
      ],
      forkShortcuts: [],
      platform: MAC,
      commandLabel: (command) => command,
      inboxLabel: (other) => other,
    });
    expect(result.clashes).toEqual(["composer.sendAndNextThread"]);
  });
});

describe("inboxKeyAllowed", () => {
  const free: InboxKeyContext = {
    surfaceActive: true,
    inputOwned: false,
    terminalFocused: false,
    focus: null,
    questionKey: false,
  };
  const allowed = (id: InboxShortcutId, key: string, context: Partial<InboxKeyContext> = {}) =>
    inboxKeyAllowed(id, parseKeybindingShortcut(key)!, { ...free, ...context });

  it("acts only on the shown Inbox, with nothing else owning the keyboard", () => {
    expect(allowed("next", "mod+shift+]")).toBe(true);
    expect(allowed("next", "mod+shift+]", { surfaceActive: false })).toBe(false);
    expect(allowed("next", "mod+shift+]", { inputOwned: true })).toBe(false);
    expect(allowed("next", "mod+shift+]", { terminalFocused: true })).toBe(false);
  });

  it("takes only shortcuts with a non-Shift modifier in the composer, and Escape back", () => {
    const typing = { focus: "composer" as const };
    expect(allowed("answer", "mod+1", typing)).toBe(true);
    expect(allowed("answer", "1", typing)).toBe(false);
    expect(allowed("answer", "shift+1", typing)).toBe(false);
    expect(allowed("next", "j", typing)).toBe(false);
    expect(allowed("jumpToAsk", "mod+1", typing)).toBe(true);
    expect(allowed("back", "escape", typing)).toBe(true);
    expect(allowed("back", "b", typing)).toBe(false);
  });

  it("leaves Escape and every unmodified key to another field, menu or listbox", () => {
    const field = { focus: "field" as const };
    expect(allowed("answer", "mod+1", field)).toBe(true);
    expect(allowed("answer", "alt+1", field)).toBe(true);
    expect(allowed("answer", "1", field)).toBe(false);
    expect(allowed("listOpen", "enter", field)).toBe(false);
    expect(allowed("back", "escape", field)).toBe(false);
    expect(allowed("back", "mod+escape", field)).toBe(false);
  });

  it("leaves a key the thread's provider question takes to the question", () => {
    expect(allowed("answer", "1", { questionKey: true })).toBe(false);
    expect(allowed("answer", "alt+1", { questionKey: true, focus: "composer" })).toBe(false);
    expect(allowed("answer", "mod+1", { focus: "composer" })).toBe(true);
  });
});

describe("inboxShortcuts", () => {
  it("keeps stored keys that parse, an empty one unbound, and defaults the rest", () => {
    expect(
      normalizeInboxShortcuts({ conversation: "mod+y", openInbox: "", answer: "mod+a", next: 3 }),
    ).toEqual({ ...DEFAULT_INBOX_SHORTCUTS, conversation: "mod+y", openInbox: "" });
  });

  it("gives settings saved before Search the List existed its default", () => {
    const { searchList: _, ...saved } = { ...DEFAULT_INBOX_SHORTCUTS, back: "mod+escape" };
    expect(normalizeInboxShortcuts(saved)).toEqual({
      ...DEFAULT_INBOX_SHORTCUTS,
      back: "mod+escape",
      searchList: "mod+f",
    });
  });

  it("answers by the plain-digit key of settings saved while ⌘1–9 answered", () => {
    // Saved before Top of List and Bottom of List existed.
    const {
      jumpToAsk: _,
      listTop: _top,
      listBottom: _bottom,
      ...saved
    } = { ...DEFAULT_INBOX_SHORTCUTS, answer: "mod+1" };
    expect(normalizeInboxShortcuts({ ...saved, quickAnswer: "1" })).toEqual(
      DEFAULT_INBOX_SHORTCUTS,
    );
    expect(normalizeInboxShortcuts({ ...saved, quickAnswer: "shift+2" }).answer).toBe("shift+2");
    expect(normalizeInboxShortcuts({ ...saved, answer: "mod+3", quickAnswer: "1" }).jumpToAsk).toBe(
      "mod+3",
    );
    // A cleared plain-digit key stays cleared.
    expect(normalizeInboxShortcuts({ ...saved, quickAnswer: "" })).toEqual({
      ...DEFAULT_INBOX_SHORTCUTS,
      answer: "",
    });
    // A custom answer chord keeps answering; Open Ask 1–9 keeps its default.
    for (const quickAnswer of ["", "1"]) {
      for (const answer of ["alt+2", "mod+shift+2"]) {
        expect(normalizeInboxShortcuts({ ...saved, answer, quickAnswer })).toEqual({
          ...DEFAULT_INBOX_SHORTCUTS,
          answer,
        });
      }
    }
    // Both cleared: nothing answers.
    expect(normalizeInboxShortcuts({ ...saved, answer: "", quickAnswer: "" }).answer).toBe("");
    // Saved since, ⌘1–9 answer only when chosen again.
    expect(normalizeInboxShortcuts(saved).answer).toBe("mod+1");
  });

  it("loads Open Ask 1–9's old ⌘1 default unbound, and keeps a key chosen since or a cleared one", () => {
    const { listTop: _, listBottom: __, ...before } = DEFAULT_INBOX_SHORTCUTS;
    expect(normalizeInboxShortcuts({ ...before, jumpToAsk: "mod+1" }).jumpToAsk).toBe("");
    expect(normalizeInboxShortcuts({ ...before, jumpToAsk: "mod+alt+3" }).jumpToAsk).toBe(
      "mod+alt+3",
    );
    expect(normalizeInboxShortcuts({ ...before, jumpToAsk: "" }).jumpToAsk).toBe("");
    // Saved with Top of List, ⌘1 is a choice made since.
    expect(
      normalizeInboxShortcuts({ ...DEFAULT_INBOX_SHORTCUTS, jumpToAsk: "mod+1" }).jumpToAsk,
    ).toBe("mod+1");
    // Nor does the move off ⌘1–9 answering bring ⌘1 back.
    const { jumpToAsk: ___, ...answering } = { ...before, answer: "mod+1" };
    expect(normalizeInboxShortcuts({ ...answering, quickAnswer: "1" }).jumpToAsk).toBe("");
  });

  it("shows plain digits on the answers and the asks' key, none while unbound", () => {
    expect(inboxShortcutLabel(DEFAULT_INBOX_SHORTCUTS, "answer", MAC)).toBe("1–9");
    expect(inboxAnswerLabel(DEFAULT_INBOX_SHORTCUTS, 3, MAC)).toBe("3");
    expect(inboxShortcutLabel(DEFAULT_INBOX_SHORTCUTS, "jumpToAsk", MAC)).toBeNull();
    expect(
      inboxShortcutLabel({ ...DEFAULT_INBOX_SHORTCUTS, jumpToAsk: "mod+1" }, "jumpToAsk", MAC),
    ).toBe("⌘1–9");
  });

  it("answers by any digit with the answer key's modifiers, Numpad included", () => {
    const shortcuts = { ...DEFAULT_INBOX_SHORTCUTS, answer: "mod+shift+4" };
    const press = (code: string, key: string, shiftKey = true) =>
      inboxDigitFromEvent(
        { code, key, metaKey: true, ctrlKey: false, shiftKey, altKey: false },
        shortcuts,
        MAC,
        "answer",
      );
    expect(press("Digit7", "&")).toBe(7);
    expect(press("Numpad2", "2")).toBe(2);
    expect(press("Digit7", "7", false)).toBeNull();
    expect(press("Digit0", ")")).toBeNull();
  });

  it("reads a keypad key as a digit only while it types one", () => {
    const press = (code: string, key: string) =>
      inboxDigitFromEvent(
        { code, key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false },
        DEFAULT_INBOX_SHORTCUTS,
        MAC,
        "answer",
      );
    expect(press("Numpad2", "2")).toBe(2);
    // Num Lock off: the same keys navigate.
    expect(press("Numpad1", "End")).toBeNull();
    expect(press("Numpad2", "ArrowDown")).toBeNull();
  });

  it("names the digit chords the shown Inbox takes, for hints to leave out", () => {
    const label = (key: string) => formatShortcutLabel(parseKeybindingShortcut(key)!, MAC);
    const claimed = inboxDigitChordLabels({ ...DEFAULT_INBOX_SHORTCUTS, jumpToAsk: "mod+1" }, MAC);
    for (const digit of [1, 5, 9]) expect(claimed.has(label(`mod+${digit}`))).toBe(true);
    // By default the Inbox takes only the plain digits, leaving ⌘1–9 to the thread jumps.
    expect(inboxDigitChordLabels(DEFAULT_INBOX_SHORTCUTS, MAC).has(label("mod+1"))).toBe(false);
    // Remapped to Control, the Inbox leaves ⌘1–9 to the thread jumps.
    const remapped = inboxDigitChordLabels(
      { ...DEFAULT_INBOX_SHORTCUTS, jumpToAsk: "ctrl+1" },
      MAC,
    );
    expect(remapped.has(label("mod+1"))).toBe(false);
    expect(remapped.has(label("ctrl+1"))).toBe(true);
    expect(
      inboxDigitChordLabels({ ...DEFAULT_INBOX_SHORTCUTS, jumpToAsk: "" }, MAC).has(label("mod+1")),
    ).toBe(false);
  });

  it("builds every digit chord from the action's one shortcut", () => {
    expect(inboxShortcut(DEFAULT_INBOX_SHORTCUTS, "jumpToAsk", 7)).toBeNull();
    expect(
      inboxShortcut({ ...DEFAULT_INBOX_SHORTCUTS, jumpToAsk: "mod+1" }, "jumpToAsk", 7),
    ).toMatchObject({
      key: "7",
      modKey: true,
    });
  });
});
