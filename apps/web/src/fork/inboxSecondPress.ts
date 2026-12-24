/** How far apart macOS lets the two clicks of a double-click be, unless changed. */
const SECOND_PRESS_MS = 500;

const MODIFIERS = new Set(["Alt", "Control", "Meta", "Shift"]);
/** The keys that answer a row or press its focused button. */
const ANSWER_KEY = /^(?:Enter|NumpadEnter|Space|(?:Digit|Numpad)\d)$/;

/** The key pressed last, or null when it answers nothing or the pointer was pressed since. */
let lastKey: string | null = null;
let dropUntil = 0;

const drop = (event: Event) => {
  event.preventDefault();
  event.stopImmediatePropagation();
};

// Added as the app loads, so it hears a press before the chat's own window shortcuts do.
if (typeof window !== "undefined") {
  window.addEventListener(
    "keydown",
    (event) => {
      if (MODIFIERS.has(event.key)) return;
      if (event.code === lastKey && performance.now() < dropUntil) return drop(event);
      lastKey = ANSWER_KEY.test(event.code) ? event.code : null;
      dropUntil = 0;
    },
    true,
  );
  window.addEventListener("pointerdown", () => (lastKey = null), true);
  window.addEventListener(
    "click",
    (event) => {
      if (event.detail > 1 && performance.now() < dropUntil) drop(event);
    },
    true,
  );
}

/**
 * Called as the Inbox opens the next row: for a moment, a double-click's second click, or the same
 * key pressed again, reaches nothing. It was meant for the row just answered, and would answer the
 * next one or send its saved draft. Any other key is meant for the new row, and ends the moment.
 */
export function dropSecondPress(): void {
  dropUntil = performance.now() + SECOND_PRESS_MS;
}
