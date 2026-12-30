import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { restoreComposerDraft } from "~/components/chat/chatViewSend";
import type { ComposerSendSnapshot } from "~/components/ChatView.logic";
import { composerTargetKey, type DraftId, useComposerDraftStore } from "~/composerDraftStore";

import { askPanelKey } from "./askPanelStore";
import { onEnvironmentRemoved } from "./environmentRemoved";
import { replyAttachmentsDraftId, saveReplyImages } from "./inboxReply";
import type { ThreadAskCache } from "./threadAskCache";
import { threadAskCache, useSendingAsksStore } from "./threadAskStore";
import { isReadBy } from "./threadAsks.logic";

const ITEM = "thread-ask-note:";
const DRAFTS = composerTargetKey(replyAttachmentsDraftId(ITEM));

const draftIdOf = (key: string, messageId: string) =>
  replyAttachmentsDraftId(`${ITEM}${key}:${messageId}`);

interface Note {
  readonly key: string;
  readonly messageId: string;
  readonly draftId: DraftId;
}

const readNotes = (): readonly Note[] =>
  Object.keys(useComposerDraftStore.getState().draftsByThreadKey).flatMap((name) => {
    if (!name.startsWith(DRAFTS)) return [];
    const item = decodeURIComponent(name.slice(DRAFTS.length));
    const at = item.lastIndexOf(":");
    const [key, messageId] = [item.slice(0, at), item.slice(at + 1)];
    return [{ key, messageId, draftId: draftIdOf(key, messageId) }];
  });

function forget({ draftId }: Note): void {
  const store = useComposerDraftStore.getState();
  for (const { previewUrl } of store.getComposerDraft(draftId)?.images ?? []) {
    if (previewUrl.startsWith("blob:")) URL.revokeObjectURL(previewUrl);
  }
  store.clearComposerContent(draftId);
}

/** Puts the message back in its thread's box, behind anything written there since. */
function bringBack(ref: ScopedThreadRef, note: Note): void {
  const draft = useComposerDraftStore.getState().getComposerDraft(note.draftId);
  if (draft === null) return;
  restoreComposerDraft(ref, { ...draft, draftText: draft.prompt });
  void saveReplyImages(ref);
  forget(note);
}

/** In the conversation once: gone from it since, the message was taken back. */
const arrived = new Set<string>();
const looking = new Set<string>();

function settle(note: Note, cache: Pick<ThreadAskCache, "log" | "readNow">): void {
  const { key, messageId } = note;
  const ref = parseScopedThreadKey(key);
  const log = cache.log(key);
  if (ref === null || log === null) return;
  if (log.some((entry) => entry.messageId === messageId)) {
    arrived.add(messageId);
    if (isReadBy(log, messageId)) forget(note);
  } else if (arrived.has(messageId)) {
    bringBack(ref, note);
  } else if (useSendingAsksStore.getState()[key] === undefined && !looking.has(messageId)) {
    // What was last read may be older than the message, as after a reload.
    looking.add(messageId);
    void cache
      .readNow(ref)
      .then(() => {
        arrived.add(messageId);
        const kept = useComposerDraftStore.getState().getComposerDraft(note.draftId);
        if (kept !== null) settle(note, cache);
      })
      .catch(() => undefined)
      .finally(() => looking.delete(messageId));
  }
}

/** Lets go of each message its bot has read, and gives back each that was taken back. */
export const settleAskNotes = (cache: Parameters<typeof settle>[1] = threadAskCache): void => {
  for (const note of readNotes()) settle(note, cache);
};
threadAskCache.subscribe(() => settleAskNotes());
useSendingAsksStore.subscribe(() => settleAskNotes());

onEnvironmentRemoved((environmentId) => {
  for (const note of readNotes()) if (note.key.startsWith(`${environmentId}:`)) forget(note);
});

/**
 * Keeps the message that went out with answers until its bot has read it: taken back before, it
 * returns to the message box as the answers return to the panel.
 */
export function keepAskNote(
  ref: ScopedThreadRef,
  messageId: string,
  snapshot: ComposerSendSnapshot,
): void {
  const draftId = draftIdOf(askPanelKey(ref), messageId);
  // The upload a file is stamped with went with the message, so another send uploads it anew.
  const files = snapshot.files.map(
    ({ uploadedAttachmentId: _, uploadEnvironmentId: _on, ...file }) => file,
  );
  restoreComposerDraft(draftId, { ...snapshot, files });
  void saveReplyImages(draftId);
}
