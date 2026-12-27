import { Link } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { ThreadDetailsControl } from "../components/chat/ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
  THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
} from "../components/chat/threadDetailsPanelStyles";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { cn } from "../lib/utils";

/** One Session, Weekly or Context row of the details card: icon, name, bar, number, details on hover. */
export function ThreadUsageRow(props: {
  readonly icon: LucideIcon;
  readonly label: string;
  /** Names the row and its details for screen readers, which skip descriptions while browsing. */
  readonly ariaLabel: string;
  readonly value: ReactNode;
  readonly bar?: ReactNode;
  readonly tooltip: ReactNode;
  /** Makes the row a link to the usage page; without it the row only shows its details. */
  readonly onOpenUsage?: (() => void) | undefined;
}) {
  const Icon = props.icon;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          props.onOpenUsage ? (
            <ThreadDetailsControl
              aria-label={props.ariaLabel}
              render={<Link to="/usage" onClick={props.onOpenUsage} />}
            />
          ) : (
            <div
              role="group"
              aria-label={props.ariaLabel}
              tabIndex={0}
              className={cn(
                "flex items-center outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
              )}
            />
          )
        }
      >
        <Icon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
        <span
          className={cn(
            "truncate",
            // The bars of all rows start and end on the same lines.
            props.bar ? "min-w-14" : "min-w-0",
            THREAD_DETAILS_PANEL_LABEL_CLASS,
          )}
        >
          {props.label}
        </span>
        {props.bar}
        <span
          className={cn(
            "ms-auto flex shrink-0 items-center justify-end gap-1 tabular-nums",
            props.bar && "min-w-16",
          )}
        >
          {props.value}
        </span>
      </TooltipTrigger>
      {/* Rows sit 8px inside the card; clear its edge instead of overlapping it. */}
      <TooltipPopup side="left" sideOffset={16} describesTrigger={false}>
        <div className="flex flex-col gap-0.5 text-muted-foreground">{props.tooltip}</div>
      </TooltipPopup>
    </Tooltip>
  );
}
