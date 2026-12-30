import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";

import { Spinner } from "~/components/ui/spinner";
import { Kbd } from "~/components/ui/kbd";
import { cn } from "~/lib/utils";

/** The look of a choice in the ask panel and in a workflow question, so both read alike. */
export function choiceRowClass(selected: boolean) {
  return cn(
    "flex min-h-8 cursor-pointer gap-2 rounded-lg border px-2 py-1 text-start text-foreground text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-60 pointer-coarse:min-h-11",
    selected
      ? "border-primary/60 bg-primary/12"
      : "border-input bg-popover enabled:hover:bg-accent dark:bg-input/32 dark:enabled:hover:bg-input/64",
  );
}

const RECOMMENDED = /^Recommended\.(?=\s|$)/u;

/** One choice of a workflow question: its description follows its name, or goes under it. */
export function WorkflowChoiceRow(props: {
  readonly place: number;
  readonly name: string;
  readonly description: string | null;
  readonly armed: boolean;
  /** The answer that went out. */
  readonly chosen: boolean;
  readonly pending: boolean;
  readonly disabled: boolean;
  readonly onChoose: () => void;
}) {
  const gt = useGT();
  const { description } = props;
  const recommended = description === null ? undefined : RECOMMENDED.exec(description)?.[0];
  return (
    <button
      data-acts
      type="button"
      disabled={props.disabled}
      aria-pressed={props.armed || props.chosen}
      data-workflow-choice={props.place}
      onClick={props.onChoose}
      className={cn(
        choiceRowClass(props.armed || props.chosen),
        props.chosen && "disabled:opacity-100",
        "w-full shrink-0 items-start py-1.5 pointer-coarse:py-3",
      )}
    >
      <span className="flex w-5.5 shrink-0 justify-center">
        <Kbd variant="outline">
          {props.chosen ? (
            <CheckIcon aria-label={gt`Picked`} className="text-foreground" />
          ) : (
            props.place
          )}
        </Kbd>
      </span>
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 wrap-anywhere">
        <span dir="auto" className="min-w-0 font-medium">
          {props.name}
        </span>
        {description === null ? null : (
          <span dir="auto" className="min-w-0 text-muted-foreground text-xs">
            {recommended === undefined ? null : (
              <span className="text-info-foreground">{recommended}</span>
            )}
            {description.slice(recommended?.length ?? 0)}
          </span>
        )}
      </span>
      {props.pending ? <Spinner className="size-3.5 self-center" /> : null}
    </button>
  );
}
