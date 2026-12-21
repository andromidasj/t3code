import { cn } from "~/lib/utils";

/**
 * A count as a small chip, for the Inbox's places and filter chips: one pill in every state, muted
 * unless its control is selected or pressed (`onAccent`), amber for asks waiting on the user
 * (`tone`).
 */
export function InboxCountChip(props: {
  readonly count: number;
  readonly onAccent?: boolean;
  readonly tone?: "warning" | undefined;
}) {
  return (
    <span
      data-tone={props.tone}
      className={cn(
        "inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-sm border px-1 font-medium text-xs tabular-nums leading-none sm:h-4 sm:min-w-4 sm:text-2xs",
        props.tone === "warning"
          ? "border-warning/32 bg-warning/16 text-warning-foreground"
          : cn(
              "border-border bg-background dark:bg-input/32",
              props.onAccent ? "text-foreground" : "text-muted-foreground",
            ),
      )}
    >
      {inboxCountLabel(props.count)}
    </span>
  );
}

/** A count as chips show it: past 99, "99+". */
const inboxCountLabel = (count: number): string => (count > 99 ? "99+" : String(count));
