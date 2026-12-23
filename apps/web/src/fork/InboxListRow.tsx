import type { LucideIcon } from "lucide-react";
import { Fragment, type ReactElement, type ReactNode } from "react";

import { Separator } from "~/components/ui/separator";
import { cn } from "~/lib/utils";

import { Age } from "./InboxSidebar";
import { SearchHighlight } from "./inboxSearch";

/**
 * A row of the Inbox's lists, in the pull request list's page style (PullRequestRowLines). Under
 * 42rem, a list beside an open ask, the title and summary get lines of their own.
 */
export function InboxListRow(props: {
  readonly entryKey: string;
  readonly glyph: LucideIcon;
  readonly glyphClassName?: string;
  /** The dot in the left gutter: unread, or stuck. */
  readonly mark?: ReactNode;
  readonly title: string;
  readonly unread?: boolean;
  /** Right of the title. */
  readonly signals?: ReactNode;
  readonly source: string;
  readonly sourceColor: string | null;
  readonly summary: string;
  /** Right of the second line, before the age. */
  readonly status?: ReactNode;
  readonly at: string | null;
  /** The Split layout has it open beside the list. */
  readonly shown?: boolean;
  readonly request?: string;
  readonly onOpen: () => void;
  /** Stand in for `signals` while the row is hovered, so nothing else moves. */
  readonly actions?: ReactNode;
  /** Right of the row's lines, always shown. */
  readonly trailing?: ReactNode;
  readonly onContextMenu?: (event: React.MouseEvent) => void;
}) {
  const hasActions = props.actions != null;
  // The row is one box: its button covers it (after:inset-0) and it carries the highlight, so
  // `trailing` and the actions, outside the button, sit inside both.
  return (
    <div
      role="listitem"
      className={cn(
        "group/row relative flex items-center rounded-md [contain-intrinsic-size:auto_3.53rem] [content-visibility:auto] has-[[data-inbox-row]:focus-visible]:bg-accent",
        props.shown
          ? "not-has-[[data-inbox-row]:focus-visible]:bg-primary/8 dark:not-has-[[data-inbox-row]:focus-visible]:bg-primary/20"
          : "hover:not-has-[[data-inbox-row]:focus-visible]:bg-accent/60",
      )}
      onContextMenu={props.onContextMenu}
    >
      <button
        type="button"
        data-inbox-row
        data-inbox-key={props.entryKey}
        data-inbox-request={props.request}
        aria-current={props.shown || undefined}
        onClick={props.onOpen}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-3 py-2.5 text-left outline-none after:absolute after:inset-0 after:rounded-md"
      >
        {props.mark ? (
          <span className="absolute top-[1.0625rem] left-[3px] flex">{props.mark}</span>
        ) : null}
        <span className="mt-0.5 flex w-4 shrink-0 justify-center self-start">
          <props.glyph
            aria-hidden
            className={cn(
              "size-4",
              props.glyphClassName ?? (props.unread ? "text-primary" : "text-muted-foreground"),
            )}
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="group/line flex min-w-0 items-center gap-1.5 @max-2xl/inbox:items-start @max-md/inbox:has-data-[slot=badge]:flex-wrap @max-md/inbox:gap-y-1">
            <span
              data-inbox-row-title
              className={cn(
                "min-w-0 truncate text-sm @max-2xl/inbox:line-clamp-2 @max-2xl/inbox:whitespace-normal @max-2xl/inbox:wrap-anywhere @max-md/inbox:group-has-data-[slot=badge]/line:w-full",
                props.unread && "font-semibold",
              )}
            >
              <SearchHighlight text={props.title} />
            </span>
            <span
              data-inbox-row-meta
              className={cn(
                "ml-auto flex h-5 shrink-0 items-center justify-end gap-1.5 text-2xs",
                hasActions &&
                  "@md/inbox:min-w-20 @md/inbox:group-hover/row:invisible @md/inbox:group-has-data-popup-open/row:invisible @md/inbox:group-has-[[data-inbox-row-action]:focus-visible]/row:invisible",
              )}
            >
              {props.signals}
            </span>
          </span>
          <span className="flex min-w-0 items-center gap-x-1.5 overflow-hidden text-2xs text-muted-foreground @max-2xl/inbox:flex-wrap @max-2xl/inbox:gap-y-0.5">
            <span className="flex min-w-0 max-w-48 shrink-0 items-center gap-1.5 @max-2xl/inbox:max-w-none @max-2xl/inbox:flex-1">
              <SourceDot color={props.sourceColor} />
              <span className="truncate">
                <SearchHighlight text={props.source} />
              </span>
            </span>
            {props.summary === "" ? null : (
              <span
                data-inbox-row-summary
                className="min-w-0 flex-1 truncate @max-2xl/inbox:order-last @max-2xl/inbox:basis-full"
              >
                <SearchHighlight text={props.summary} />
              </span>
            )}
            <span className="ml-auto flex max-w-3/5 shrink-0 items-center gap-2 pl-2">
              {props.status}
              {props.at === null ? null : (
                <span className="shrink-0 whitespace-nowrap tabular-nums">
                  <Age at={props.at} />
                </span>
              )}
            </span>
          </span>
        </span>
      </button>
      {hasActions ? (
        <span className="relative w-0 self-start">
          <span className="absolute top-2 right-2 flex items-center gap-0.5 rounded-md opacity-0 group-hover/row:opacity-100 has-focus-visible:opacity-100 has-data-popup-open:opacity-100 @max-md/inbox:bg-accent">
            {props.actions}
          </span>
        </span>
      ) : null}
      {props.trailing}
    </div>
  );
}

