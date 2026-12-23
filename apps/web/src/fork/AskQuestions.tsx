import { useGT } from "gt-react";
import { CircleQuestionMarkIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { Separator } from "~/components/ui/separator";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

import type { AskQuestion } from "./askQuestions.logic";

/** The follow-up questions an ask's bot answered, each with its answer (splitAskQuestions). */
export function AskQuestions(props: {
  readonly questions: ReadonlyArray<AskQuestion>;
  readonly renderMarkdown: (text: string, inline?: boolean) => ReactNode;
}) {
  const gt = useGT();
  const { questions, renderMarkdown } = props;
  if (questions.length === 0) return null;
  return (
    <section aria-label={gt`Your questions`} className="flex flex-col gap-2">
      <div
        data-ask-chrome
        className="flex items-center gap-2 font-medium text-muted-foreground text-xs"
      >
        <h3>{gt`Your questions`}</h3>
        <span className="text-muted-foreground/60 tabular-nums">{questions.length}</span>
        <Separator aria-hidden className="min-w-2 flex-1" />
      </div>
      {questions.map((entry, index) => (
        <div
          // oxlint-disable-next-line react/no-array-index-key -- a bot appends entries and may reword one in place
          key={index}
          data-ask-question
          className="flex min-w-0 gap-2.25 rounded-lg bg-foreground/4 px-3 py-2.5 text-sm"
        >
          <CircleQuestionMarkIcon
            aria-hidden
            className="mt-0.75 size-3.5 shrink-0 text-muted-foreground"
          />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
              <h4 className="min-w-0 flex-1 basis-40 font-medium">
                {renderMarkdown(entry.question, true)}
              </h4>
              {entry.at === "" ? null : (
                <span
                  data-ask-chrome
                  className="shrink-0 whitespace-nowrap text-2xs text-muted-foreground tabular-nums"
                >
                  {entry.at}
                </span>
              )}
            </div>
            <ClampedAnswer>{renderMarkdown(entry.answer)}</ClampedAnswer>
          </div>
        </div>
      ))}
    </section>
  );
}

/** What `max-h-40` shows of a long answer. */
const CLAMPED_PX = 160;

function ClampedAnswer(props: { readonly children: ReactNode }) {
  const gt = useGT();
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [long, setLong] = useState(false);
  const clamped = long && !expanded;
  return (
    <div data-ask-clamp className="min-w-0">
      <div
        id={id}
        className={cn(!expanded && "max-h-40 overflow-hidden", clamped && "mask-b-from-75%")}
        // A link further down than the clamp shows once focus reaches it.
        onFocusCapture={() => setExpanded(true)}
      >
        <div
          ref={(element) => {
            if (element === null) return;
            return observeResize(element, ([entry]) => {
              if (entry) setLong(entry.contentRect.height > CLAMPED_PX);
            });
          }}
        >
          {props.children}
        </div>
      </div>
      {long ? (
        <Button
          size="xs"
          variant="ghost-muted"
          className="mt-1 -ms-2"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? gt`Show less` : gt`Show all`}
        </Button>
      ) : null}
    </div>
  );
}
