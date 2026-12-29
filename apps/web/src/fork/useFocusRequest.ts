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
import type {
  ThreadPendingApproval,
  ThreadPendingUserInput,
  ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import { useGT } from "gt-react";
import { useRef, useState } from "react";

import { selectPendingRequests } from "~/components/chat/threadSelections";
import { useThreadStructureValue } from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";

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
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const going = useRef(false);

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
  const locked = !live || !connected || !canOperate || pending !== null;

  const respond = async (
    label: string,
    failed: string,
    send: () => Promise<AtomCommandResult<unknown, unknown>>,
  ) => {
    // Read synchronously: a second press can come before the first one renders.
    if (locked || going.current) return undefined;
    going.current = true;
    setPending(label);
    setError(null);
    const result = await send();
    going.current = false;
    setPending(null);
    if (result._tag === "Success") {
      useFocusStore.setState((state) => ({
        acted: { ...state.acted, [entry.key]: Date.now() },
      }));
      onAnswered();
    } else if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error && failure.message !== "" ? failure.message : failed);
    }
    return result;
  };

  return {
    shown,
    connected,
    canOperate,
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
      if (shown.kind !== "question") return;
      const { input, question } = shown;
      const answers = buildPendingUserInputAnswers([question], {
        [question.id]: togglePendingUserInputOptionSelection(question, undefined, value),
      });
      if (answers === null) return;
      await respond(value, gt`Couldn't send the answer.`, () =>
        respondToUserInput({
          environmentId,
          input: { threadId, requestId: input.requestId, answers },
        }),
      );
    },
  };
}
