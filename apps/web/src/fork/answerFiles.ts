import {
  type ComposerContextReference,
  ensureInlineContextReferences,
} from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import {
  collectComposerContextReferences,
  replaceComposerContextReferences,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";

import { serializeComposerImages } from "~/components/chat/composerImagePersistence";
import { movePreparingComposerImagesToThread } from "~/components/chat/preparingComposerImages";
import {
  composerTargetKey,
  DraftId,
  useComposerDraftStore,
  type ComposerThreadTarget,
} from "~/composerDraftStore";
import { fileContextReference } from "~/lib/composerContextRecords";
import { countDraftAttachments, moveDraftAttachments } from "~/questionAttachments";

/**
 * An answer's attachments: a composer draft of the ask's own, whichever machine the answer goes
 * to. Its prompt holds only the chips of files that came from a thread, for when they go back.
 */
export const answerFilesDraftId = (itemKey: string) =>
  // No colon, or the store would read a thread.
  DraftId.make(`fork-board-reply-${encodeURIComponent(itemKey)}`);

/** Saves the field's images as data URLs for a reload, whether or not its card still shows. */
export async function saveAnswerImages(target: ComposerThreadTarget): Promise<void> {
  const { appendPersistedAttachments, getComposerDraft } = useComposerDraftStore.getState();
  const draft = getComposerDraft(target);
  if (!draft || draft.images.length === 0) return;
  const saved = await serializeComposerImages(draft.images, draft.persistedAttachments);
  await appendPersistedAttachments(target, draft.images, saved);
}

/**
 * Moves a draft's files and images to another, as many as its message has room for, chips and all;
 * true when some had none. A preview annotation's screenshot stays with it.
 */
export function moveAttachments(from: DraftId, to: ComposerThreadTarget): boolean {
  const store = useComposerDraftStore.getState();
  const draft = store.getComposerDraft(from);
  const annotations = new Set(draft?.previewAnnotations.map(({ id }) => id));
  const images = draft?.images.filter(({ id }) => !annotations.has(id)) ?? [];
  const held = [...images, ...(draft?.files ?? [])];
  const room = Math.max(0, PROVIDER_SEND_TURN_MAX_ATTACHMENTS - countDraftAttachments(to));
  const moving = held.slice(0, room);
  moveDraftAttachments(from, to, new Set(moving.map(({ id }) => id)), { allowDuplicates: true });
  movePreparingComposerImagesToThread(composerTargetKey(from), to);
  const moved = new Set<string>(
    moving.map(({ type, id }) => toKindScopedComposerContextId(type, id)),
  );
  const chips: ComposerContextReference[] = [];
  const prompt = replaceComposerContextReferences(draft?.prompt ?? "", (chip) => {
    if (!moved.has(chip.contextId)) return chip.source;
    chips.push(chip);
    return "";
  });
  if (chips.length > 0) store.setPrompt(from, prompt.trim());
  // A composer drops a file its text doesn't name at the next edit.
  const files = moving.filter((attachment) => attachment.type === "file");
  const named = [...chips, ...files.map(fileContextReference)];
  if (named.length > 0) {
    const text = store.getComposerDraft(to)?.prompt ?? "";
    store.setPrompt(to, ensureInlineContextReferences(text, named));
  }
  return held.length > room;
}

/** Moves an answer's attachments to a message being written; true when some had no room. */
export const moveAnswerFiles = (itemKey: string, to: ComposerThreadTarget): boolean =>
  moveAttachments(answerFilesDraftId(itemKey), to);

/** Whether a text says anything besides its chips. */
export const hasWords = (prompt: string) =>
  replaceComposerContextReferences(prompt, () => "").trim() !== "";

/** A prompt as the reply field takes it, a chip read as its label, and the chips on their own. */
export function splitPrompt(prompt: string) {
  const chips = collectComposerContextReferences(prompt).map(({ source }) => source);
  const text = replaceComposerContextReferences(prompt, ({ label }) => label).trim();
  return { text, chips: chips.join(" ") };
}
