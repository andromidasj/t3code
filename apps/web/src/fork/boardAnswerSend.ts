import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { msg, useMessages, type useGT } from "gt-react";
import { resolveDefaultWorktreeBaseBranch } from "~/components/BranchToolbar.logic";
import { prepareTurnAttachments } from "~/components/chat/chatViewSend";
import {
  environmentFileUploadLimit,
  fileAttachmentCapabilityBlockReason,
} from "~/components/chat/composerAttachmentFiles";
import { holdComposerSend } from "~/components/chat/preparingComposerImages";
import { toastManager } from "~/components/ui/toast";
import { requestConfirmDialog } from "~/confirmDialog";
import {
  composerFileNeedsReattach,
  type DraftId,
  useComposerDraftStore,
} from "~/composerDraftStore";
import {
  readAttachmentUpload,
  releaseDraftAttachments,
  retryAttachmentUpload,
  startAttachmentUpload,
} from "~/lib/attachmentUploadQueue";

import { newMessageId, newThreadId } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readProject, readThreadShell } from "~/state/entities";
import { readEnvironment } from "~/state/environments";
import { readPreparedConnection } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { vcsEnvironment } from "~/state/vcs";
import { DEFAULT_INTERACTION_MODE, DEFAULT_RUNTIME_MODE } from "~/types";
import { ensureWorktreeLayoutApproved } from "~/worktreeLayoutApproval";
import { readWorktreeBaseBranch } from "~/worktreeRepositoryChoiceStore";

import { plainBoardText } from "./board.logic";
import { boardAnswerMessage, type BoardAnswerTarget } from "./boardAnswer.logic";
import type { BoardItem } from "./boardData";
import { freshenAsk } from "./boardSentAnswers";
import {
  clearBoardNewThreadChoice,
  readBoardNewThread,
  type BoardNewThread,
} from "./boardNewThread";

// Read synchronously, so a double click or a held Enter can't start a second send.
const sendingItems = new Set<string>();

/** Takes an item's one in-flight answer, for the Inbox's composer; false while one is going out. */
export function reserveBoardAnswer(itemKey: string): boolean {
  if (sendingItems.has(itemKey)) return false;
  sendingItems.add(itemKey);
  return true;
}

export function releaseBoardAnswer(itemKey: string): void {
  sendingItems.delete(itemKey);
}

export const boardAnswerSending = (itemKey: string): boolean => sendingItems.has(itemKey);

export type BoardAnswerSendResult =
  | {
      readonly kind: "sent";
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly sentAt: string;
      readonly messageId: string;
    }
  /** Another answer for the item is still going out, or it has nowhere to go. */
  | { readonly kind: "skipped" }
  /** A new thread's project has no model to start it with. */
  | { readonly kind: "no-model"; readonly projectTitle: string }
  /** The ask changed while the answer waited to go out; `message` says how. */
  | { readonly kind: "blocked"; readonly message: string }
  /** `message` is the server's reason, if it gave one. */
  | { readonly kind: "failed"; readonly interrupted: boolean; readonly message: string | null };

/** Where an answer goes, in words. */
export function answerPlaceName(
  messages: ReturnType<typeof useMessages>,
  target: BoardAnswerTarget,
): string {
  if (target.kind === "new") {
    return messages(msg`a new thread in ${{ project: target.projectTitle }}`);
  }
  const shell =
    target.kind === "thread"
      ? readThreadShell(
          scopeThreadRef(EnvironmentId.make(target.environmentId), ThreadId.make(target.threadId)),
        )
      : null;
  return shell?.title.trim() || messages(msg("Untitled thread"));
}

const QUOTED_CHARS = 200;

/** A text on one line, short enough for a question, with each chip read as its label. */
function quoted(text: string): string {
  const line = replaceComposerContextReferences(text, ({ label }) => label)
    .replace(/\s+/g, " ")
    .trim();
  return line.length > QUOTED_CHARS ? `${line.slice(0, QUOTED_CHARS).trimEnd()}…` : line;
}

/**
 * Asks whether an answer goes out though its ask couldn't be read again. Several can be on their
 * way at once, so it names the ask, where the answer goes and what it says.
 */
export async function confirmUncheckedAnswer(
  messages: ReturnType<typeof useMessages>,
  send: { readonly ask: string; readonly to: string; readonly answer: string },
): Promise<boolean> {
  const question = messages(msg("Send without checking this ask?"));
  const what = [
    messages(msg`Ask: ${{ ask: quoted(plainBoardText(send.ask)) }}`),
    messages(msg`Goes to: ${{ destination: quoted(send.to) }}`),
    messages(msg`Your answer: ${{ answer: quoted(send.answer) }}`),
  ].join("\n");
  const why = messages(
    msg("Its Board can't be read right now, so the ask may have changed since you last saw it."),
  );
  const asked = requestConfirmDialog(`${question}\n${what}\n\n${why}`, {
    confirmLabel: messages(msg("Send anyway")),
  });
  return (await asked) ?? false;
}

