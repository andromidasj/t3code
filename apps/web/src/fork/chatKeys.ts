import {
  isWorkspaceElementVisible,
  revealInScrollers,
  scrollingAncestors,
} from "~/lib/workspaceFocus";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";

import { inOpenInboxRow } from "./inboxRow";

/**
 * Whether a key pressed at `target` is meant for what `surface` asks in its chat: the chat has
 * the focus, or nothing does, and it shows. A hidden chat keeps its question mounted.
 */
export function isChatsKey(surface: HTMLElement | null, target: EventTarget | null): boolean {
  if (surface === null || !isWorkspaceElementVisible(surface)) return false;
  if (!isElementOfAnyWindow(target) || target === target.ownerDocument.body) return true;
  // Beside the Inbox's list, the open row is the question's too.
  if (inOpenInboxRow(target)) return true;
  return surface.closest("[data-chat-column]")?.contains(target) !== false;
}

/** No number key picks a choice past this one. */
export const MAX_CHOICE_DIGIT = 9;

/** Whether the whole of `choice` shows; of one taller than its list, that it fills the list. */
function showsWhole(choice: HTMLElement): boolean {
  if (!isWorkspaceElementVisible(choice)) return false;
  const row = choice.getBoundingClientRect();
  const root = choice.ownerDocument.documentElement;
  const boxes = scrollingAncestors(choice).map((scroller) => scroller.getBoundingClientRect());
  return [...boxes, new DOMRect(0, 0, root.clientWidth, root.clientHeight)].every((box) => {
    const inside = row.top >= box.top - 1 && row.bottom <= box.bottom + 1;
    return inside || (row.top <= box.top + 1 && row.bottom >= box.bottom - 1);
  });
}

/**
 * Whether a number key may pick a choice, given each place that shows it: only one on screen.
 * Otherwise the last of them is scrolled into view, so the user sees what the number stands for.
 */
export function numberPicks(...places: ReadonlyArray<HTMLElement | null | undefined>): boolean {
  const choices = places.filter((place) => place != null);
  if (choices.some(showsWhole)) return true;
  const last = choices.at(-1);
  if (last !== undefined) revealInScrollers(last);
  return false;
}
