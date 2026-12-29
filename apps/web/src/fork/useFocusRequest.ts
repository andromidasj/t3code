import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  buildPendingUserInputAnswers,
  togglePendingUserInputOptionSelection,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  userInputDraftKey,
  type ThreadPendingApproval,
  type ThreadPendingUserInput,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import { useGT } from "gt-react";

import { countPreparingComposerImages } from "~/components/chat/preparingComposerImages";
import { selectPendingRequests } from "~/components/chat/threadSelections";
import { toastManager } from "~/components/ui/toast";
import { useComposerDraftStore } from "~/composerDraftStore";
import {
  countQuestionAttachments,
  hasActiveVoiceInputForQuestionRequest,
  noteAnsweredElsewhere,
  questionAttachmentDraftId,
  usePendingUserInputAnswers,
} from "~/questionAttachments";
import { useThreadStructureValue } from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";

import { enterOutbox, useOutboxEntry } from "./focusOutbox";
import { useFocusStore } from "./focusView";
import type { InboxRequestEntry } from "./inbox.logic";

/** What the tray can do with a thread's request, once the thread itself has said what it is. */
export type FocusRequestShown =
  | { readonly kind: "loading" }
  /** Only its thread can answer it: a secret, a link, a plan, a form, or one it no longer lists. */
  | { readonly kind: "thread" }
  | { readonly kind: "approval"; readonly approval: ThreadPendingApproval }
  | {
      readonly kind: "question";
      readonly input: ThreadPendingUserInput;
      readonly question: ThreadUserInputQuestion;
    };

/** A form, a pick of several, or options drawn with a preview need the chat's own panel. */
export const isPlainQuestion = (input: ThreadPendingUserInput): boolean => {
  const [question] = input.questions;
  return (
    input.questions.length === 1 &&
    question !== undefined &&
    !question.multiSelect &&
    question.options.length > 0 &&
    question.options.every((option) => option.preview === undefined)
  );
};

/** Whether the question's own field in its thread holds an answer, which an option would discard. */
function useQuestionDrafted(entry: InboxRequestEntry, shown: FocusRequestShown): boolean {
  const { environmentId, id: threadId } = entry.thread;
  const asked = shown.kind === "question" ? shown : null;
  const typed = usePendingUserInputAnswers((state) => {
    if (asked === null) return false;
    const drafts = state[userInputDraftKey(environmentId, threadId, asked.input.requestId)];
    return (drafts?.[asked.question.id]?.customAnswer ?? "").trim() !== "";
  });
  const draftId =
    asked === null
      ? null
      : questionAttachmentDraftId(
          environmentId,
          threadId,
          asked.input.requestId,
          asked.question.id,
        );
  const attached = useComposerDraftStore((state) => {
    const draft = draftId === null ? undefined : state.getComposerDraft(draftId);
    return (draft?.images.length ?? 0) + (draft?.files.length ?? 0) > 0;
  });
  // Uploads still compressing count too, and the card is drawn again as they land.
  return typed || attached || (draftId !== null && countPreparingComposerImages(draftId) > 0);
}

/** The options picked for it in its thread; each pick there is a new list, also of the same one. */
const readQuestionPicks = (
  { environmentId, id: threadId }: InboxRequestEntry["thread"],
  requestId: RuntimeRequestId,
  questionId: string,
): ReadonlyArray<string> | null => {
  const key = userInputDraftKey(environmentId, threadId, requestId);
  const picks = usePendingUserInputAnswers.getState()[key]?.[questionId]?.selectedOptionValues;
  return picks === undefined || picks.length === 0 ? null : picks;
};

/** The same, read now: its answer going out would delete what was typed, said or attached meanwhile. */
function readQuestionDrafted(
  { environmentId, id: threadId }: InboxRequestEntry["thread"],
  requestId: RuntimeRequestId,
  questionId: string,
): boolean {
  const key = userInputDraftKey(environmentId, threadId, requestId);
  const typed = usePendingUserInputAnswers.getState()[key]?.[questionId]?.customAnswer ?? "";
  const draftId = questionAttachmentDraftId(environmentId, threadId, requestId, questionId);
  return (
    typed.trim() !== "" ||
    hasActiveVoiceInputForQuestionRequest(environmentId, threadId, requestId, [
      { id: questionId },
    ]) ||
    countQuestionAttachments([draftId]) + countPreparingComposerImages(draftId) > 0
  );
}

