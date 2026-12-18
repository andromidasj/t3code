import type { KeybindingCommand, KeybindingShortcut } from "@t3tools/contracts";
import {
  isMacPlatform,
  matchesKeybindingShortcut,
  type ShortcutEventLike,
} from "@t3tools/shared/keybindingMatching";
import { parseKeybindingShortcut } from "@t3tools/shared/keybindings";

import { formatShortcutKeyLabel, formatShortcutLabel, shortcutConflictKey } from "~/keybindings";

export const INBOX_SHORTCUT_IDS = [
  "conversation",
  "switchView",
  "previous",
  "next",
  "answer",
  "quickAnswer",
  "back",
  "listDown",
  "listUp",
  "listOpen",
] as const;

export type InboxShortcutId = (typeof INBOX_SHORTCUT_IDS)[number];

/** The actions that take all nine answers: their modifiers apply to every digit 1–9. */
type InboxAnswerId = "answer" | "quickAnswer";

const isAnswerId = (id: InboxShortcutId): id is InboxAnswerId =>
  id === "answer" || id === "quickAnswer";

/**
 * T3 shortcut strings by Inbox action; an empty string leaves it unbound. `answer` and
 * `quickAnswer` are each one shortcut for all nine answers; `quickAnswer` acts only while focus
 * is outside a text field.
 */
export type InboxShortcuts = Readonly<Record<InboxShortcutId, string>>;

// ⌘E is a common thread.settle binding and the editor's inline code; 1Password takes ⌘\.
export const DEFAULT_INBOX_SHORTCUTS: InboxShortcuts = {
  conversation: "mod+g",
  switchView: "mod+shift+\\",
  previous: "mod+shift+[",
  next: "mod+shift+]",
  answer: "mod+1",
  quickAnswer: "1",
  back: "escape",
  listDown: "arrowdown",
  listUp: "arrowup",
  listOpen: "enter",
};

/** Whether a value can be the action's shortcut; an answer key takes any digit 1–9, kept as given. */
export function acceptsInboxShortcut(id: InboxShortcutId, value: string): boolean {
  const shortcut = parseKeybindingShortcut(value);
  if (shortcut === null) return false;
  return !isAnswerId(id) || /^[1-9]$/.test(shortcut.key);
}

/** Stored shortcuts that parse, else the default for that action; an empty string stays unbound. */
export function normalizeInboxShortcuts(raw: unknown): InboxShortcuts {
  const record =
    typeof raw === "object" && raw !== null ? (raw as Readonly<Record<string, unknown>>) : {};
  const pick = (id: InboxShortcutId) => {
    const value = record[id];
    if (value === "") return "";
    return typeof value === "string" && acceptsInboxShortcut(id, value)
      ? value
      : DEFAULT_INBOX_SHORTCUTS[id];
  };
  return Object.fromEntries(INBOX_SHORTCUT_IDS.map((id) => [id, pick(id)])) as InboxShortcuts;
}

/** The shortcut for an action; for an answer key, the one for its first digit. Null when unbound. */
export function inboxShortcut(
  shortcuts: InboxShortcuts,
  id: InboxShortcutId,
): KeybindingShortcut | null {
  const shortcut = parseKeybindingShortcut(shortcuts[id]);
  if (shortcut === null || !isAnswerId(id)) return shortcut;
  return { ...shortcut, key: "1" };
}

