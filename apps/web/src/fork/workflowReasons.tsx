import { useAtom } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react";
import { CheckIcon, CopyIcon, XIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { textDirection } from "~/textDirection";

export interface WorkflowReason {
  readonly text: string;
  readonly title: string;
  /** Its answer was accepted, and whether the run used it is being checked. */
  readonly checking?: boolean;
}
type Reasons = ReadonlyMap<string, WorkflowReason>;

/**
 * The reasons written for a machine's workflow questions, by question. One goes once its run is
 * seen to have used it, or the user puts it away.
 */
export const workflowReasonsAtom = Atom.family((_environmentId: EnvironmentId) =>
  Atom.make<Reasons>(new Map()).pipe(Atom.keepAlive),
);

export const withReason = (reasons: Reasons, key: string, reason: WorkflowReason | null) => {
  const next = new Map(reasons);
  if (reason === null || reason.text === "") next.delete(key);
  else next.set(key, reason);
  return next;
};

/** The reasons whose question can't be decided here anymore, to copy or put away. */
export function KeptWorkflowReasons({
  environmentId,
  canDecide,
}: {
  readonly environmentId: EnvironmentId;
  readonly canDecide: (key: string) => boolean;
}) {
  const gt = useGT();
  const [reasons, setReasons] = useAtom(workflowReasonsAtom(environmentId));
  const kept = [...reasons].filter(([key, { checking }]) => !checking && !canDecide(key));
  if (kept.length === 0) return null;
  return (
    <ul
      aria-label={gt`Kept reasons`}
      className="max-h-40 shrink-0 divide-y overflow-y-auto border-t text-xs"
    >
      {kept.map(([key, { text, title }]) => (
        <KeptReason
          key={key}
          text={text}
          title={title}
          onDismiss={() => setReasons((current) => withReason(current, key, null))}
        />
      ))}
    </ul>
  );
}

function KeptReason({
  text,
  title,
  onDismiss,
}: {
  readonly text: string;
  readonly title: string;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <li className="flex items-start gap-1 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-muted-foreground">{gt`Your reason for “${{ title }}”`}</p>
        <p dir={textDirection(text) ?? "auto"} className="line-clamp-3 break-words">
          {text}
        </p>
      </div>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={gt`Copy your reason`}
        onClick={() => copyToClipboard(text)}
      >
        {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      </Button>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={gt`Remove your reason`}
        onClick={onDismiss}
      >
        <XIcon aria-hidden />
      </Button>
    </li>
  );
}
