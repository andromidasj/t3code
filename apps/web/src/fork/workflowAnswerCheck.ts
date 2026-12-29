import { RegistryContext } from "@effect/atom-react";
import { workflowAnswer } from "@t3tools/client-runtime/workflows";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { WorkflowQuestion, WorkflowStep } from "@t3tools/contracts/workflow";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react";
import { use } from "react";

import { workflowAskKey } from "~/components/workflows/workflowInbox.logic";
import { toastManager } from "~/components/ui/toast";
import { serverEnvironment } from "~/state/server";

import { withReason, workflowReasonsAtom } from "./workflowReasons";

const CHECK_TIMEOUT_MS = 20_000;

/** What became of an accepted answer; unknown when the run hasn't said in time. */
export type AnswerOutcome = "used" | "lost" | "unknown";
export interface GivenAnswer {
  readonly choice: string;
  readonly reason: string;
}

/** What ended a question: this answer, another one, or none; null while it hasn't ended. */
export function workflowAnswerFate(
  steps: readonly Pick<WorkflowStep, "kind" | "name" | "endedAt" | "result">[],
  { name, askedAt }: Pick<WorkflowQuestion, "name" | "askedAt">,
  given: GivenAnswer,
): "used" | { readonly choice: string | null } | null {
  // A question asked again under its name leaves the earlier one's step, which ended before it.
  const step = steps.findLast(
    (each) =>
      each.kind === "ask" &&
      each.name === name &&
      each.endedAt !== null &&
      Date.parse(each.endedAt) >= Date.parse(askedAt),
  );
  if (step === undefined) return null;
  const answer = workflowAnswer(step.result);
  return answer?.choice === given.choice && (answer.reason?.trim() ?? "") === given.reason
    ? "used"
    : { choice: answer?.choice ?? null };
}

/**
 * Reads the run after an accepted answer and says so when it went on with another: the server also
 * accepts, and drops, an answer to a question that was just answered or closed elsewhere.
 * Its reason goes once the run is seen to have used it, and is kept otherwise.
 */
export function useCheckWorkflowAnswer(environmentId: EnvironmentId) {
  const registry = use(RegistryContext);
  const gt = useGT();
  return async (
    question: WorkflowQuestion,
    title: string,
    given: GivenAnswer,
  ): Promise<AnswerOutcome> => {
    const setReason = (checking: boolean) =>
      registry.update(workflowReasonsAtom(environmentId), (reasons) =>
        withReason(reasons, workflowAskKey(question), { text: given.reason, title, checking }),
      );
    setReason(true);
    const run = serverEnvironment.workflowRun({ environmentId, input: { runId: question.runId } });
    const fate = await new Promise<ReturnType<typeof workflowAnswerFate>>((resolve) => {
      const settle = (result: ReturnType<typeof workflowAnswerFate>) => {
        stop();
        clearTimeout(timer);
        resolve(result);
      };
      const timer = setTimeout(() => settle(null), CHECK_TIMEOUT_MS);
      const stop = registry.subscribe(run, (result) => {
        const detail = AsyncResult.getOrElse(result, () => null);
        const known = detail && workflowAnswerFate(detail.steps, question, given);
        if (known !== null) settle(known);
      });
      registry.refresh(run);
    });
    if (fate === "used") {
      registry.update(workflowReasonsAtom(environmentId), (reasons) =>
        withReason(reasons, workflowAskKey(question), null),
      );
      return "used";
    }
    setReason(false);
    if (fate === null) {
      toastManager.add({
        type: "warning",
        title: gt`Couldn’t confirm your answer`,
        description: gt`“${{ title }}”: check on the run that it went on with ${{ choice: given.choice }}.`,
      });
      return "unknown";
    }
    toastManager.add({
      type: "error",
      title: gt`Your answer wasn’t used`,
      description:
        fate.choice === null
          ? gt`“${{ title }}” was closed before it arrived.`
          : gt`“${{ title }}” was already answered ${{ choice: fate.choice }}.`,
    });
    return "lost";
  };
}