const noteFailed = (key: string, reason: string | null) =>
  useFocusStore.setState((state) => {
    const failed = { ...state.failed };
    if (reason === null) delete failed[key];
    else failed[key] = reason;
    return { failed };
  });

/**
 * The open request, read from its own thread by its id, and its answers. An approval or an answer
 * goes to the request as shown: one the thread no longer lists sends nothing.
 */
export function useFocusRequest(entry: InboxRequestEntry, onAnswered: () => void) {
  const gt = useGT();
  const { environmentId, id: threadId } = entry.thread;
  const readable = entry.request === "approval" || entry.request === "question";
  const requests = useThreadStructureValue(
    readable ? scopeThreadRef(environmentId, threadId) : null,
    selectPendingRequests,
  );
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const respondToApproval = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondToUserInput = useAtomCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const pending = useOutboxEntry(entry.key)?.answer ?? null;
  const error = useFocusStore((state) => state.failed[entry.key]) ?? null;

  const shown = ((): FocusRequestShown => {
    if (!readable) return { kind: "thread" };
    if (requests === null) return { kind: "loading" };
    const { approvals, userInputs } = requests;
    const approval = approvals.find((candidate) => candidate.requestId === entry.requestId);
    if (approval !== undefined) return { kind: "approval", approval };
    const input = userInputs.find((candidate) => candidate.requestId === entry.requestId);
    const question = input?.questions[0];
    return input !== undefined && question !== undefined && isPlainQuestion(input)
      ? { kind: "question", input, question }
      : { kind: "thread" };
  })();
  const live =
    shown.kind === "approval"
      ? shown.approval.responseCapability === "live"
      : shown.kind === "question" && shown.input.responseCapability !== "not_resumable";
  const drafted = useQuestionDrafted(entry, shown);
  const locked = !live || !connected || !canOperate || pending !== null;

  const respond = async (
    label: string,
    failed: string,
    send: () => Promise<AtomCommandResult<unknown, unknown>>,
    superseded: () => boolean = () => false,
  ) => {
    if (locked) return undefined;
    // In line at the press; null for a second one, which can come before the first one renders.
    const turn = enterOutbox({
      key: entry.key,
      answer: label,
      onLate: () =>
        noteFailed(entry.key, gt`No word back yet. Check its thread before you answer again.`),
    });
    if (turn === null) return undefined;
    noteFailed(entry.key, null);
    if (!(await turn.ready)) return undefined;
    if (superseded()) {
      turn.end(false);
      toastManager.add({
        type: "info",
        title: gt`Your option wasn't sent, because you started your own answer.`,
      });
      return undefined;
    }
    if (!turn.start()) return undefined;
    const result = await send();
    if (result._tag === "Success") {
      noteFailed(entry.key, null);
      useFocusStore.setState((state) => ({
        acted: { ...state.acted, [entry.key]: Date.now() },
      }));
      turn.end(true);
      onAnswered();
      return result;
    }
    turn.end(false);
    if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      noteFailed(
        entry.key,
        failure instanceof Error && failure.message !== "" ? failure.message : failed,
      );
    }
    return result;
  };

  return {
    shown,
    connected,
    canOperate,
    drafted,
    live,
    locked,
    pending,
    error,
    decide: async (requestId: RuntimeRequestId, decision: ProviderApprovalDecision) => {
      if (shown.kind !== "approval" || shown.approval.requestId !== requestId) return undefined;
      return respond(decision, gt`Couldn't send your decision.`, () =>
        respondToApproval({ environmentId, input: { threadId, requestId, decision } }),
      );
    },
    answer: async (value: string) => {
      if (shown.kind !== "question" || drafted) return;
      const { input, question } = shown;
      const answers = buildPendingUserInputAnswers([question], {
        [question.id]: togglePendingUserInputOptionSelection(question, undefined, value),
      });
      if (answers === null) return;
      const { requestId } = input;
      const picks = readQuestionPicks(entry.thread, requestId, question.id);
      await respond(
        value,
        gt`Couldn't send the answer.`,
        async () => {
          const forget = noteAnsweredElsewhere({ environmentId, threadId, requestId });
          const result = await respondToUserInput({
            environmentId,
            input: { threadId, requestId, answers },
          });
          if (result._tag !== "Success") forget();
          return result;
        },
        () => {
          const now = readQuestionPicks(entry.thread, requestId, question.id);
          return (
            readQuestionDrafted(entry.thread, requestId, question.id) ||
            (now !== null && now !== picks)
          );
        },
      );
    },
  };
}
