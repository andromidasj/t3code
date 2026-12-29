import {
  cancelPreparingComposerImages,
  getPreparingComposerImages,
  usePreparingComposerImageStore,
} from "~/components/chat/preparingComposerImages";
import { composerTargetKey, useComposerDraftStore } from "~/composerDraftStore";
import { releaseDraftAttachments } from "~/lib/attachmentUploadQueue";

import { replyAttachmentsDraftId } from "./inboxReply";
import { MEMORY_DRAFT_ITEM } from "./memoryDrafts";

/** Names the field for words of one ask as asked, in one thread, to the reply field's code. */
export const askFilesItem = (key: string, version: string) =>
  `${MEMORY_DRAFT_ITEM}${key}:${version}`;

export interface AskFile {
  readonly id: string;
  readonly name: string;
}

/** The files attached to an ask's words, those still being prepared too. */
export function readAskFiles(key: string, version: string): readonly AskFile[] {
  const draftId = replyAttachmentsDraftId(askFilesItem(key, version));
  const draft = useComposerDraftStore.getState().getComposerDraft(draftId);
  const preparing = getPreparingComposerImages(composerTargetKey(draftId));
  return [
    ...(draft?.images ?? []),
    ...preparing.filter(({ hidden }) => !hidden),
    ...(draft?.files ?? []),
  ].map(({ id, name }) => ({ id, name }));
}

/** Lets go of them, once they went out or the user drops them. */
export function dropAskFiles(key: string, version: string): void {
  const draftId = replyAttachmentsDraftId(askFilesItem(key, version));
  cancelPreparingComposerImages(composerTargetKey(draftId));
  const { getComposerDraft, removeFile, removeImage } = useComposerDraftStore.getState();
  const draft = getComposerDraft(draftId);
  if (!draft) return;
  releaseDraftAttachments([...draft.images, ...draft.files]);
  for (const { id } of draft.images) removeImage(draftId, id);
  for (const { id } of draft.files) removeFile(draftId, id);
}

/** How many files each of the asks holds, again whenever one comes or goes. */
export function useAskFileCount(key: string, versions: readonly string[]) {
  const targets = versions.map((version) =>
    composerTargetKey(replyAttachmentsDraftId(askFilesItem(key, version))),
  );
  // As text, so typing in any composer, which changes the store too, renders nothing here.
  const drafted = useComposerDraftStore(({ draftsByThreadKey }) =>
    targets
      .map((target) => {
        const draft = draftsByThreadKey[target];
        return draft === undefined ? 0 : draft.images.length + draft.files.length;
      })
      .join(),
  );
  const preparing = usePreparingComposerImageStore(({ byTargetKey }) =>
    targets
      .map((target) => byTargetKey[target]?.filter((image) => !image.hidden).length ?? 0)
      .join(),
  );
  return (version: string): number => {
    const at = versions.indexOf(version);
    return at < 0 ? 0 : Number(drafted.split(",")[at]) + Number(preparing.split(",")[at]);
  };
}
