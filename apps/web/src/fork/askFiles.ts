import {
  cancelPreparingComposerImages,
  getPreparingComposerImages,
  usePreparingComposerImageStore,
} from "~/components/chat/preparingComposerImages";
import { composerTargetKey, useComposerDraftStore } from "~/composerDraftStore";
import { releaseDraftAttachments } from "~/lib/attachmentUploadQueue";

import { replyAttachmentsDraftId } from "./inboxReply";

/** Names the field for words of one ask as asked, in one thread, to the reply field's code. */
export const askFilesItem = (key: string, version: string) => `thread-ask:${key}:${version}`;

export interface AskFile {
  readonly id: string;
  readonly name: string;
  /** Changes with its content, as an image edited in place keeps its id, but not over a reload. */
  readonly revision: string;
}

const revisionOf = (file: { readonly id: string; readonly sizeBytes?: number }) =>
  file.sizeBytes === undefined ? file.id : `${file.id}:${file.sizeBytes}`;

/** The files attached to an ask's words, those still being prepared too. */
export function readAskFiles(key: string, version: string): readonly AskFile[] {
  const draftId = replyAttachmentsDraftId(askFilesItem(key, version));
  const draft = useComposerDraftStore.getState().getComposerDraft(draftId);
  const preparing = getPreparingComposerImages(composerTargetKey(draftId));
  return [
    ...(draft?.images ?? []),
    ...preparing.filter(({ hidden }) => !hidden),
    ...(draft?.files ?? []),
  ].map((file) => ({ id: file.id, name: file.name, revision: revisionOf(file) }));
}

/** Lets go of their uploads once those went out; the files stay for an answer that comes back. */
export function releaseAskFiles(key: string, version: string): void {
  const target = composerTargetKey(replyAttachmentsDraftId(askFilesItem(key, version)));
  const draft = useComposerDraftStore.getState().draftsByThreadKey[target];
  if (draft === undefined) return;
  releaseDraftAttachments([...draft.images, ...draft.files]);
  // The upload a file is stamped with went with the message, so another send uploads it anew.
  const files = draft.files.map(
    ({ uploadedAttachmentId: _, uploadEnvironmentId: _on, ...file }) => file,
  );
  useComposerDraftStore.setState(({ draftsByThreadKey }) => ({
    draftsByThreadKey: { ...draftsByThreadKey, [target]: { ...draft, files } },
  }));
}

/** Something the user discarded, until they can't take that back anymore. */
export interface Discarded {
  /** Whether something new is in its place, which putting it back would replace. */
  readonly replaced: () => boolean;
  readonly restore: () => void;
  readonly forget: () => void;
}

/** Takes the files off the ask. */
export function discardAskFiles(key: string, version: string): Discarded {
  const draftId = replyAttachmentsDraftId(askFilesItem(key, version));
  const target = composerTargetKey(draftId);
  cancelPreparingComposerImages(target);
  const draft = useComposerDraftStore.getState().draftsByThreadKey[target];
  useComposerDraftStore.getState().clearComposerContent(draftId);
  return {
    replaced: () => readAskFiles(key, version).length > 0,
    restore: () => {
      if (draft === undefined) return;
      useComposerDraftStore.setState(({ draftsByThreadKey }) => ({
        draftsByThreadKey: { ...draftsByThreadKey, [target]: draft },
      }));
    },
    forget: () => {
      if (draft === undefined) return;
      releaseDraftAttachments([...draft.images, ...draft.files]);
      for (const { previewUrl } of draft.images) {
        if (previewUrl.startsWith("blob:")) URL.revokeObjectURL(previewUrl);
      }
    },
  };
}

/** The revisions of the files each of the asks holds, again whenever one changes. */
export function useAskFileRevisions(
  key: string,
  versions: readonly string[],
): (version: string) => readonly string[] {
  const targets = versions.map((version) =>
    composerTargetKey(replyAttachmentsDraftId(askFilesItem(key, version))),
  );
  // As text, so typing in any composer, which changes the store too, renders nothing here.
  const drafted = useComposerDraftStore(({ draftsByThreadKey }) =>
    JSON.stringify(
      targets.map((target) => {
        const draft = draftsByThreadKey[target];
        return draft === undefined ? [] : [...draft.images, ...draft.files].map(revisionOf);
      }),
    ),
  );
  const preparing = usePreparingComposerImageStore(({ byTargetKey }) =>
    JSON.stringify(
      targets.map(
        (target) => byTargetKey[target]?.filter((image) => !image.hidden).map(({ id }) => id) ?? [],
      ),
    ),
  );
  const revisions = [drafted, preparing].map((text) => JSON.parse(text) as readonly string[][]);
  return (version) => {
    const at = versions.indexOf(version);
    return at < 0 ? [] : revisions.flatMap((all) => all[at] ?? []);
  };
}
