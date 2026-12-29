// No imports: the app's own composer reads this, and the Inbox's modules import the composer.

export const INBOX_LIST = "[data-inbox-list]";
/** The row of what the Split layout has open. */
export const OPEN_INBOX_ROW = '[data-inbox-row][aria-current="true"]';

/**
 * Whether `target` is in a list row, its buttons included, other than the open one's: beside its
 * list, what is open leaves the answer digits alone there.
 */
export function inAnotherInboxRow(target: EventTarget | null): boolean {
  // Front desk opens rows in place, with their details beside the list item, and several at once.
  const open = target instanceof Element ? target.closest("[data-desk-row]") : null;
  if (open !== null) return !open.hasAttribute("data-desk-open");
  const row = target instanceof Element ? target.closest(`${INBOX_LIST} [role="listitem"]`) : null;
  return row !== null && row.querySelector(OPEN_INBOX_ROW) === null;
}