type BoardAnswerSendFailure = Extract<BoardAnswerSendResult, { readonly kind: "failed" }>;

const sendFailure = (message: string | null): BoardAnswerSendFailure => ({
  kind: "failed",
  interrupted: false,
  message,
});
const INTERRUPTED: BoardAnswerSendFailure = { kind: "failed", interrupted: true, message: null };

const commandFailure = (
  result: Extract<AtomCommandResult<unknown, unknown>, { readonly _tag: "Failure" }>,
  messages: ReturnType<typeof useMessages>,
): BoardAnswerSendFailure =>
  isAtomCommandInterrupted(result)
    ? INTERRUPTED
    : sendFailure(thrownErrorMessage(squashAtomCommandFailure(result), messages) ?? null);

/**
 * Uploads the reply field's attachments as the chat composer does for a message, once those still
 * compressing are done. The field shows by itself when that was called off.
 */
async function sendableAttachments(
  environmentId: EnvironmentId,
  draftTarget: DraftId,
  messages: ReturnType<typeof useMessages>,
) {
  const held = await holdComposerSend(draftTarget);
  if (held?.status === "cancelled") return INTERRUPTED;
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
  if (blocked !== null) return sendFailure(blocked);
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
    (error: unknown) => sendFailure(thrownErrorMessage(error, messages) ?? null),
  );
}

/** Drops from the reply field what its answer took along; anything added since stays. */
function clearSentAttachments(
  draftTarget: DraftId,
  sent: Parameters<typeof releaseDraftAttachments>[0],
) {
  releaseDraftAttachments(sent);
  const { removeFile, removeImage } = useComposerDraftStore.getState();
  for (const { type, id } of sent) (type === "image" ? removeImage : removeFile)(draftTarget, id);
}

/** The worktree a new thread starts in, null for the project folder, or why it can't have one. */
async function newThreadWorktree(
  project: EnvironmentProject | null,
  worktree: NonNullable<BoardNewThread["worktree"]>,
  messages: ReturnType<typeof useMessages>,
) {
  // Its machine is connected but hasn't listed its projects yet.
  if (project === null) return sendFailure(null);
  const { environmentId, workspaceRoot } = project;
  const read = await runAtomCommand(
    appAtomRegistry,
    vcsEnvironment.readRefs,
    { environmentId, input: { cwd: workspaceRoot, limit: 2 } },
    { reportFailure: false },
  );
  // The server refuses a Git project's worktree without a base.
  if (read._tag === "Failure" && worktree.baseBranch === null) {
    return commandFailure(read, messages);
  }
  const refs = read._tag === "Success" ? read.value : null;
  // A plain folder has a worktree only for the repositories it tracks, as in the chat composer.
  if (refs?.isRepo === false && (project.trackedFolders?.length ?? 0) === 0) return null;
  const approval = await ensureWorktreeLayoutApproved({
    environmentId,
    projectId: project.id,
    projectTitle: project.title,
  });
  if (approval.status === "blocked") return sendFailure(approval.message);
  // The question about the worktree's setup was closed, so there is nothing to tell.
  if (approval.status === "cancelled") return INTERRUPTED;
  const baseBranch =
    refs?.isRepo === false
      ? readWorktreeBaseBranch(project) || "HEAD"
      : (worktree.baseBranch ?? (refs && resolveDefaultWorktreeBaseBranch(refs.refs)));
  return {
    kind: "worktree" as const,
    prepareWorktree: {
      projectCwd: workspaceRoot,
      ...(baseBranch ? { baseBranch } : {}),
      ...(worktree.startFromOrigin ? { startFromOrigin: true } : {}),
    },
  };
}

/** Says why an answer didn't go out, unless it was interrupted (the app left mid-send). */
export function toastBoardSendFailure(
  result: Exclude<BoardAnswerSendResult, { readonly kind: "sent" }>,
  gt: ReturnType<typeof useGT>,
) {
  if (result.kind === "failed" && result.interrupted) return;
  toastManager.add({
    type: "error",
    title: gt`Couldn't send the answer.`,
    description:
      result.kind === "skipped"
        ? gt`Another answer for this ask is still sending.`
        : result.kind === "no-model"
          ? gt`${{ project: result.projectTitle }} has no model to start a thread with.`
          : (result.message ?? undefined),
  });
}

/**
 * Posts `Board <id>: <text>` once to the item's routed destination: queued behind the thread's
 * running turn and resent until answered, or as the first message of a new thread. Holds the
 * item's one in-flight send while it goes out. Buttons, replies, snoozes and parks all go here.
 */
