// No imports: the app's own composer reads this, and the Inbox's modules import the composer.

export const INBOX_LIST = "[data-inbox-list]";
/** The row of what the Split layout has open. */
export const OPEN_INBOX_ROW = '[data-inbox-row][aria-current="true"]';

const listRow = (target: EventTarget | null): Element | null =>
  target instanceof Element ? target.closest(`${INBOX_LIST} [role="listitem"]`) : null;

/**
 * Whether `target` is in a list row, its buttons included, other than the open one's: beside its
 * list, what is open leaves the answer digits alone there.
 */
export function inAnotherInboxRow(target: EventTarget | null): boolean {
  const row = listRow(target);
  return row !== null && row.querySelector(OPEN_INBOX_ROW) === null;
}

/** Whether `target` is in the open one's row, its buttons included. */
export const inOpenInboxRow = (target: EventTarget | null): boolean =>
  listRow(target)?.querySelector(OPEN_INBOX_ROW) != null;
