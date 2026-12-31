import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type ChatFileAttachment,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@t3tools/contracts/chatAttachment";
import { encodeComposerContextFragment } from "@t3tools/shared/composerContextClipboard";
import {
  formatComposerContextReference,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import * as Option from "effect/Option";
import { msg, useGT, useMessages } from "gt-react";
import {
  type ClipboardEvent as ReactClipboardEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  ComposerAttachButton,
  ComposerAttachInput,
  ComposerAttachmentFileList,
  ComposerAttachmentMediaRow,
  ComposerFilePreviewDialog,
} from "~/components/chat/ComposerAttachmentStrip";
import {
  clipboardHtmlImageContent,
  clipboardImageNotReady,
  composerOtherFilesForPresentation,
  environmentFileUploadLimit,
  fileAttachmentStagingLimit,
  fileFitsUploadLimit,
  imagesToAttachBesidePastedText,
  isPreviewableComposerVideo,
  readComposerImageBytes,
  shouldHandleComposerAttachmentPaste,
} from "~/components/chat/composerAttachmentFiles";
import { copySnapshot } from "~/components/chat/copySnapshot";
import { ExpandedImageDialog } from "~/components/chat/ExpandedImageDialog";
import {
  buildAttachmentVideoPreview,
  type ExpandedImagePreview,
} from "~/components/chat/ExpandedImagePreview";
import { usePreparingComposerImages } from "~/components/chat/preparingComposerImages";
import { useComposerAttachmentIntake } from "~/components/chat/useComposerAttachmentIntake";
import {
  makeWorkspaceFileDropHandlers,
  splitTransferredFiles,
} from "~/components/chat/workspaceFileDrop";
import { toastManager } from "~/components/ui/toast";
import {
  type ComposerImageAttachment,
  composerFileNeedsReattach,
  composerTargetKey,
  useComposerDraftStore,
  useComposerThreadDraft,
} from "~/composerDraftStore";
import { readResizeImageAttachments } from "~/hooks/useResizeImageAttachments";
import { useClientSettings } from "~/hooks/useSettings";
import { useTheme } from "~/hooks/useTheme";
import {
  readAttachmentUpload,
  releaseAttachmentUpload,
  releaseDraftAttachment,
  startAttachmentUpload,
} from "~/lib/attachmentUploadQueue";
import { copyableAttachmentContextRecord } from "~/lib/composerContextRecords";
import { prepareImageForAttachment } from "~/lib/imageCompression";
import { countDraftAttachments } from "~/questionAttachments";
import type { AttachmentAddition } from "@t3tools/client-runtime/state/attachments";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentScope, usePreparedConnection } from "~/state/session";

import { answerFilesDraftId, hasWords, saveAnswerImages } from "./answerFiles";
import { answerSending } from "./answerSend";

/** The intake reports its errors by thread; the field's have only its own error line. */
const FIELD_THREAD_ID = ThreadId.make("ask-answer");
/** No SnapShot flies into this draft. */
const NO_SNAPSHOTS: [] = [];

/**
 * What an ask's reply field attaches: the chat composer's own intake, tiles, uploads and draft
 * store, on a draft of the ask's own. The field's text stays apart (REPLY_DRAFT_KEY), so a file
 * never puts a chip in it.
 */
