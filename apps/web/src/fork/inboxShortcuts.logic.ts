import type { KeybindingCommand, KeybindingShortcut } from "@t3tools/contracts/keybindings";
import {
  isMacPlatform,
  matchesKeybindingShortcut,
  type ShortcutEventLike,
} from "@t3tools/shared/keybindingMatching";
import { parseKeybindingShortcut } from "@t3tools/shared/keybindings";

import { formatShortcutKeyLabel, formatShortcutLabel, shortcutConflictKey } from "~/keybindings";

export const INBOX_SHORTCUT_IDS = [
  "openInbox",
  "conversation",
  "previous",
  "next",
  "answer",
  "jumpToAsk",
  "back",
  "listDown",
  "listUp",
  "listTop",
  "listBottom",
  "listOpen",
  "openLastAnswer",
  "searchList",
  "reply",
  "later",
  "unfold",
  "undo",
] as const;

export type InboxShortcutId = (typeof INBOX_SHORTCUT_IDS)[number];

/** The actions that take all nine digits: their modifiers apply to every digit 1–9. */
export type InboxDigitId = "answer" | "jumpToAsk";

const isDigitId = (id: InboxShortcutId): id is InboxDigitId =>
  id === "answer" || id === "jumpToAsk";

const hasNonShiftModifier = (shortcut: KeybindingShortcut) =>
  shortcut.metaKey || shortcut.ctrlKey || shortcut.altKey || shortcut.modKey;

/**
 * T3 shortcut strings by Inbox action; an empty string leaves it unbound. `answer` and
 * `jumpToAsk` are each one shortcut for all nine digits.
 */
export type InboxShortcuts = Readonly<Record<InboxShortcutId, string>>;

// ⌘E is a common thread.settle binding and the editor's inline code; 1Password takes ⌘\.
// ⌘⌥O and ⌘⌥F are free in T3's defaults, the composer's editor and the desktop menus; so are ⌘↑ and ⌘↓, which act only on a list, never in an ask.
export const DEFAULT_INBOX_SHORTCUTS: InboxShortcuts = {
  openInbox: "mod+alt+f",
  conversation: "mod+g",
  previous: "mod+shift+[",
  next: "mod+shift+]",
  answer: "1",
  // ⌘1–9 stay the sidebar's thread jumps from the Inbox too.
  jumpToAsk: "",
  back: "escape",
  listDown: "arrowdown",
  listUp: "arrowup",
  listTop: "mod+arrowup",
  listBottom: "mod+arrowdown",
  listOpen: "enter",
  openLastAnswer: "mod+alt+o",
  searchList: "mod+f",
  // Focus's own, bare letters like the answer digits: they act only outside a text field.
  reply: "r",
  later: "s",
  unfold: "e",
  undo: "z",
};

/** Whether a value can be the action's shortcut; a digit key takes any digit 1–9, kept as given. */
export function acceptsInboxShortcut(id: InboxShortcutId, value: string): boolean {
  const shortcut = parseKeybindingShortcut(value);
  if (shortcut === null) return false;
  return !isDigitId(id) || /^[1-9]$/.test(shortcut.key);
}

/** Open Ask 1–9's default before ⌘1–9 went back to the thread jumps. */
const OLD_JUMP_TO_ASK = "mod+1";

const isModDigit = (value: unknown) => {
  const shortcut = typeof value === "string" ? parseKeybindingShortcut(value) : null;
  return (
    shortcut !== null &&
    /^[1-9]$/.test(shortcut.key) &&
    shortcut.modKey &&
    !shortcut.metaKey &&
    !shortcut.ctrlKey &&
    !shortcut.altKey &&
    !shortcut.shiftKey
  );
};

/**
 * Settings saved while ⌘1–9 answered carry `quickAnswer`, the plain-digit answer key. Its value
 * (cleared included) becomes the answer key and the old ⌘-digit key opens asks, unless the old
 * answer key was customized: that chord keeps answering. A ⌘1 then loads unbound
 * (fromJumpToAskDefault), since these saves predate Top of List.
 */
function fromQuickAnswerSettings(
  record: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const { quickAnswer, answer, ...rest } = record;
  if (isModDigit(answer)) return { ...rest, answer: quickAnswer, jumpToAsk: answer };
  const custom =
    typeof answer === "string" && answer !== "" && acceptsInboxShortcut("answer", answer);
  return { ...rest, answer: custom ? answer : quickAnswer };
}

