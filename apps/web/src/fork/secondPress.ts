/** How far apart two presses of a key still count as one press made twice. */
const SECOND_PRESS_MS = 500;

const MODIFIERS = new Set(["Alt", "Control", "Meta", "Shift"]);
/** The keys that answer a row or press its focused button. */
const ANSWER_KEY = /^(?:Enter|NumpadEnter|Space|(?:Digit|Numpad)\d)$/;

/** The key pressed last, or null when it answers nothing or the pointer was pressed since. */
let lastKey: string | null = null;
let dropUntil = 0;

// Added as the app loads, so it hears a press before the chat's own window shortcuts do.
if (typeof window !== "undefined") {
  window.addEventListener(
    "keydown",
    (event) => {
      if (MODIFIERS.has(event.key)) return;
      if (event.code === lastKey && performance.now() < dropUntil) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      lastKey = ANSWER_KEY.test(event.code) ? event.code : null;
      dropUntil = 0;
    },
    true,
  );
  window.addEventListener("pointerdown", () => (lastKey = null), true);
}

/**
 * Called as the status pill shows the next request: for a moment, the same key pressed again reaches
 * nothing. It was meant for the row just answered, and would answer the next one or send its saved
 * draft. Any other key is meant for the new row, and ends the moment. Clicks: see pressOnce.
 */
export function dropSecondPress(): void {
  dropUntil = performance.now() + SECOND_PRESS_MS;
}
