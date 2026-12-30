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

import { askFilesItem } from "./askFiles";
import type { AskFileRevisions, AskPanelRow, AskPanelState, UnsentPick } from "./askPanel.logic";
import {
  askDraftMark,
  askPanelKey,
  dropUnsent,
  putAskDraft,
  readAskDraft,
  readAskDraftMark,
  readAskWords,
  writeAsk,
} from "./askPanelStore";
import {
  moveReplyAttachments,
  replyAttachmentsDraftId,
  saveReplyImages,
  splitPrompt,
} from "./inboxReply";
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
  /** The answer with the message in it; changed in any way since, it is the user's newer one. */
  readonly mark: string;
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
    [nameOf(key, version)]: {
      prompt: draft.prompt,
      files,
      mark: readAskDraftMark(key, version),
      before,
    },
  });
  return null;
}

/** Whether the answer is still as moving the message into it left it, so that can go back. */
export function useMovedMessage(
  key: string,
  row: AskPanelRow | undefined,
  state: AskPanelState,
  filesOf: AskFileRevisions,
): boolean {
  const moved = useMovedStore((all) => (row ? all[nameOf(key, row.version)] : undefined));
  if (row === undefined || moved === undefined) return false;
  return moved.mark === askDraftMark(state, row.version, filesOf(row.version));
}

/** Why the box can't take `count` files from the answer now; null when it can. */
const refusal = (ref: ScopedThreadRef, answer: ComposerThreadTarget, count: number) => {
  if (isTaking(ref) || isTaking(answer)) return REFUSED.adding;
  const full = countDraftAttachments(ref) + count > PROVIDER_SEND_TURN_MAX_ATTACHMENTS;
  return full ? REFUSED.full : null;
};

const addToBox = (ref: ScopedThreadRef, text: string) => {
  const { getComposerDraft, setPrompt } = useComposerDraftStore.getState();
  const parts = [getComposerDraft(ref)?.prompt ?? "", text];
  setPrompt(ref, parts.filter((part) => part.trim() !== "").join("\n\n"));
};

/** Puts an answer in words whose question ended in the box, with its files. */
export function moveUnsentToBox(ref: ScopedThreadRef, unsent: UnsentPick): string | null {
  const key = askPanelKey(ref);
  const item = askFilesItem(key, unsent.version);
  const refused = refusal(ref, replyAttachmentsDraftId(item), unsent.files);
  if (refused !== null) return refused;
  addToBox(ref, unsent.answer);
  moveReplyAttachments(item, ref);
  void saveReplyImages(ref);
  dropUnsent(key, unsent);
  return null;
}

/** Puts the moved message back in the box, behind anything written there since. */
export function moveMessageBack(ref: ScopedThreadRef, version: string): string | null {
  const key = askPanelKey(ref);
  const moved = useMovedStore.getState()[nameOf(key, version)];
  if (moved?.mark !== readAskDraftMark(key, version)) return null;
  const answer = replyAttachmentsDraftId(askFilesItem(key, version));
  const refused = refusal(ref, answer, moved.files.size);
  if (refused !== null) return refused;
  moveDraftAttachments(answer, ref, moved.files, { allowDuplicates: true });
  addToBox(ref, moved.prompt);
  void saveReplyImages(ref);
  putAskDraft(key, version, moved.before);
  useMovedStore.setState(({ [nameOf(key, version)]: _back, ...others }) => others, true);
  return null;
}