/**
 * Settings saves every key, the defaults included, so a `mod+1` saved before Top of List existed
 * is the old default carried along (or chosen and indistinguishable from it): it loads unbound.
 * Saved since, it is a choice and stays.
 */
function fromJumpToAskDefault(
  record: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return "listTop" in record || record.jumpToAsk !== OLD_JUMP_TO_ASK
    ? record
    : { ...record, jumpToAsk: "" };
}

/** Open Needs you's default until settings said which defaults they were saved with. */
const OLD_OPEN_INBOX = "mod+alt+shift+i";
/** Saved with the shortcuts, so an old default among them can be told from a later choice of it. */
export const INBOX_SHORTCUT_DEFAULTS = 2;

const sameShortcut = (value: unknown, other: string) => {
  const [a, b] = [value, other].map((text) =>
    typeof text === "string" ? parseKeybindingShortcut(text) : null,
  );
  return a != null && b != null && shortcutConflictKey(a) === shortcutConflictKey(b);
};

/**
 * The old key saved as a default, or none saved at all, takes the new one, and keeps to the old
 * where another action has that.
 */
function fromOpenInboxDefault(
  record: Readonly<Record<string, unknown>>,
  taken: ReadonlyArray<string>,
): Readonly<Record<string, unknown>> {
  const { openInbox, ...others } = record;
  if (openInbox !== undefined && !sameShortcut(openInbox, OLD_OPEN_INBOX)) return record;
  const next = DEFAULT_INBOX_SHORTCUTS.openInbox;
  const free = ![...Object.values(others), ...taken].some((value) => sameShortcut(value, next));
  return { ...others, openInbox: free ? next : OLD_OPEN_INBOX };
}

/**
 * Stored shortcuts that parse, else the default for that action; an empty string stays unbound.
 * `taken` are the fork's other saved shortcuts, which a new default never lands on.
 */
export function normalizeInboxShortcuts(
  raw: unknown,
  defaults?: unknown,
  taken: ReadonlyArray<string> = [],
): InboxShortcuts {
  const saved =
    typeof raw === "object" && raw !== null ? (raw as Readonly<Record<string, unknown>>) : {};
  const read = fromJumpToAskDefault(
    "quickAnswer" in saved ? fromQuickAnswerSettings(saved) : saved,
  );
  const record = defaults === INBOX_SHORTCUT_DEFAULTS ? read : fromOpenInboxDefault(read, taken);
  const pick = (id: InboxShortcutId) => {
    const value = record[id];
    if (value === "") return "";
    return typeof value === "string" && acceptsInboxShortcut(id, value)
      ? value
      : DEFAULT_INBOX_SHORTCUTS[id];
  };
  return Object.fromEntries(INBOX_SHORTCUT_IDS.map((id) => [id, pick(id)])) as InboxShortcuts;
}

/** The shortcut for an action; for a digit key, the one for `digit`. Null when unbound. */
export function inboxShortcut(
  shortcuts: InboxShortcuts,
  id: InboxShortcutId,
  digit = 1,
): KeybindingShortcut | null {
  const shortcut = parseKeybindingShortcut(shortcuts[id]);
  if (shortcut === null || !isDigitId(id)) return shortcut;
  return { ...shortcut, key: String(digit) };
}

const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/** Every chord an action answers to: nine for a digit key, else one, none while unbound. */
function inboxChords(shortcuts: InboxShortcuts, id: InboxShortcutId): KeybindingShortcut[] {
  if (!isDigitId(id)) {
    const shortcut = inboxShortcut(shortcuts, id);
    return shortcut === null ? [] : [shortcut];
  }
  return DIGITS.flatMap((digit) => inboxShortcut(shortcuts, id, digit) ?? []);
}

export function matchesInboxShortcut(
  event: ShortcutEventLike,
  shortcuts: InboxShortcuts,
  id: Exclude<InboxShortcutId, InboxDigitId>,
  platform: string,
): boolean {
  const shortcut = inboxShortcut(shortcuts, id);
  return shortcut !== null && matchesKeybindingShortcut(event, shortcut, platform);
}

/**
 * The digit (1–9) a key press picks for a digit key, or null. Numpad digits count as the digit,
 * but only while they type one: with Num Lock off the same keys are End, Down and the like.
 */
