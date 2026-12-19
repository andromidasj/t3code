import type { ReactNode } from "react";

import { Badge } from "~/components/ui/badge";

/**
 * A count as a small chip, for the Inbox's tabs, filter chips, sidebar sections and its
 * Inbox | Threads switch. `onAccent` is for a selected or pressed control, whose fill would hide
 * the default chip. Children replace the number, such as "3 of 5".
 */
export function InboxCountChip(props: {
  readonly count: number;
  readonly onAccent?: boolean;
  readonly children?: ReactNode;
}) {
  return (
    <Badge size="sm" variant={props.onAccent ? "outline" : "secondary"}>
      <span className="tabular-nums">{props.children ?? inboxCountLabel(props.count)}</span>
    </Badge>
  );
}

/** A count as chips show it: past 99, "99+". */
export const inboxCountLabel = (count: number): string => (count > 99 ? "99+" : String(count));
