import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type ModelSelection,
  type RuntimeMode,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import { useMessages, type useGT } from "gt-react";
import { toastManager } from "~/components/ui/toast";

import { newMessageId, newThreadId } from "~/lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "~/providerInstances";
import { readProject, readThreadShell } from "~/state/entities";
import { readEnvironment, readEnvironmentProviders } from "~/state/environments";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE, DEFAULT_RUNTIME_MODE } from "~/types";

import { plainBoardText } from "./board.logic";
import { boardAnswerMessage, type BoardAnswerTarget } from "./boardAnswer.logic";
import type { BoardItem } from "./boardData";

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

/** The model and permissions a new thread in the project starts with, as the New thread button picks them. */
function newThreadDefaults(
  environmentId: EnvironmentId,
  projectId: ProjectId,
): { modelSelection: ModelSelection; runtimeMode: RuntimeMode } | null {
  const settings = readEnvironment(environmentId)?.serverConfig?.settings;
  const project = readProject(scopeProjectRef(environmentId, projectId));
  if (!settings) return null;
  const providers = readEnvironmentProviders(environmentId) ?? [];
  const resolved = resolveProjectSettings(settings, projectId, project ?? undefined).settings;
  const defaultSelection =
    resolved.defaultModelSelection ??
    resolveProjectDefaultProviderModelSelection(providers, settings, projectId);
  const resolution = resolveNewThreadModelSelection({
    defaultSelection,
    fallbackSelection: settings.fallbackModelSelection ?? null,
    providers,
    settings,
    projectId,
    now: Date.now(),
  });
  const modelSelection = resolution.fallback ? resolution.selection : defaultSelection;
  return modelSelection
    ? { modelSelection, runtimeMode: resolved.defaultRuntimeMode ?? DEFAULT_RUNTIME_MODE }
    : null;
}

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
  /** `message` is the server's reason, if it gave one. */
  | { readonly kind: "failed"; readonly interrupted: boolean; readonly message: string | null };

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
    /** Runs once the send is reserved, before it goes out. */
    readonly onStart?: () => void;
  }): Promise<BoardAnswerSendResult> => {
    const { itemKey, item, target, text } = input;
    if (boardAnswerSending(itemKey)) return { kind: "skipped" };
    if (target.kind !== "thread" && target.kind !== "new") return { kind: "skipped" };
    const environmentId = EnvironmentId.make(target.environmentId);
    const createdAt = new Date().toISOString();
    const message = {
      messageId: newMessageId(),
      role: "user" as const,
      text: boardAnswerMessage(item.id, text),
      attachments: [],
    };
    let threadId: ThreadId;
    let turn: Parameters<typeof startTurn>[0]["input"];
    if (target.kind === "thread") {
      threadId = ThreadId.make(target.threadId);
      const shell = readThreadShell(scopeThreadRef(environmentId, threadId));
      // The server keeps the thread's own model; these only matter to a thread it must restart.
      // A busy thread takes the answer after its current turn instead of being steered.
      turn = {
        threadId,
        message,
        runtimeMode: shell?.runtimeMode ?? DEFAULT_RUNTIME_MODE,
        interactionMode: shell?.interactionMode ?? DEFAULT_INTERACTION_MODE,
        createdAt,
        dispatchMode: "queue",
        resendUntilAnswered: true,
      };
    } else {
      const projectId = ProjectId.make(target.projectId);
      const defaults = newThreadDefaults(environmentId, projectId);
      if (defaults === null) return { kind: "no-model", projectTitle: target.projectTitle };
      threadId = newThreadId();
      turn = {
        threadId,
        message,
        modelSelection: defaults.modelSelection,
        runtimeMode: defaults.runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        bootstrap: {
          createThread: {
            projectId,
            title: plainBoardText(item.ask),
            ...defaults,
            interactionMode: DEFAULT_INTERACTION_MODE,
            branch: null,
            worktreePath: null,
            createdAt,
          },
        },
        createdAt,
        resendUntilAnswered: true,
      };
    }
    // Nothing was awaited since the check above, so this always takes the hold.
    reserveBoardAnswer(itemKey);
    input.onStart?.();
    const result = await startTurn({ environmentId, input: turn }).finally(() => {
      releaseBoardAnswer(itemKey);
    });
    if (result._tag === "Failure") {
      const interrupted = isAtomCommandInterrupted(result);
      return {
        kind: "failed",
        interrupted,
        message: interrupted
          ? null
          : (thrownErrorMessage(squashAtomCommandFailure(result), messages) ?? null),
      };
    }
    return {
      kind: "sent",
      environmentId,
      threadId,
      sentAt: createdAt,
      messageId: message.messageId,
    };
  };
}
