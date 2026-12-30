import * as Predicate from "effect/Predicate";

import { isElementOfAnyWindow, isHTMLElementOfAnyWindow } from "~/lib/ownerWindow";

import { ACTING_COMMANDS, GIT_ACTION } from "./actingCommands";

/** Marks what answers, approves, sends or removes: a button, or a place whose every press may. */
const ACTS = "[data-acts]";

const acts = (target: EventTarget | null) =>
  isElementOfAnyWindow(target) && target.closest(ACTS) !== null;

/** Whether a held key writes at `target`: Space in any field, Enter only where it breaks lines. */
const writes = (target: EventTarget | null, key: string) =>
  isHTMLElementOfAnyWindow(target) &&
  (target.isContentEditable ||
    target.localName === "textarea" ||
    (target.localName === "input" && key === " "));

const drop = (event: Event) => {
  event.preventDefault();
  event.stopImmediatePropagation();
};

/** The click before, in whichever window it was: a press can open another one under the pointer. */
let last = { acted: false, detail: Infinity };
/** The mouse press under way, for a menu that clicks its item itself as the button comes up. */
let press = { detail: 0, dropped: false };
let held: {
  readonly target: EventTarget | null;
  readonly acted: boolean;
  /** It sent something from a field that still holds other text. */
  readonly sent?: boolean;
} | null = null;
/** What Send said it takes as the press or key now on it went down. */
let began: { readonly on: Element; readonly sends: string | undefined } | null = null;
/** What the event being handled may do; null outside a press. The next press can beat the timer. */
let live: "act" | "not marked" | "held key" | null = null;

const readSends = (target: EventTarget | null) => {
  const on = isElementOfAnyWindow(target) ? target.closest<HTMLElement>("[data-sends]") : null;
  return on && { on, sends: on.dataset.sends };
};

const handling = (state: typeof live) => {
  live = state;
  setTimeout(() => (live = null));
};

function onClick(event: MouseEvent) {
  const detail = event.detail || (event.isTrusted ? 0 : press.detail);
  // iPad Safari can drop a quick pair's first tap: the lone second then counts as a first.
  const second = press.dropped || (detail > 1 && detail > last.detail);
  const acted = acts(event.target);
  const now = readSends(event.target);
  // It would send something other than the button said as the press on it began.
  if (now !== null && began?.on === now.on && began.sends !== now.sends) {
    last = { acted, detail };
    drop(event);
    return;
  }
  if (second && (acted || last.acted)) {
    last = { ...last, detail };
    // The browser's own click for this press still comes, unless a script made the click alone.
    press.dropped = !event.isTrusted && press.detail > 0;
    drop(event);
    return;
  }
  if (detail > 0) last = { acted, detail };
  handling(acted ? "act" : "not marked");
}

function onKeyDown(event: KeyboardEvent) {
  if (!event.repeat) {
    live = null;
    began = readSends(event.target);
    held = { target: event.target, acted: acts(event.target) };
    return;
  }
  handling("held key");
  if (event.key !== "Enter" && event.key !== " ") return;
  // The focus moved under a held key, as into a menu or dialog it opened: it aims at nothing there.
  if (event.target !== held?.target) return drop(event);
  if (held.sent) return drop(event);
  if (writes(event.target, event.key)) return;
  if (held.acted || acts(event.target)) drop(event);
}

/**
 * One press acts once, and only as Send said when it began. It can bring something new under the
 * pointer or focus, so near `data-acts` a double-click's second click and a held key reach
 * nothing, and a held key reaches nothing anywhere once the focus has moved.
 */
export function watchPresses(view: Window): void {
  view.addEventListener("pointerdown", ({ target }) => (began = readSends(target)), true);
  view.addEventListener(
    "mousedown",
    ({ detail }) => {
      live = null;
      press = { detail, dropped: false };
    },
    true,
  );
  view.addEventListener(
    "mouseup",
    () => setTimeout(() => (press = { detail: 0, dropped: false })),
    true,
  );
  view.addEventListener("click", onClick, true);
  view.addEventListener("keydown", onKeyDown, true);
}

// Added as the app loads, so it hears a press before any of the app's own window listeners do.
if (typeof window !== "undefined") watchPresses(window);

/** The key under way sent something other than its field's text, and held down adds no lines to it. */
export function pressSent(): void {
  if (held !== null) held = { ...held, sent: true };
}

const deletesOnlyUnused = (value: unknown) =>
  Predicate.hasProperty(value, "input") &&
  Predicate.hasProperty(value.input, "onlyIfUnused") &&
  value.input.onlyIfUnused === true;

/**
 * Fails where a button without the mark, or a held key, runs a command that acts. Closing a tab
 * asks to delete its thread only if nothing was ever written there, so that may repeat.
 */
export function checkActingPress(label: string, value?: unknown): void {
  if (live !== "not marked" && live !== "held key") return;
  if (!ACTING_COMMANDS.has(label) && !label.startsWith(GIT_ACTION)) return;
  if (deletesOnlyUnused(value)) return;
  const message = `${label} ran from a ${live === "held key" ? "held key" : "button without data-acts"}`;
  if (import.meta.env.DEV) throw new Error(message);
  console.error(message);
}
