import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg, type useMessages } from "gt-react";

import { prepareTurnAttachments } from "~/components/chat/chatViewSend";
import {
  environmentFileUploadLimit,
  fileAttachmentCapabilityBlockReason,
} from "~/components/chat/composerAttachmentFiles";
import { holdComposerSend } from "~/components/chat/preparingComposerImages";
import {
  composerFileNeedsReattach,
  type DraftId,
  useComposerDraftStore,
} from "~/composerDraftStore";
import {
  readAttachmentUpload,
  retryAttachmentUpload,
  startAttachmentUpload,
} from "~/lib/attachmentUploadQueue";
import { readEnvironment } from "~/state/environments";
import { readPreparedConnection } from "~/state/session";

// Read synchronously, so a double click or a held Enter can't start a second send.
const sendingItems = new Set<string>();

/** Takes an ask's one in-flight answer; false while one is going out. */
export function reserveAnswer(itemKey: string): boolean {
  if (sendingItems.has(itemKey)) return false;
  sendingItems.add(itemKey);
  return true;
}

export function releaseAnswer(itemKey: string): void {
  sendingItems.delete(itemKey);
}

export const answerSending = (itemKey: string): boolean => sendingItems.has(itemKey);

/** Why an answer didn't go out; `message` is the server's reason, if it gave one. */
export interface AnswerSendFailure {
  readonly kind: "failed";
  readonly interrupted: boolean;
  readonly message: string | null;
}

export const answerFailure = (message: string | null): AnswerSendFailure => ({
  kind: "failed",
  interrupted: false,
  message,
});
export const ANSWER_INTERRUPTED: AnswerSendFailure = {
  kind: "failed",
  interrupted: true,
  message: null,
};

/**
 * Uploads an answer's attachments as the chat composer does for a message, once those still
 * compressing are done. The field shows by itself when that was called off.
 */
export async function sendableAttachments(
  environmentId: EnvironmentId,
  draftTarget: DraftId,
  messages: ReturnType<typeof useMessages>,
) {
  const held = await holdComposerSend(draftTarget);
  if (held?.status === "cancelled") return ANSWER_INTERRUPTED;
  const draft = useComposerDraftStore.getState().getComposerDraft(draftTarget);
  const attachments = [...(draft?.images ?? []), ...(draft?.files ?? [])];
  const config = readEnvironment(environmentId)?.serverConfig ?? null;
  const missing = draft?.files.filter(composerFileNeedsReattach).length ?? 0;
  const blocked =
    fileAttachmentCapabilityBlockReason(
      {
        files: draft?.files ?? [],
        environmentId,
        attachmentUploadsCapabilityKnown: config !== null,
        supportsAttachmentUploads: config !== null,
        ...environmentFileUploadLimit(config, readPreparedConnection(environmentId)),
      },
      messages,
    ) ??
    (missing === 0
      ? null
      : missing === 1
        ? messages(msg("Attach the interrupted file again or remove it"))
        : messages(msg("Attach the interrupted files again or remove them")));
  if (blocked !== null) return answerFailure(blocked);
  for (const image of attachments) {
    const failed = readAttachmentUpload(image.id)?.status === "failed";
    const upload = failed ? retryAttachmentUpload : startAttachmentUpload;
    upload({ environmentId, image, draftTarget });
  }
  return prepareTurnAttachments({
    environmentId,
    attachments,
    usesAttachmentUploads: true,
    draftTarget,
  }).then(
    (uploaded) => ({ kind: "ready" as const, uploaded, attachments }),
    (error: unknown) => answerFailure(thrownErrorMessage(error, messages) ?? null),
  );
}