export function inboxDigitFromEvent(
  event: ShortcutEventLike,
  shortcuts: InboxShortcuts,
  platform: string,
  id: InboxDigitId,
): number | null {
  const code = event.code ?? "";
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(code)?.[1];
  if (digit === undefined) return null;
  const numpad = code.startsWith("Numpad");
  if (numpad && event.key !== digit) return null;
  const shortcut = inboxShortcut(shortcuts, id, Number(digit));
  if (shortcut === null) return null;
  // Copied field by field: a DOM KeyboardEvent keeps these on its prototype, which a spread drops.
  const keyEvent: ShortcutEventLike = numpad
    ? {
        key: digit,
        code,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
      }
    : event;
  return matchesKeybindingShortcut(keyEvent, shortcut, platform) ? Number(digit) : null;
}

/** Whether the answer key is a plain digit, which typing would otherwise send to the composer. */
export function inboxTakesBareDigits(shortcuts: InboxShortcuts): boolean {
  const shortcut = inboxShortcut(shortcuts, "answer");
  return shortcut !== null && !hasNonShiftModifier(shortcut) && !shortcut.shiftKey;
}

/**
 * Whether a pending provider question takes the answer key's chords for its own options, as
 * pendingQuestionShortcutDigit reads them: a bare digit, Option+digit, or Control+digit on macOS.
 */
export function questionTakesInboxAnswerKey(shortcuts: InboxShortcuts, platform: string): boolean {
  const shortcut = inboxShortcut(shortcuts, "answer");
  if (shortcut === null || shortcut.shiftKey) return false;
  const mac = isMacPlatform(platform);
  if (shortcut.metaKey || (shortcut.modKey && mac)) return false;
  const ctrl = shortcut.ctrlKey || (shortcut.modKey && !mac);
  return !ctrl || (mac && !shortcut.altKey);
}

/** What the Inbox key gate reads about the moment an action's key goes down. */
export interface InboxKeyContext {
  /** The Inbox surface the handler belongs to is the shown one, with no Settings over it. */
  readonly surfaceActive: boolean;
  /** A dialog, menu, popover, context menu, the command palette, model picker, stash drawer, a
   * keybinding recorder or a confirmation has the keyboard. */
  readonly inputOwned: boolean;
  readonly terminalFocused: boolean;
  /** Where focus is: the thread's composer editor, another text field, menu or listbox, or none. */
  readonly focus: "composer" | "field" | null;
  /** The thread's pending provider question takes this key for one of its options. */
  readonly questionKey: boolean;
}

/**
 * Whether an Inbox action may act on a key press its shortcut matched. Every Inbox key handler
 * asks before acting. Typing never answers or navigates: in the composer only a shortcut with a
 * modifier other than Shift acts, plus Escape back to the list; in any other field, menu or
 * listbox only such a shortcut acts, and Escape stays with the field.
 */
export function inboxKeyAllowed(
  id: InboxShortcutId,
  shortcut: KeybindingShortcut,
  context: InboxKeyContext,
): boolean {
  if (!context.surfaceActive || context.inputOwned || context.terminalFocused) return false;
  if (context.questionKey) return false;
  if (context.focus === null) return true;
  const escape = shortcut.key === "escape";
  if (hasNonShiftModifier(shortcut)) return !(escape && context.focus === "field");
  return context.focus === "composer" && id === "back" && escape;
}

const ARROW_GLYPHS: Readonly<Record<string, string>> = {
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
};

/** How hints show an action's key, as T3 shows its own; a digit key reads ⌘1–9. Null when unbound. */
export function inboxShortcutLabel(
  shortcuts: InboxShortcuts,
  id: InboxShortcutId,
  platform: string,
): string | null {
  const shortcut = inboxShortcut(shortcuts, id);
  if (shortcut === null) return null;
  const label = shortcutGlyphLabel(shortcut, platform);
  return isDigitId(id) ? `${label}–9` : label;
}

/** T3's shortcut label with arrows as glyphs, as the Board's own key hints show them. */
export function shortcutGlyphLabel(shortcut: KeybindingShortcut, platform: string): string {
  const arrow = ARROW_GLYPHS[shortcut.key];
  return formatShortcutLabel(shortcut, platform).replace(/(Up|Down|Left|Right)$/, (name) =>
    arrow === undefined ? name : arrow,
  );
}

/**
 * How hints show the digit chords the shown Inbox takes (an ask's answers, the Nth ask), so the
 * thread rows beside it don't advertise them as jumps.
 */