/** Where a row stands, in a word with its icon, as a pull request row says what it waits on. */
export function InboxRowStatus(props: {
  readonly icon: LucideIcon;
  readonly iconClassName?: string;
  readonly children: ReactNode;
}) {
  return (
    <span data-inbox-row-status className="flex min-w-0 items-center gap-1">
      <props.icon aria-hidden className={cn("size-3 shrink-0", props.iconClassName)} />
      <span className="truncate">{props.children}</span>
    </span>
  );
}

function SourceDot(props: { color: string | null }) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        props.color === null && "bg-muted-foreground/40",
      )}
      style={props.color === null ? undefined : { background: props.color }}
    />
  );
}

/** Rows with the pull request list's thin line between them. */
export function InboxRows(props: {
  readonly label: string;
  readonly rows: ReadonlyArray<ReactElement>;
}) {
  return (
    <div role="list" aria-label={props.label}>
      {props.rows.map((row, index) => (
        <Fragment key={row.key}>
          {index > 0 ? <Separator aria-hidden /> : null}
          {row}
        </Fragment>
      ))}
    </div>
  );
}

/** A labelled group of rows, headed as the pull request list heads "Authored". */
export function InboxGroup(props: {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly rows: ReadonlyArray<ReactElement>;
  /** How many the group has, when `rows` are only the first of them. */
  readonly count?: number;
  /** The rows are cards, set apart by space rather than a line. */
  readonly cards?: boolean;
}) {
  return (
    <section aria-label={props.label} className="w-full">
      <div
        className={cn(
          "flex items-center gap-2 font-medium text-muted-foreground/70 text-xs",
          props.cards ? "px-0.5 pb-2" : "px-3 pb-1",
        )}
      >
        <props.icon aria-hidden className="size-3.5 shrink-0" />
        <h2 className="shrink-0">{props.label}</h2>
        <span className="shrink-0 text-muted-foreground/50 tabular-nums">
          {props.count ?? props.rows.length}
        </span>
        <Separator aria-hidden className="min-w-2 flex-1" />
      </div>
      {props.cards ? (
        <div role="list" aria-label={props.label} className="flex flex-col gap-2">
          {props.rows}
        </div>
      ) : (
        <InboxRows label={props.label} rows={props.rows} />
      )}
    </section>
  );
}
