import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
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
import { shouldPasteToFocusComposer } from "~/components/chat/composerFocusRedirect";
import { copySnapshot } from "~/components/chat/copySnapshot";
import { ExpandedImageDialog } from "~/components/chat/ExpandedImageDialog";
import {
  buildAttachmentVideoPreview,
  type ExpandedImagePreview,
} from "~/components/chat/ExpandedImagePreview";
import { notifyIfDraftWorkPending, pendingDraftWork } from "~/components/chat/pendingDraftWork";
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
import { useStableCallback } from "~/hooks/useStableCallback";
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

import { boardAnswerSending } from "./boardAnswerSend";
import { askDraftKeys, hasWords, replyAttachmentsDraftId, saveReplyImages } from "./inboxReply";

/** The intake reports its errors by thread; the field's have only its own error line. */
const FIELD_THREAD_ID = ThreadId.make("board-reply");
/** Stands in while the answer has nowhere to go, so what is attached still shows. */
const NO_ENVIRONMENT = EnvironmentId.make("none");
/** Another ask's card inside an ask's details (BoardItemLink). */
const LINKED_CARD = "[data-fork-board-card]";
const DRAG_HANDLERS = {
  dragenter: "onDragEnter",
  dragover: "onDragOver",
  dragleave: "onDragLeave",
  drop: "onDrop",
} as const;
/** No SnapShot flies into this draft. */
const NO_SNAPSHOTS: [] = [];

/**
 * What an ask's reply field attaches: the chat composer's own intake, tiles, uploads and draft
 * store, on a draft of the ask's own. The field's text stays apart (REPLY_DRAFT_KEY), so a file
 * never puts a chip in it.
 */