export function inboxDigitChordLabels(shortcuts: InboxShortcuts, platform: string): Set<string> {
  const labels = new Set<string>();
  for (const id of ["answer", "jumpToAsk"] as const) {
    for (let digit = 1; digit <= 9; digit += 1) {
      const shortcut = inboxShortcut(shortcuts, id, digit);
      if (shortcut !== null) labels.add(formatShortcutLabel(shortcut, platform));
    }
  }
  return labels;
}

/** The label for one answer's key, 3 for the third. */
export function inboxAnswerLabel(shortcuts: InboxShortcuts, digit: number, platform: string) {
  const shortcut = inboxShortcut(shortcuts, "answer", digit);
  return shortcut === null ? null : formatShortcutLabel(shortcut, platform);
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
function ariaKeyShortcut(shortcut: KeybindingShortcut, platform: string): string {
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
  const shortcut = inboxShortcut(shortcuts, id, digit);
  return shortcut === null ? undefined : ariaKeyShortcut(shortcut, platform);
}

/** Commands bound where the action yields: the digit keys leave an open model picker its own. */
const YIELDS_TO: Readonly<Record<InboxShortcutId, (command: string) => boolean>> = {
  openInbox: () => false,
  conversation: () => false,
  previous: () => false,
  next: () => false,
  answer: (command) => command.startsWith("modelPicker.jump."),
  jumpToAsk: (command) => command.startsWith("modelPicker.jump."),
  back: () => false,
  listDown: () => false,
  listUp: () => false,
  listTop: () => false,
  listBottom: () => false,
  listOpen: () => false,
  openLastAnswer: () => false,
  // A focused preview takes its keys in its own frame.
  searchList: (command) => command === "preview.find",
  reply: () => false,
  later: () => false,
  unfold: () => false,
  undo: () => false,
};

/** The app commands each action deliberately takes over while the Inbox is shown. */
const TAKES_OVER: Readonly<Record<InboxShortcutId, (command: string) => boolean>> = {
  openInbox: () => false,
  conversation: () => false,
  previous: (command) => command === "thread.previous" || command === "thread.next",
  next: (command) => command === "thread.previous" || command === "thread.next",
  answer: (command) => command.startsWith("thread.jump."),
  jumpToAsk: (command) => command.startsWith("thread.jump."),
  back: (command) => command === "thread.stop",
  listDown: () => false,
  listUp: () => false,
  listTop: () => false,
  listBottom: () => false,
  listOpen: () => false,
  openLastAnswer: () => false,
  searchList: (command) => command === "chat.find",
  reply: () => false,
  later: () => false,
  unfold: () => false,
  undo: () => false,
};

/**
 * A T3 keybinding as the Keybindings page lists it: `labels` are the chords it takes in effect
 * (its previews: shadowing and both send modes applied); `when: "false"` is an unassigned one.
 */
export interface AppKeybinding {
  readonly command: KeybindingCommand;
  readonly labels: ReadonlyArray<string>;
  readonly when: string;
}

/** A binding that acts only while a terminal has focus, where the Inbox's keys yield. */
const terminalOnly = (when: string) =>
  !when.includes("||") &&
  when
    .split("&&")
    .map((term) => term.trim())
    .includes("terminalFocus");

/** A fork shortcut outside T3's keybindings, by its label. */
export interface ForkShortcut {
  readonly label: string;
  readonly shortcuts: ReadonlyArray<KeybindingShortcut>;
}

/** The desktop app menu's Toggle Developer Tools (DesktopApplicationMenu), which no page sees. */
export const desktopDevToolsShortcut = (platform: string): KeybindingShortcut =>
  parseKeybindingShortcut(isMacPlatform(platform) ? "mod+alt+i" : "ctrl+shift+i")!;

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
  const chords = inboxChords(input.shortcuts, id);
  const own = keysOf(chords);
  if (own.size === 0) return { clashes: [], takesOver: [] };
  const ownLabels = new Set(chords.map((chord) => formatShortcutLabel(chord, platform)));
  const shares = (chords: ReadonlyArray<KeybindingShortcut>) =>
    [...keysOf(chords)].some((key) => own.has(key));

  const clashes: string[] = [];
  const takesOver: string[] = [];
  // Numbered families (thread.jump.1–9) by their prefix, with the digits that overlap.
  const families = new Map<string, { taken: boolean; digits: string[] }>();
  for (const binding of input.appKeybindings) {
    if (binding.when === "false" || terminalOnly(binding.when)) continue;
    if (YIELDS_TO[id](binding.command)) continue;
    if (!binding.labels.some((label) => ownLabels.has(label))) continue;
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
