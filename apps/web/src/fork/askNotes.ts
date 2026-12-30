import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useSyncExternalStore } from "react";
import { create } from "zustand";

import { cloneComposerImageForRetry } from "~/components/ChatView.logic";
import {
  composerDraftHasUserContent,
  composerTargetKey,
  type DraftId,
  queuedRunEditDraftId,
  useComposerDraftStore,
} from "~/composerDraftStore";

import { boxInUse } from "./askFromMessage";
import { askPanelKey } from "./askPanelStore";
import { saveReplyImages, splitPrompt } from "./inboxReply";
import type { ThreadAskCache } from "./threadAskCache";
import { threadAskCache, useSendingAsksStore } from "./threadAskStore";
import { isReadBy } from "./threadAsks.logic";

const ITEM = "ask-note:";

/** A draft of the thread's own, so it holds all its message box can, and is saved as that is. */
const draftIdOf = (ref: ScopedThreadRef, messageId: string) =>
  queuedRunEditDraftId(ref, ITEM + messageId);

interface Note {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly messageId: string;
  readonly draftId: DraftId;
}

type Drafts = ReturnType<typeof useComposerDraftStore.getState>["draftsByThreadKey"];

const readNotes = (drafts: Drafts = useComposerDraftStore.getState().draftsByThreadKey) =>
  Object.keys(drafts).flatMap((name): readonly Note[] => {
    const at = name.lastIndexOf(":");
    if (!name.slice(at + 1).startsWith(encodeURIComponent(ITEM))) return [];
    const ref = parseScopedThreadKey(name.slice(name.indexOf(":") + 1, at));
    if (ref === null) return [];
    const messageId = decodeURIComponent(name.slice(at + 1)).slice(ITEM.length);
    const draftId = draftIdOf(ref, messageId);
    return composerTargetKey(draftId) === name
      ? [{ key: askPanelKey(ref), ref, messageId, draftId }]
      : [];
  });

/**
 * What is known of each message: the conversation has it, or it is back and waits for the user to
 * put it in the box. Without either, only a read of the conversation can tell.
 */
const useNoteStatus = create<Readonly<Record<string, "there" | "back">>>(() => ({}));
const setStatus = (messageId: string, status: "there" | "back") => {
  if (useNoteStatus.getState()[messageId] !== status) {
    useNoteStatus.setState({ [messageId]: status });
  }
};

function patchDraft(target: string, change: (draft: Drafts[string]) => Drafts[string]): void {
  const draft = useComposerDraftStore.getState().draftsByThreadKey[target];
  if (draft === undefined) return;
  useComposerDraftStore.setState(({ draftsByThreadKey }) => ({
    draftsByThreadKey: { ...draftsByThreadKey, [target]: change(draft) },
  }));
}

/** The uploads its files are stamped with went with the message, so another send makes its own. */
const dropUploads = ({ draftId }: Pick<Note, "draftId">): void =>
  patchDraft(composerTargetKey(draftId), (draft) => ({
    ...draft,
    files: draft.files.map(
      ({ uploadedAttachmentId: _, uploadEnvironmentId: _on, ...file }) => file,
    ),
  }));

/**
 * Sets the message box's content aside as `messageId` before that goes out with the thread's
 * answers. This is its one copy until the bot has read the message, over a reload too.
 */
export function setNoteAside(ref: ScopedThreadRef, messageId: string, text: string): void {
  const store = useComposerDraftStore.getState();
  const draftId = draftIdOf(ref, messageId);
  store.moveComposerContent(ref, draftId);
  store.setPrompt(draftId, text);
  // Ends what the box's editor kept of it; what it held has moved.
  store.clearComposerContent(ref);
  void saveReplyImages(draftId);
}

/** Moves the message back to its thread's box, only while that is empty; false when it isn't. */
export function putNoteInBox(ref: ScopedThreadRef, messageId: string): boolean {
  if (boxInUse(ref)) return false;
  useComposerDraftStore.getState().moveComposerContent(draftIdOf(ref, messageId), ref);
  // The row that showed the message on its way let go of its previews.
  patchDraft(composerTargetKey(ref), (draft) => ({
    ...draft,
    images: draft.images.map(cloneComposerImageForRetry),
  }));
  void saveReplyImages(ref);
  return true;
}

/**
 * Gives back a message that didn't go out, or was taken back; false when something else is in the
 * box. It then waits beside the panel: what the user writes now never mixes with it.
 */
