import { Badge } from "~/components/ui/badge";

/** A count beside its label, amber for asks waiting on the user (`tone`). Past 99 it says "99+". */
export function InboxCountChip(props: {
  readonly count: number;
  readonly tone?: "warning" | undefined;
}) {
  return (
    <Badge size="sm" variant={props.tone ?? "outline"} data-tone={props.tone}>
      <span className="tabular-nums">{props.count > 99 ? "99+" : props.count}</span>
    </Badge>
  );
}
