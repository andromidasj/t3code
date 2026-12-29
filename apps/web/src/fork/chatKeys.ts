import { isWorkspaceElementVisible } from "~/lib/workspaceFocus";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";

import { inAnotherInboxRow, INBOX_LIST } from "./inboxRow";

/**
 * Whether a key pressed at `target` is meant for what `surface` asks in its chat: the chat has
 * the focus, or nothing does, and it shows. A hidden chat keeps its question mounted.
 */
export function isChatsKey(surface: HTMLElement | null, target: EventTarget | null): boolean {
  if (surface === null || !isWorkspaceElementVisible(surface)) return false;
  if (!isElementOfAnyWindow(target) || target === target.ownerDocument.body) return true;
  // Beside the Inbox's list, the open row is the question's too.
  if (target.closest(INBOX_LIST) !== null && !inAnotherInboxRow(target)) return true;
  return surface.closest("[data-chat-column]")?.contains(target) !== false;
}