export function useSendBoardAnswer() {
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const messages = useMessages();
  return async (input: {
    readonly itemKey: string;
    readonly item: Pick<BoardItem, "id" | "ask">;
    readonly target: BoardAnswerTarget;
    readonly text: string;
    /** What it does in the user's words, where `text` is the Board's own wording. */
    readonly saying?: string | undefined;
    /** The reply field's attachments, which go along and leave the field once sent. */
    readonly attachmentsFrom?: DraftId | undefined;
    /** Why it may not go out after all, asked last, once its files are up and its worktree set. */
    readonly recheck?: (() => string | null) | undefined;
    /** Runs once the send is reserved, before it goes out. */
    readonly onStart?: () => void;
  }): Promise<BoardAnswerSendResult> => {
    const { itemKey, item, target, text } = input;
    if (boardAnswerSending(itemKey)) return { kind: "skipped" };
    if (target.kind !== "thread" && target.kind !== "new") return { kind: "skipped" };
    const environmentId = EnvironmentId.make(target.environmentId);
    const projectId = target.kind === "new" ? ProjectId.make(target.projectId) : null;
    const newThread =
      projectId === null ? null : readBoardNewThread(itemKey, environmentId, projectId);
    if (target.kind === "new" && newThread === null) {
      return { kind: "no-model", projectTitle: target.projectTitle };
    }
    const shell =
      target.kind === "thread"
        ? readThreadShell(scopeThreadRef(environmentId, ThreadId.make(target.threadId)))
        : null;
    // Nothing was awaited since the check above, so this always takes the hold.
    reserveBoardAnswer(itemKey);
    input.onStart?.();
    const send = async (): Promise<BoardAnswerSendResult> => {
      const { attachmentsFrom } = input;
      const ready =
        attachmentsFrom === undefined
          ? undefined
          : await sendableAttachments(environmentId, attachmentsFrom, messages);
      if (ready?.kind === "failed") return ready;
      const worktree =
        newThread?.worktree && projectId !== null
          ? await newThreadWorktree(
              readProject(scopeProjectRef(environmentId, projectId)),
              newThread.worktree,
              messages,
            )
          : null;
      if (worktree?.kind === "failed") return worktree;
      if (
        input.recheck !== undefined &&
        !(await freshenAsk(itemKey)) &&
        !(await confirmUncheckedAnswer(messages, {
          ask: item.ask,
          to: answerPlaceName(messages, target),
          answer: input.saying ?? text,
        }))
      ) {
        return INTERRUPTED;
      }
      const blocked = input.recheck?.() ?? null;
      if (blocked !== null) return { kind: "blocked", message: blocked };
      const threadId = target.kind === "thread" ? ThreadId.make(target.threadId) : newThreadId();
      const createdAt = new Date().toISOString();
      const message = {
        messageId: newMessageId(),
        role: "user" as const,
        text: boardAnswerMessage(item.id, text),
        attachments: ready?.uploaded ?? [],
      };
      const shared = { threadId, message, createdAt, resendUntilAnswered: true as const };
      let turn: Parameters<typeof startTurn>[0]["input"];
      if (newThread === null || projectId === null) {
        turn = {
          ...shared,
          // The server keeps the thread's own model; these only matter to a thread it must
          // restart. A busy thread takes the answer after its current turn, not steered.
          runtimeMode: shell?.runtimeMode ?? DEFAULT_RUNTIME_MODE,
          interactionMode: shell?.interactionMode ?? DEFAULT_INTERACTION_MODE,
          dispatchMode: "queue",
        };
      } else {
        const start = {
          modelSelection: newThread.modelSelection,
          runtimeMode: newThread.runtimeMode,
          interactionMode: DEFAULT_INTERACTION_MODE,
        };
        turn = {
          ...shared,
          ...start,
          bootstrap: {
            createThread: {
              projectId,
              title: plainBoardText(item.ask),
              ...start,
              branch: null,
              worktreePath: null,
              createdAt,
            },
            ...(worktree
              ? { prepareWorktree: worktree.prepareWorktree, runSetupScript: true }
              : {}),
          },
        };
      }
      const result = await startTurn({ environmentId, input: turn });
      if (result._tag === "Failure") return commandFailure(result, messages);
      clearBoardNewThreadChoice(itemKey);
      if (attachmentsFrom !== undefined && ready !== undefined) {
        clearSentAttachments(attachmentsFrom, ready.attachments);
      }
      return {
        kind: "sent",
        environmentId,
        threadId,
        sentAt: createdAt,
        messageId: message.messageId,
      };
    };
    return send().finally(() => releaseBoardAnswer(itemKey));
  };
}
