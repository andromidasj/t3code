import { RegistryContext, useAtom } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { EnvironmentAuthorizationError } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WorkflowRequestError, type WorkflowQuestion } from "@t3tools/contracts/workflow";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, Var } from "gt-react";
import { CheckIcon, CopyIcon, XIcon } from "lucide-react";
import { use } from "react";

import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { workflowAskKey } from "~/components/workflows/workflowInbox.logic";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";

import { useCheckWorkflowAnswer } from "./workflowAnswerCheck";

/** What the user means to answer, or answered, to one workflow question as asked. */
export interface WorkflowDecision {
  readonly title: string;
  readonly reason: string;
  /**
   * The choice that went out. Only `used`, read back from the run, is an answer: `checking` reads
   * it, `unsure` could not, and `unused` was refused, or the run went on with something else.
   */
  readonly sent: {
    readonly choice: string;
    readonly state: "sending" | "checking" | "used" | "unsure" | "unused";
  } | null;
  /** Why the server refused the last choice. */
  readonly error: string | null;
}
export type WorkflowDecisions = ReadonlyMap<string, WorkflowDecision>;

/** A machine's decisions, by question. One outlives every view of its question, and any one view. */
export const workflowDecisionsAtom = Atom.family((_environmentId: EnvironmentId) =>
  Atom.make<WorkflowDecisions>(new Map()).pipe(Atom.keepAlive),
);

type Standing = Pick<WorkflowDecision, "sent" | "error">;

/** How each choice stands, the same value while only a reason is typed. */
export const workflowStandingsAtom = Atom.family((environmentId: EnvironmentId) => {
  let last: ReadonlyMap<string, Standing> = new Map();
  return Atom.make((get) => {
    const next = new Map<string, Standing>(
      [...get(workflowDecisionsAtom(environmentId))].filter(
        ([, { sent, error }]) => sent !== null || error !== null,
      ),
    );
    const same =
      next.size === last.size &&
      [...next].every(([key, { sent, error }]) => {
        const before = last.get(key);
        return before !== undefined && before.sent === sent && before.error === error;
      });
    if (!same) last = next;
    return last;
  });
});

/** The choice on its way or being looked for, which takes no other and no other reason. */
export const choiceUnderway = (decision: Standing | undefined): string | null =>
  decision?.sent?.state === "sending" || decision?.sent?.state === "checking"
    ? decision.sent.choice
    : null;

/** The choice the run was seen to go on with. */
export const choiceUsed = (decision: Standing | undefined): string | null =>
  decision?.sent?.state === "used" ? decision.sent.choice : null;

const change = (
  decisions: WorkflowDecisions,
  key: string,
  title: string,
  next: Partial<WorkflowDecision>,
): WorkflowDecisions => {
  const { reason, sent, error } = decisions.get(key) ?? { reason: "", sent: null, error: null };
  const decision = { title, reason, sent, error, ...next };
  const changed = new Map(decisions);
  if (decision.reason === "" && decision.sent === null && decision.error === null) {
    changed.delete(key);
  } else changed.set(key, decision);
  return changed;
};

/** Keeps the reason being written, unless a choice took it along. */
export const withReason = (
  decisions: WorkflowDecisions,
  key: string,
  title: string,
  reason: string,
): WorkflowDecisions => {
  const decision = decisions.get(key);
  return choiceUnderway(decision) !== null || choiceUsed(decision) !== null
    ? decisions
    : change(decisions, key, title, { reason });
};

const isRefusal = Schema.is(Schema.Union([WorkflowRequestError, EnvironmentAuthorizationError]));

/**
 * Answers a workflow question with a choice and the reason kept for it, once at a time wherever it
 * is asked from. Resolves to whether the server took it, and goes on to find out whether the run
 * did, as it also does when the request got no answer.
 */