export function useBoardReplyAttachments(input: {
  readonly itemKey: string;
  /** The machine the answer goes to, which takes the uploads; null while it has none. */
  readonly environmentId: EnvironmentId | null;
  /** The reply field shows. */
  readonly shown: boolean;
  /** The field takes files now. */
  readonly accepting: boolean;
  readonly onError: (error: string | null) => void;
  /** Files are being added. */
  readonly onAttach?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { itemKey, environmentId, shown, accepting, onError } = input;
  const draftId = replyAttachmentsDraftId(itemKey);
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
    if (!shown || environmentId === null || !supportsAttachmentUploads || !canOperate) return;
    // An answer going out uploads for itself; a bot that moves its ask meanwhile sends no file on.
    if (boardAnswerSending(itemKey)) return;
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
    shown,
    supportsAttachmentUploads,
  ]);

  const store = useComposerDraftStore.getState;
  /** What goes out can't change under the send, even from a card opened again meanwhile. */
  const sending = () => {
    if (!boardAnswerSending(itemKey)) return false;
    toastManager.add({ type: "info", title: gt`This answer is still sending.` });
    return true;
  };
  /** Says why the reply can't go out or move yet: it is sending, or still taking in a file. */
  const busy = () => sending() || notifyIfDraftWorkPending(draftKey, m);
  /** busy, for a move, which a copied file still downloading over a thread would miss. */
  const busyToMove = () =>
    busy() ||
    askDraftKeys(itemKey).some(
      (key) => pendingDraftWork.has(key) && notifyIfDraftWorkPending(key, m),
    );
  const addImages = (added: ComposerImageAttachment[], addition?: AttachmentAddition) => {
    const taken = store().addImages(draftId, added, addition ? { addition } : undefined);
    void saveReplyImages(draftId);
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

  const linkedCard = () => formRef.current?.closest(LINKED_CARD) ?? null;
  const focusField = () => formRef.current?.querySelector("textarea")?.focus();
  const refuse = {
    unready: () =>
      onError(m(msg("The pasted image has not finished copying. Paste again in a moment."))),
    folders: () =>
      toastManager.add({ type: "error", title: gt`Folders can't be attached to an answer.` }),
  };
  const attach = (added: File[]) => {
    if (!accepting || added.length === 0 || sending()) return;
    input.onAttach?.();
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
    if (accepting && takePaste(event.clipboardData)) event.preventDefault();
  };

  const dropHandlers = makeWorkspaceFileDropHandlers({
    setDragActive: (active) => setDragActive(active && accepting),
    addFiles: (dropped) => {
      attach(dropped);
      if (accepting) focusField();
    },
    addFolders: refuse.folders,
    onUnreadyImages: refuse.unready,
  });
  const onRegionDrag = useStableCallback((event: Event) => {
    // An ask's details can hold another ask's card, whose own field takes what is dropped on it.
    const over = event.target instanceof Element ? event.target.closest(LINKED_CARD) : null;
    if ((over?.querySelector("form") ? over : null) !== linkedCard()) return setDragActive(false);
    const drag = event as unknown as Parameters<typeof dropHandlers.onDrop>[0];
    dropHandlers[DRAG_HANDLERS[event.type as keyof typeof DRAG_HANDLERS]](drag);
  });
  // As in a chat, a file pasted with nothing focused goes to the field; text still needs it focused.
  const onStrayPaste = useStableCallback((event: ClipboardEvent) => {
    const clipboard = event.clipboardData;
    if (!accepting || clipboard === null || linkedCard() !== null) return;
    // Mounted still under the panel's other tabs.
    if (!formRef.current?.checkVisibility()) return;
    if (!shouldPasteToFocusComposer(event)) return;
    if (clipboard.getData("text/plain") !== "" || !takePaste(clipboard)) return;
    event.preventDefault();
    focusField();
  });
  /**
   * The form's ref. Files dropped anywhere on the ask (`region`) attach, as anywhere on a chat;
   * a card inside a chat has no region, where the chat's own composer takes them.
   */
  const bindForm = useStableCallback((form: HTMLFormElement | null) => {
    formRef.current = form;
    if (form === null) return;
    const region = form.closest("[data-board-keys]");
    const page = region === null ? null : form.ownerDocument;
    const drags = Object.keys(DRAG_HANDLERS);
    for (const type of drags) region?.addEventListener(type, onRegionDrag);
    page?.addEventListener("paste", onStrayPaste);
    return () => {
      formRef.current = null;
      for (const type of drags) region?.removeEventListener(type, onRegionDrag);
      page?.removeEventListener("paste", onStrayPaste);
    };
  });

  const copyImage = async (imageId: string) => {
    const image = images.find((candidate) => candidate.id === imageId);
    const record = image && copyableAttachmentContextRecord(image, readAttachmentUpload(imageId));
    const fragment =
      record && environmentId !== null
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
    void saveReplyImages(draftId);
    const stored = store()
      .getComposerDraft(draftId)
      ?.images.find((image) => image.id === imageId);
    return stored ? { src: stored.previewUrl, file: stored.file } : null;
  };
  const openUploadedVideo = (attachment: ChatFileAttachment) => {
    if (environmentId !== null) {
      setExpanded(buildAttachmentVideoPreview(environmentId, attachment));
    }
  };

  const closeExpanded = () => {
    const shownItem = expanded?.images[expanded.index];
    if (shownItem?.ownsSrc && shownItem.src !== null) URL.revokeObjectURL(shownItem.src);
    setExpanded(null);
  };

  const tilesOn = environmentId ?? NO_ENVIRONMENT;
  const videos = files.filter((file) => isPreviewableComposerVideo(file, tilesOn));
  const otherFiles = composerOtherFilesForPresentation(files, tilesOn, new Set());
  const preparingTiles = preparing.filter((image) => !image.hidden);
  const previewFile = files.find((file) => file.id === previewFileId);
  const shared = {
    supportsAttachmentUploads,
    maxFileAttachmentBytes,
    environmentId: tilesOn,
    attachmentDraftTarget: draftId,
    canOperateThread: canOperate,
    onRemoveFile: removeFile,
  };
  const count = images.length + files.length + preparing.length;
  const strip =
    count === 0 ? null : (
      <div data-board-reply-attachments className="max-h-[30dvh] overflow-y-auto *:last:mb-0">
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
    !accepting || fileStagingLimit === null ? null : (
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
    draftId,
    count,
    strip,
    button,
    busy,
    busyToMove,
    dragActive,
    formRef,
    bindForm,
    onPaste,
    dropHandlers,
  };
}