/** Every chord an action answers to: nine for an answer key, else one, none while unbound. */
function inboxChords(shortcuts: InboxShortcuts, id: InboxShortcutId): KeybindingShortcut[] {
  const shortcut = inboxShortcut(shortcuts, id);
  if (shortcut === null) return [];
  if (!isAnswerId(id)) return [shortcut];
  return ["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((key) => ({ ...shortcut, key }));
}

export function matchesInboxShortcut(
  event: ShortcutEventLike,
  shortcuts: InboxShortcuts,
  id: Exclude<InboxShortcutId, InboxAnswerId>,
  platform: string,
): boolean {
  const shortcut = inboxShortcut(shortcuts, id);
  return shortcut !== null && matchesKeybindingShortcut(event, shortcut, platform);
}

/** The answer (1–9) a key press picks, or null. Numpad digits count as the digit. */
export function inboxAnswerFromEvent(
  event: ShortcutEventLike,
  shortcuts: InboxShortcuts,
  platform: string,
  id: InboxAnswerId = "answer",
): number | null {
  const shortcut = inboxShortcut(shortcuts, id);
  const code = event.code ?? "";
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(code)?.[1];
  if (shortcut === null || digit === undefined) return null;
  // Copied field by field: a DOM KeyboardEvent keeps these on its prototype, which a spread drops.
  const keyEvent: ShortcutEventLike = code.startsWith("Numpad")
    ? {
        key: digit,
        code,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
      }
    : event;
  return matchesKeybindingShortcut(keyEvent, { ...shortcut, key: digit }, platform)
    ? Number(digit)
    : null;
}

/** How hints show an action's key, as T3 shows its own; an answer key reads ⌘1–9. Null when unbound. */
export function inboxShortcutLabel(
  shortcuts: InboxShortcuts,
  id: InboxShortcutId,
  platform: string,
): string | null {
  const shortcut = inboxShortcut(shortcuts, id);
  if (shortcut === null) return null;
  const label = formatShortcutLabel(shortcut, platform);
  return isAnswerId(id) ? `${label}–9` : label;
}

/** The label for one answer's key, ⌘3 for the third. */
export function inboxAnswerLabel(shortcuts: InboxShortcuts, digit: number, platform: string) {
  const shortcut = inboxShortcut(shortcuts, "answer");
  return shortcut === null
    ? null
    : formatShortcutLabel({ ...shortcut, key: String(digit) }, platform);
}

const ARIA_KEY_NAMES: Readonly<Record<string, string>> = {
  escape: "Escape",
  enter: "Enter",
  tab: "Tab",
  space: "Space",
  backspace: "Backspace",
  delete: "Delete",
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
};

/** An `aria-keyshortcuts` value for a shortcut, such as `Meta+Shift+G`. */
export function ariaKeyShortcut(shortcut: KeybindingShortcut, platform: string): string {
  const mac = isMacPlatform(platform);
  const parts: string[] = [];
  if (shortcut.ctrlKey || (shortcut.modKey && !mac)) parts.push("Control");
  if (shortcut.altKey) parts.push("Alt");
  if (shortcut.shiftKey) parts.push("Shift");
  if (shortcut.metaKey || (shortcut.modKey && mac)) parts.push("Meta");
  parts.push(ARIA_KEY_NAMES[shortcut.key] ?? formatShortcutKeyLabel(shortcut.key));
  return parts.join("+");
}

/** The `aria-keyshortcuts` for an action, or for one answer's digit; undefined when unbound. */
export function inboxAriaKeyShortcut(
  shortcuts: InboxShortcuts,
  id: InboxShortcutId,
  platform: string,
  digit?: number,
): string | undefined {
  const shortcut = inboxShortcut(shortcuts, id);
  if (shortcut === null) return undefined;
  return ariaKeyShortcut(
    digit === undefined ? shortcut : { ...shortcut, key: String(digit) },
    platform,
  );
}

/** Commands bound where the action yields: the answer keys leave an open model picker its own. */
const YIELDS_TO: Readonly<Record<InboxShortcutId, (command: string) => boolean>> = {
  conversation: () => false,
  switchView: () => false,
  previous: () => false,
  next: () => false,
  answer: (command) => command.startsWith("modelPicker.jump."),
  quickAnswer: () => false,
  back: () => false,
  listDown: () => false,
  listUp: () => false,
  listOpen: () => false,
};

/** The app commands each action deliberately takes over while the Inbox is shown. */
const TAKES_OVER: Readonly<Record<InboxShortcutId, (command: string) => boolean>> = {
  conversation: () => false,
  switchView: () => false,
  previous: (command) => command === "thread.previous" || command === "thread.next",
  next: (command) => command === "thread.previous" || command === "thread.next",
  answer: (command) => command.startsWith("thread.jump."),
  quickAnswer: () => false,
  back: (command) => command === "thread.stop",
  listDown: () => false,
  listUp: () => false,
  listOpen: () => false,
};

/** A T3 keybinding as the Keybindings page lists it; `when: "false"` is an unassigned one. */
export interface AppKeybinding {
  readonly command: KeybindingCommand;
  readonly shortcut: KeybindingShortcut;
  readonly when: string;
}

/** A fork shortcut outside T3's keybindings, by its label. */
export interface ForkShortcut {
  readonly label: string;
  readonly shortcuts: ReadonlyArray<KeybindingShortcut>;
}

export interface InboxShortcutConflicts {
  /** Shortcuts this one also fires, by label. */
  readonly clashes: ReadonlyArray<string>;
  /** App commands this one takes over while the Inbox is shown, by label. */
  readonly takesOver: ReadonlyArray<string>;
}

/**
 * What an Inbox action's key shares with the app's keybindings, the fork's own shortcuts and the
 * other Inbox actions. Numbered jumps (1–9) collapse into one label.
 */
export function inboxShortcutConflicts(input: {
  readonly id: InboxShortcutId;
  readonly shortcuts: InboxShortcuts;
  readonly appKeybindings: ReadonlyArray<AppKeybinding>;
  readonly forkShortcuts: ReadonlyArray<ForkShortcut>;
  readonly platform: string;
  readonly commandLabel: (command: KeybindingCommand) => string;
  readonly inboxLabel: (id: InboxShortcutId) => string;
}): InboxShortcutConflicts {
  const { id, platform } = input;
  const keysOf = (chords: ReadonlyArray<KeybindingShortcut>) =>
    new Set(chords.map((chord) => shortcutConflictKey(chord, platform)));
  const own = keysOf(inboxChords(input.shortcuts, id));
  if (own.size === 0) return { clashes: [], takesOver: [] };
  const shares = (chords: ReadonlyArray<KeybindingShortcut>) =>
    [...keysOf(chords)].some((key) => own.has(key));

  const clashes: string[] = [];
  const takesOver: string[] = [];
  // Numbered families (thread.jump.1–9) by their prefix, with the digits that overlap.
  const families = new Map<string, { taken: boolean; digits: string[] }>();
  for (const binding of input.appKeybindings) {
    if (binding.when === "false" || YIELDS_TO[id](binding.command)) continue;
    if (!shares([binding.shortcut])) continue;
    const taken = TAKES_OVER[id](binding.command);
    const numbered = /^(.+\.jump)\.([1-9])$/.exec(binding.command);
    if (numbered !== null) {
      const family = families.get(numbered[1]!) ?? { taken, digits: [] };
      family.digits.push(numbered[2]!);
      families.set(numbered[1]!, family);
      continue;
    }
    (taken ? takesOver : clashes).push(input.commandLabel(binding.command));
  }
  for (const [prefix, family] of families) {
    const digits = [...new Set(family.digits)].toSorted();
    const range = digits.length === 1 ? digits[0] : `${digits[0]}–${digits.at(-1)}`;
    const label = input.commandLabel(`${prefix}.${range}` as KeybindingCommand);
    (family.taken ? takesOver : clashes).push(label);
  }
  for (const other of INBOX_SHORTCUT_IDS) {
    if (other !== id && shares(inboxChords(input.shortcuts, other))) {
      clashes.push(input.inboxLabel(other));
    }
  }
  for (const fork of input.forkShortcuts) {
    if (shares(fork.shortcuts)) clashes.push(fork.label);
  }
  return { clashes: [...new Set(clashes)], takesOver: [...new Set(takesOver)] };
}