export function useAnswerWorkflowQuestion(environmentId: EnvironmentId) {
  const registry = use(RegistryContext);
  const checkAnswer = useCheckWorkflowAnswer(environmentId);
  const answer = useAtomCommand(serverEnvironment.answerWorkflowQuestion, {
    label: "workflow answer",
    reportFailure: false,
  });
  return async (question: WorkflowQuestion, title: string, choice: string): Promise<boolean> => {
    const atom = workflowDecisionsAtom(environmentId);
    const key = workflowAskKey(question);
    const decision = registry.get(atom).get(key);
    if (choiceUnderway(decision) !== null || choiceUsed(decision) !== null) return false;
    const reason = decision?.reason.trim() ?? "";
    const set = (next: Partial<WorkflowDecision>) =>
      registry.update(atom, (decisions) => change(decisions, key, title, next));
    set({ sent: { choice, state: "sending" }, error: null });
    const result = await answer({
      environmentId,
      input: {
        runId: question.runId,
        name: question.name,
        choice,
        ...(reason === "" ? {} : { reason }),
      },
    });
    const accepted = result._tag === "Success";
    if (!accepted && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      if (isRefusal(failure)) {
        set({ sent: { choice, state: "unused" }, error: failure.message });
        return false;
      }
    }
    set({ sent: { choice, state: "checking" } });
    void checkAnswer(question, title, { choice, reason }).then((state) =>
      set({ sent: { choice, state }, ...(state === "used" ? { reason: "" } : {}) }),
    );
    return accepted;
  };
}

/** How the choice sent for a question stands, or why none went out. */
export function DecisionNote({ decision }: { readonly decision: Standing | undefined }) {
  if (decision === undefined) return null;
  const { sent, error } = decision;
  if (error !== null) {
    return (
      <span className="text-destructive-foreground">
        <T>
          Not answered: <Var>{error}</Var>. Nothing changed; try again.
        </T>
      </span>
    );
  }
  if (sent === null) return null;
  const choice = sent.choice;
  switch (sent.state) {
    case "sending":
      return (
        <span className="text-muted-foreground">
          <T>
            Sending <Var>{choice}</Var>…
          </T>
        </span>
      );
    case "checking":
      return (
        <>
          <Spinner className="size-4" />
          <T>
            Sent <Var>{choice}</Var>. Waiting for the run to take it.
          </T>
        </>
      );
    case "used":
      return (
        <>
          <CheckIcon aria-hidden className="size-4 text-success" />
          <T>
            Answered <Var>{choice}</Var>. The run goes on without you.
          </T>
        </>
      );
    case "unsure":
      return (
        <span>
          <T>
            Sent <Var>{choice}</Var>, but the run hasn’t shown that it took it. Open the run to
            check.
          </T>
        </span>
      );
    case "unused":
      return (
        <span>
          <T>
            <Var>{choice}</Var> wasn’t used: the question was answered or closed first.
          </T>
        </span>
      );
  }
}

/** The decisions whose question can't be decided here anymore and that no run used. */
export function KeptWorkflowDecisions({
  environmentId,
  canDecide,
}: {
  readonly environmentId: EnvironmentId;
  readonly canDecide: (key: string) => boolean;
}) {
  const gt = useGT();
  const [decisions, setDecisions] = useAtom(workflowDecisionsAtom(environmentId));
  const kept = [...decisions].filter(
    ([key, decision]) =>
      choiceUnderway(decision) === null && choiceUsed(decision) === null && !canDecide(key),
  );
  if (kept.length === 0) return null;
  return (
    <ul
      aria-label={gt`Kept answers`}
      className="max-h-40 shrink-0 divide-y overflow-y-auto border-t text-xs"
    >
      {kept.map(([key, decision]) => (
        <KeptDecision
          key={key}
          decision={decision}
          onDismiss={() =>
            setDecisions((current) => {
              const next = new Map(current);
              next.delete(key);
              return next;
            })
          }
        />
      ))}
    </ul>
  );
}

function KeptDecision({
  decision: { title, reason, sent },
  onDismiss,
}: {
  readonly decision: WorkflowDecision;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const text = [sent?.choice ?? "", reason].filter(Boolean).join("\n");
  return (
    <li className="flex items-start gap-1 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-muted-foreground">
          {sent === null
            ? gt`Your reason for “${{ title }}”`
            : sent.state === "unused"
              ? gt`Not used: your answer to “${{ title }}”`
              : gt`Not confirmed: your answer to “${{ title }}”`}
        </p>
        <p
          dir={textDirection(text) ?? "auto"}
          className="line-clamp-3 break-words whitespace-pre-line"
        >
          {text}
        </p>
      </div>
      {text === "" ? null : (
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Copy`}
          onClick={() => copyToClipboard(text)}
        >
          {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
        </Button>
      )}
      <Button data-acts size="icon-xs" variant="ghost" aria-label={gt`Dismiss`} onClick={onDismiss}>
        <XIcon aria-hidden />
      </Button>
    </li>
  );
}