export function giveNoteBack(ref: ScopedThreadRef, messageId: string): boolean {
  if (useNoteStatus.getState()[messageId] === "back") return false;
  if (putNoteInBox(ref, messageId)) return true;
  setStatus(messageId, "back");
  return false;
}

export function discardNote(ref: ScopedThreadRef, messageId: string): void {
  const draftId = draftIdOf(ref, messageId);
  const store = useComposerDraftStore.getState();
  for (const { previewUrl } of store.getComposerDraft(draftId)?.images ?? []) {
    if (previewUrl.startsWith("blob:")) URL.revokeObjectURL(previewUrl);
  }
  store.clearComposerContent(draftId);
}

const looking = new Set<string>();

function settle(note: Note, cache: Pick<ThreadAskCache, "log" | "readNow">): void {
  const { key, ref, messageId } = note;
  const log = cache.log(key);
  if (log === null) return;
  const status = useNoteStatus.getState()[messageId];
  if (log.some((entry) => entry.messageId === messageId)) {
    if (status !== "there") {
      setStatus(messageId, "there");
      dropUploads(note);
    }
    if (isReadBy(log, messageId)) discardNote(ref, messageId);
  } else if (status !== undefined) {
    giveNoteBack(ref, messageId);
  } else if (useSendingAsksStore.getState()[key] === undefined && !looking.has(messageId)) {
    // What was last read may be older than the message, as after a reload.
    looking.add(messageId);
    void cache
      .readNow(ref)
      .then(() => {
        const read = cache.log(key);
        if (read === null || readNotes().every((other) => other.messageId !== messageId)) return;
        if (read.some((entry) => entry.messageId === messageId)) settle(note, cache);
        else giveNoteBack(ref, messageId);
      })
      .catch(() => undefined)
      .finally(() => looking.delete(messageId));
  }
}

/** Lets go of each message its bot has read, and gives back each that isn't in its conversation. */
export const settleAskNotes = (cache: Parameters<typeof settle>[1] = threadAskCache): void => {
  for (const note of readNotes()) settle(note, cache);
};
threadAskCache.subscribe(() => settleAskNotes());
useSendingAsksStore.subscribe(() => settleAskNotes());

const isUnsure = (key: string, messageId: string) =>
  useNoteStatus.getState()[messageId] === undefined &&
  useSendingAsksStore.getState()[key] === undefined &&
  threadAskCache.log(key)?.some((entry) => entry.messageId === messageId) !== true;

/** Whether it isn't known yet if the thread's last message with answers arrived; looks again. */
export function hasUnsureNote(ref: ScopedThreadRef): boolean {
  const key = askPanelKey(ref);
  const unsure = readNotes().some((note) => note.key === key && isUnsure(key, note.messageId));
  if (unsure) settleAskNotes();
  return unsure;
}

export interface WaitingNote {
  readonly messageId: string;
  readonly text: string;
  readonly files: number;
  /** It didn't go out. Otherwise whether it arrived isn't known yet. */
  readonly back: boolean;
}

/** The thread's messages that are neither in its conversation nor in its box. */
export function useWaitingNotes(key: string, sending: boolean): readonly WaitingNote[] {
  const status = useNoteStatus();
  const readLog = () => threadAskCache.log(key);
  const log = useSyncExternalStore(threadAskCache.subscribe, readLog, readLog);
  // As text, so typing in any composer, which changes the store too, renders nothing here.
  const held = useComposerDraftStore(({ draftsByThreadKey }) =>
    JSON.stringify(
      readNotes(draftsByThreadKey).flatMap((note) => {
        const draft = draftsByThreadKey[composerTargetKey(note.draftId)];
        if (note.key !== key || !draft || !composerDraftHasUserContent(draft)) return [];
        const files = draft.images.length + draft.files.length;
        return [{ messageId: note.messageId, text: splitPrompt(draft.prompt).text, files }];
      }),
    ),
  );
  return (JSON.parse(held) as readonly Omit<WaitingNote, "back">[]).flatMap(
    (note): WaitingNote[] => {
      const known = status[note.messageId];
      if (known === "back") return [{ ...note, back: true }];
      const there = log?.some((entry) => entry.messageId === note.messageId) === true;
      return known === "there" || there || sending ? [] : [{ ...note, back: false }];
    },
  );
}
