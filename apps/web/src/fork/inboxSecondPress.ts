/** How far apart macOS lets the two clicks of a double-click be, unless changed. */
const SECOND_PRESS_MS = 500;

const MODIFIERS = new Set(["Alt", "Control", "Meta", "Shift"]);

/** The key pressed last, or null once the pointer was. */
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
      const key = event.code || null;
      if (key !== null && key === lastKey && performance.now() < dropUntil) return drop(event);
      lastKey = key;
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
