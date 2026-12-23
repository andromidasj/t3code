import type { ScopedThreadRef } from "@t3tools/contracts";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";

import {
  composerDraftHasNonPromptContent,
  queuedRunEditDraftId,
  useComposerDraftStore,
  type DraftId,
} from "~/composerDraftStore";

import { appendBoardReplyDraft, takeBoardReplyDraft } from "./BoardItemAnswer";

/** The draft an ask's composer writes over `threadRef`, apart from the thread's own. */
export const inboxAskDraftId = (threadRef: ScopedThreadRef, itemKey: string): DraftId =>
  queuedRunEditDraftId(threadRef, `inbox:${itemKey}`);

/**
 * Carries what was typed on an ask to where its answers now go: a thread's composer, or (null)
 * the reply field of an ask that starts a new thread. That field takes only text, so attachments
 * stay in the thread's draft; true when some did.
 */
export function moveInboxAskDraft(
  itemKey: string,
  from: ScopedThreadRef | null,
  to: ScopedThreadRef | null,
): boolean {
  const store = useComposerDraftStore.getState();
  if (from !== null && to !== null) {
    store.moveComposerContent(inboxAskDraftId(from, itemKey), inboxAskDraftId(to, itemKey));
    return false;
  }
  if (from !== null) {
    const source = inboxAskDraftId(from, itemKey);
    const draft = store.getComposerDraft(source);
    if (draft === null) return false;
    // A chip reads as its label in the field; the chip itself stays with its attachment.
    const chips: string[] = [];
    const text = replaceComposerContextReferences(draft.prompt, (reference) => {
      chips.push(reference.source);
      return reference.kind === "image" ? "" : reference.label;
    }).trim();
    if (text !== "") {
      appendBoardReplyDraft(itemKey, text);
      store.setPrompt(source, chips.join(" "));
    }
    return composerDraftHasNonPromptContent(draft);
  }
  if (to !== null) {
    const reply = takeBoardReplyDraft(itemKey);
    if (reply === "") return false;
    const target = inboxAskDraftId(to, itemKey);
    const prompt = store.getComposerDraft(target)?.prompt.trimEnd() ?? "";
    store.setPrompt(target, prompt === "" ? reply : `${prompt} ${reply}`);
  }
  return false;
}
