import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg } from "gt-react";
import { create } from "zustand";

import { pendingDraftWork } from "~/components/chat/pendingDraftWork";
import { countPreparingComposerImages } from "~/components/chat/preparingComposerImages";
import { countDraftAttachments, moveDraftAttachments } from "~/questionAttachments";
import {
  composerDraftHasUserContent,
  composerTargetKey,
  type ComposerThreadTarget,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { hasActiveVoiceInput } from "~/speech/voiceInputSession";

import { askFilesItem, readAskFiles } from "./askFiles";
import type { AskPanelRow } from "./askPanel.logic";
import { askPanelKey, putAskDraft, readAskDraft, readAskWords, writeAsk } from "./askPanelStore";
import { replyAttachmentsDraftId, saveReplyImages, splitPrompt } from "./inboxReply";
import type { ThreadAsk } from "./threadAsks.logic";

const REFUSED = {
  adding: msg("Wait until your message's files and dictation are done, then move it."),
  chips: msg("Your message has a chip an answer can't hold. Remove it, or send it as a message."),
  full: msg("There's no room for all of the files. Nothing was moved."),
};

/** The message box's words and files, moved to answer an ask, while that can be taken back. */
interface Moved {
  readonly prompt: string;
  readonly files: ReadonlySet<string>;
  /** The ask's words with the message in them; changed since, the two can't be told apart. */
  readonly words: string;
  readonly before: ReturnType<typeof readAskDraft>;
}

const useMovedStore = create<Readonly<Record<string, Moved>>>(() => ({}));

const nameOf = (key: string, version: string) => `${key}\n${version}`;

/** Something is on its way into the draft that a move now would leave behind. */
const isTaking = (target: ComposerThreadTarget) => {
  const name = composerTargetKey(target);
  return (
    countPreparingComposerImages(name) > 0 ||
    pendingDraftWork.has(name) ||
    hasActiveVoiceInput(name)
  );
};

/** Whether the message box holds something, or something is on its way into it. */
export const boxInUse = (ref: ScopedThreadRef): boolean =>
  composerDraftHasUserContent(useComposerDraftStore.getState().getComposerDraft(ref)) ||
  isTaking(ref);

/** Moves the message box's words and files into the answer to `ask`; says why when it can't. */
export function moveMessageToAsk(
  ref: ScopedThreadRef,
  ask: ThreadAsk,
  version: string,
): string | null {
  const key = askPanelKey(ref);
  const answer = replyAttachmentsDraftId(askFilesItem(key, version));
  const draft = useComposerDraftStore.getState().getComposerDraft(ref);
  if (draft === null) return null;
  if (isTaking(ref) || isTaking(answer)) return REFUSED.adding;
  const others = [
    draft.terminalContexts,
    draft.previewAnnotations,
    draft.reviewComments,
    draft.threadContexts,
    draft.environmentContexts,
  ];
  if (draft.replyTo !== null || others.some((held) => held.length > 0)) return REFUSED.chips;
  if (
    countDraftAttachments(ref) + countDraftAttachments(answer) >
    PROVIDER_SEND_TURN_MAX_ATTACHMENTS
  )
    return REFUSED.full;
  const before = readAskDraft(key, version);
  const words = [readAskWords(key, version).trim(), splitPrompt(draft.prompt).text]
    .filter(Boolean)
    .join("\n\n");
  const files = new Set([...draft.images, ...draft.files].map(({ id }) => id));
  moveDraftAttachments(ref, answer, files, { allowDuplicates: true });
  useComposerDraftStore.getState().setPrompt(ref, "");
  writeAsk(key, ask, words);
  void saveReplyImages(answer);
  useMovedStore.setState({
    [nameOf(key, version)]: { prompt: draft.prompt, files, words, before },
  });
  return null;
}

/** Whether the message moved to answer the ask is still there whole, so it can go back. */
export function useMovedMessage(key: string, row: AskPanelRow | undefined): boolean {
  const moved = useMovedStore((all) => (row ? all[nameOf(key, row.version)] : undefined));
  return (
    row !== undefined &&
    moved !== undefined &&
    row.writing &&
    row.words === moved.words &&
    isWhole(key, row, moved)
  );
}

const isWhole = (key: string, { version }: Pick<AskPanelRow, "version">, { files }: Moved) => {
  const held = new Set(readAskFiles(key, version).map(({ id }) => id));
  return [...files].every((id) => held.has(id));
};

/** Puts the moved message back in the box, behind anything written there since. */
export function moveMessageBack(ref: ScopedThreadRef, version: string): string | null {
  const key = askPanelKey(ref);
  const moved = useMovedStore.getState()[nameOf(key, version)];
  if (moved === undefined || !isWhole(key, { version }, moved)) return null;
  const answer = replyAttachmentsDraftId(askFilesItem(key, version));
  if (isTaking(ref) || isTaking(answer)) return REFUSED.adding;
  if (countDraftAttachments(ref) + moved.files.size > PROVIDER_SEND_TURN_MAX_ATTACHMENTS)
    return REFUSED.full;
  const store = useComposerDraftStore.getState();
  const typed = store.getComposerDraft(ref)?.prompt ?? "";
  moveDraftAttachments(answer, ref, moved.files, { allowDuplicates: true });
  store.setPrompt(ref, typed.trim() === "" ? moved.prompt : `${typed}\n\n${moved.prompt}`);
  void saveReplyImages(ref);
  putAskDraft(key, version, moved.before);
  useMovedStore.setState(({ [nameOf(key, version)]: _back, ...others }) => others, true);
  return null;
}
