/** How far apart macOS lets the two clicks of a double-click be, unless changed. */
const SECOND_PRESS_MS = 500;

/**
 * Called as the Inbox opens the next ask: for a moment, a double-click's second click, Enter or a
 * digit reaches nothing. It was meant for the ask just answered, and would answer the next one or
 * send its saved draft.
 */
export function dropSecondPress(): void {
  const drop = (event: MouseEvent | KeyboardEvent) => {
    const second =
      event instanceof KeyboardEvent
        ? event.key === "Enter" || /^(?:Digit|Numpad)\d$/.test(event.code)
        : event.detail > 1;
    if (!second) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener("click", drop, true);
  window.addEventListener("keydown", drop, true);
  window.setTimeout(() => {
    window.removeEventListener("click", drop, true);
    window.removeEventListener("keydown", drop, true);
  }, SECOND_PRESS_MS);
}