export function useAnswerAttachments(input: {
  readonly itemKey: string;
  /** The machine the answer goes to, which takes the uploads. */
  readonly environmentId: EnvironmentId;
  readonly onError: (error: string | null) => void;
  /** Files are being added. */
  readonly onAttach: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { itemKey, environmentId, onError } = input;
  const draftId = answerFilesDraftId(itemKey);
  const draftKey = composerTargetKey(draftId);
  const { images, files, nonPersistedImageIds } = useComposerThreadDraft(draftId);
  const preparing = usePreparingComposerImages(draftKey);
  const config = useEnvironment(environmentId)?.serverConfig ?? null;
  const connection = Option.getOrNull(usePreparedConnection(environmentId));
  const { maxFileAttachmentBytes, indirectRoute } = environmentFileUploadLimit(config, connection);
  const supportsAttachmentUploads = config !== null;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const fileStagingLimit = fileAttachmentStagingLimit({
    attachmentUploadsCapabilityKnown: supportsAttachmentUploads,
    supportsAttachmentUploads,
    maxFileAttachmentBytes,
  });
  const snapShotAnimations = useClientSettings((settings) => settings.snapShotAnimations);
  const { resolvedTheme } = useTheme();
  const [dragActive, setDragActive] = useState(false);
  const [expanded, setExpanded] = useState<ExpandedImagePreview | null>(null);
  const [previewFileId, setPreviewFileId] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const imagesRef = useRef(images);
  const filesRef = useRef(files);
  // The field is a plain text box: the intake finds no text to put a chip in and no editor.
  const promptRef = useRef("");
  const editorRef = useRef(null);
  const revertingRef = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed attachments to the refs the shared intake reads
  useLayoutEffect(() => {
    imagesRef.current = images;
    filesRef.current = files;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- uploads what the draft holds to the machine its answer goes to, as that changes
  useEffect(() => {
    if (!supportsAttachmentUploads || !canOperate) return;
    // An answer going out uploads for itself; a bot that moves its ask meanwhile sends no file on.
    if (answerSending(itemKey)) return;
    for (const attachment of [...images, ...files]) {
      if (
        attachment.type === "file" &&
        (composerFileNeedsReattach(attachment) ||
          !fileFitsUploadLimit(attachment, maxFileAttachmentBytes, environmentId))
      ) {
        continue;
      }
      startAttachmentUpload({ environmentId, image: attachment, draftTarget: draftId });
    }
  }, [
    canOperate,
    draftId,
    environmentId,
    files,
    images,
    itemKey,
    maxFileAttachmentBytes,
    supportsAttachmentUploads,
  ]);

  const store = useComposerDraftStore.getState;
  /** What goes out can't change under the send, even from a card opened again meanwhile. */
  const sending = () => {
    if (!answerSending(itemKey)) return false;
    toastManager.add({ type: "info", title: gt`This answer is still sending.` });
    return true;
  };
  const addImages = (added: ComposerImageAttachment[], addition?: AttachmentAddition) => {
    const taken = store().addImages(draftId, added, addition ? { addition } : undefined);
    void saveAnswerImages(draftId);
    return taken;
  };
  const removeImage = (imageId: string) => {
    if (sending()) return;
    releaseAttachmentUpload(imageId);
    store().removeImage(draftId, imageId);
  };
  const removeFile = (fileId: string) => {
    if (sending()) return;
    const file = files.find((candidate) => candidate.id === fileId);
    if (file) releaseDraftAttachment(file);
    store().removeFile(draftId, fileId);
  };
  const { stageComposerAttachments, removeComposerImage } = useComposerAttachmentIntake({
    activeThreadId: FIELD_THREAD_ID,
    activePendingProgress: null,
    activePendingIsResponding: false,
    pendingUserInputs: [],
    supportsQuestionAttachments: false,
    isLiteralPendingAnswer: false,
    projectSelectionRequired: false,
    questionAttachmentTarget: null,
    attachmentTargetKey: draftKey,
    attachmentDraftTarget: draftId,
    fileStagingLimit,
    indirectUploadRoute: indirectRoute,
    promptRef,
    composerImagesRef: imagesRef,
    composerFilesRef: filesRef,
    composerEditorRef: editorRef,
    isRevertingCheckpointRef: revertingRef,
    setThreadError: (_, error) => {
      // An image can turn out unreadable after its card closed, which then has nowhere to say it.
      if (error !== null && formRef.current === null) {
        toastManager.add({ type: "error", title: error });
      } else onError(error);
    },
    countReservedAttachments: () => countDraftAttachments(draftId),
    addComposerImage: (image, addition) => addImages([image], addition),
    addComposerImagesToDraft: addImages,
    addComposerFilesToDraft: (added, options) => store().addFiles(draftId, added, options),
    removeComposerImageFromDraft: removeImage,
    insertAttachmentReferences: () => false,
  });

  const focusField = () => formRef.current?.querySelector("textarea")?.focus();
  const refuse = {
    unready: () =>
      onError(m(msg("The pasted image has not finished copying. Paste again in a moment."))),
    folders: () =>
      toastManager.add({ type: "error", title: gt`Folders can't be attached to an answer.` }),
  };
  const attach = (added: File[]) => {
    if (added.length === 0 || sending()) return;
    input.onAttach();
    void stageComposerAttachments(added);
  };

  /** Takes a paste's files as the chat composer does; true when none of it is left to type. */
  const takePaste = (clipboard: DataTransfer): boolean => {
    const { files: pasted, folders, unreadyImages } = splitTransferredFiles(clipboard);
    if (clipboardImageNotReady({ types: clipboard.types, files: pasted, folders, unreadyImages })) {
      refuse.unready();
      return true;
    }
    const text = clipboard.getData("text/plain");
    // T3's own Copy Snapshot puts the image's chip beside it, which only a composer can show.
    const plainText = pasted.length > 0 && !hasWords(text) ? "" : text;
    const htmlImage =
      pasted.length > 0 && plainText.length > 0
        ? clipboardHtmlImageContent(clipboard.getData("text/html"))
        : "none";
    if (folders.length > 0) refuse.folders();
    if (
      folders.length > 0 ||
      shouldHandleComposerAttachmentPaste({
        files: pasted,
        plainText,
        htmlIsOnlyImage: htmlImage === "only-image",
      })
    ) {
      attach(pasted);
      return true;
    }
    attach(
      imagesToAttachBesidePastedText({
        files: pasted,
        plainText,
        htmlHasImageAndText: htmlImage === "image-and-text",
      }),
    );
    return false;
  };
  const onPaste = (event: ReactClipboardEvent<HTMLElement>) => {
    if (takePaste(event.clipboardData)) event.preventDefault();
  };

  const dropHandlers = makeWorkspaceFileDropHandlers({
    setDragActive,
    addFiles: (dropped) => {
      attach(dropped);
      focusField();
    },
    addFolders: refuse.folders,
    onUnreadyImages: refuse.unready,
  });
  const copyImage = async (imageId: string) => {
    const image = images.find((candidate) => candidate.id === imageId);
    const record = image && copyableAttachmentContextRecord(image, readAttachmentUpload(imageId));
    const fragment = record
      ? encodeComposerContextFragment({
          version: 1,
          source: { environmentId },
          records: [record],
        })
      : null;
    if (!image || !fragment) throw new Error(gt`The snapshot is not ready to copy.`);
    const contextId = toKindScopedComposerContextId("image", image.id);
    await copySnapshot(
      image.previewUrl,
      formatComposerContextReference({ kind: "image", contextId, label: image.name }),
      fragment,
    );
  };
  const saveImageEdit = async (imageId: string, file: File) => {
    if (sending()) return null;
    const prepared = await prepareImageForAttachment(file, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES, {
      resize: readResizeImageAttachments(),
    }).catch(() => null);
    if (!prepared?.ok) return null;
    await readComposerImageBytes(prepared.file);
    if (sending()) return null;
    releaseAttachmentUpload(imageId);
    if (!store().replaceImageFile(draftId, imageId, prepared.file)) return null;
    void saveAnswerImages(draftId);
    const stored = store()
      .getComposerDraft(draftId)
      ?.images.find((image) => image.id === imageId);
    return stored ? { src: stored.previewUrl, file: stored.file } : null;
  };
  const openUploadedVideo = (attachment: ChatFileAttachment) => {
    setExpanded(buildAttachmentVideoPreview(environmentId, attachment));
  };

  const closeExpanded = () => {
    const shownItem = expanded?.images[expanded.index];
    if (shownItem?.ownsSrc && shownItem.src !== null) URL.revokeObjectURL(shownItem.src);
    setExpanded(null);
  };

  const videos = files.filter((file) => isPreviewableComposerVideo(file, environmentId));
  const otherFiles = composerOtherFilesForPresentation(files, environmentId, new Set());
  const preparingTiles = preparing.filter((image) => !image.hidden);
  const previewFile = files.find((file) => file.id === previewFileId);
  const shared = {
    supportsAttachmentUploads,
    maxFileAttachmentBytes,
    environmentId,
    attachmentDraftTarget: draftId,
    canOperateThread: canOperate,
    onRemoveFile: removeFile,
  };
  const count = images.length + files.length + preparing.length;
  const strip =
    count === 0 ? null : (
      <div data-answer-attachments className="max-h-[30dvh] overflow-y-auto *:last:mb-0">
        {images.length + videos.length + preparingTiles.length === 0 ? null : (
          <ComposerAttachmentMediaRow
            {...shared}
            images={images}
            expandedImages={images}
            preparingImages={preparingTiles}
            videos={videos}
            pendingSnapShotAnimations={NO_SNAPSHOTS}
            pendingSnapShotIds={NO_SNAPSHOTS}
            uncommittedSnapShotIds={NO_SNAPSHOTS}
            nonPersistedImageIds={nonPersistedImageIds}
            snapShotAnimations={snapShotAnimations}
            onCopySnapshot={copyImage}
            onSaveImageEdit={saveImageEdit}
            onExpandImage={setExpanded}
            onFileOpen={openUploadedVideo}
            onRemoveImage={removeComposerImage}
          />
        )}
        {otherFiles.length === 0 ? null : (
          <ComposerAttachmentFileList
            {...shared}
            files={otherFiles}
            resolvedTheme={resolvedTheme}
            fileStagingLimit={fileStagingLimit}
            onPreviewFile={setPreviewFileId}
          />
        )}
        {previewFile === undefined ? null : (
          <ComposerFilePreviewDialog
            file={previewFile}
            onRemove={removeFile}
            onPreviewFileIdChange={setPreviewFileId}
          />
        )}
        {expanded === null ? null : (
          <ExpandedImageDialog preview={expanded} onClose={closeExpanded} />
        )}
      </div>
    );
  const button =
    fileStagingLimit === null ? null : (
      <>
        <ComposerAttachInput
          ref={pickerRef}
          onPickFiles={(picked) => {
            attach(picked);
            focusField();
          }}
        />
        <ComposerAttachButton onOpenPicker={() => pickerRef.current?.click()} />
      </>
    );
  return {
    strip,
    button,
    dragActive,
    formRef,
    onPaste,
    dropHandlers,
  };
}
