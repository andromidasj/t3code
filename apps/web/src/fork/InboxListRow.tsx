import { useGT } from "gt-react";
import { ChevronRightIcon, type LucideIcon } from "lucide-react";
import { useId, useRef, useState, type ReactElement, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { Menu, MenuPopup } from "~/components/ui/menu";
import { cn } from "~/lib/utils";

import { useInboxRowDrawn } from "./inboxRowDrawing";
import { Age } from "./InboxSidebar";
import { SearchHighlight } from "./inboxSearch";

/**
 * A row of the Inbox's lists, in the pull request list's page style (PullRequestRow). Its button is
 * always there, so the list's keys, focus and scroll reach every row; what it shows (`children` and
 * `aside`) is drawn only near the screen.
 */
export function InboxListRow(props: {
  readonly entryKey: string;
  /** The row's name while its lines aren't drawn. */
  readonly title: string;
  /** Its place from the first row in sight as the list opens (useInboxRowDrawn). */
  readonly index: number;
  /** The Split layout has it open beside the list. */
  readonly shown?: boolean;
  readonly request?: string;
  readonly onOpen: () => void;
  /** The row's lines: an InboxRowLines. */
  readonly children: ReactNode;
  /** Right of the lines, outside the row's button: its actions (InboxRowActions). */
  readonly aside?: ReactNode;
}) {
  const { drawn, ref, onFocus, style } = useInboxRowDrawn(props.index);
  return (
    <div
      ref={ref}
      role="listitem"
      style={style}
      className={cn(
        "group/row relative flex min-h-14 items-center rounded-md",
        props.shown
          ? "bg-accent forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
          : "hover:bg-accent/60",
      )}
      onFocus={onFocus}
      onContextMenu={(event) => {
        const menu = event.currentTarget.querySelector<HTMLElement>("[data-inbox-row-menu]");
        if (menu === null) return;
        event.preventDefault();
        menu.click();
      }}
    >
      {/* Its ::after covers the whole row, so the row is one target with one focus ring. */}
      <button
        type="button"
        data-inbox-row
        data-inbox-key={props.entryKey}
        data-inbox-request={props.request}
        aria-label={drawn ? undefined : props.title}
        aria-current={props.shown || undefined}
        onClick={props.onOpen}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 self-stretch px-3 py-2.5 text-left outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-1 focus-visible:after:ring-ring focus-visible:after:ring-inset"
      >
        {drawn ? props.children : null}
      </button>
      {drawn ? props.aside : null}
    </div>
  );
}

/**
 * A row's two lines: its title and age, then where it comes from, its summary and where it stands.
 * In a narrow list the title gets a line or two of its own, as a pull request's does.
 */
export function InboxRowLines(props: {
  readonly glyph: LucideIcon;
  /** The dot in the left gutter: unread, or stuck. */
  readonly mark?: ReactNode;
  readonly title: string;
  readonly unread?: boolean;
  /** Right of the title, before the age; before the source in a narrow list. */
  readonly signals?: ReactNode;
  readonly source: string;
  readonly sourceColor: string | null;
  readonly summary: string;
  /** Right of the second line. */
  readonly status?: ReactNode;
  /** A button beside the lines leaves a narrow list room for `status` alone, not the summary. */
  readonly squeezed?: boolean;
  readonly at: string | null;
}) {
  return (
    <>
      {props.mark ? (
        <span className="absolute top-[1.0625rem] left-[3px] flex">{props.mark}</span>
      ) : null}
      <span className="mt-0.5 flex w-4 shrink-0 justify-center self-start">
        <props.glyph aria-hidden className="size-4 text-muted-foreground" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-start gap-2">
          <span
            data-inbox-row-title
            className={cn(
              "min-w-0 flex-1 truncate text-sm @max-md/inbox:line-clamp-2 @max-md/inbox:whitespace-normal @max-md/inbox:wrap-anywhere",
              props.unread && "font-semibold",
            )}
          >
            <SearchHighlight text={props.title} />
          </span>
          <span
            data-inbox-row-meta
            // The row's actions stand in for these while they show (InboxRowActions).
            className="flex h-5 min-w-5 shrink-0 items-center justify-end gap-1.5 text-2xs text-muted-foreground not-any-pointer-coarse:@md/inbox:group-has-[[data-inbox-row-menu]]/row:min-w-20 not-any-pointer-coarse:group-has-[[data-inbox-row-menu]]/row:group-hover/row:invisible not-any-pointer-coarse:group-has-data-popup-open/row:invisible not-any-pointer-coarse:group-has-[[data-inbox-row-action]:focus-visible]/row:invisible"
          >
            <span className="contents @max-md/inbox:hidden">{props.signals}</span>
            {props.at === null ? null : (
              <span className="whitespace-nowrap tabular-nums">
                <Age at={props.at} />
              </span>
            )}
          </span>
        </span>
        <span
          className={cn(
            "flex min-w-0 items-center gap-x-1.5 overflow-hidden text-2xs text-muted-foreground",
            props.squeezed && "@max-md/inbox:flex-wrap",
          )}
        >
          {/* A narrow list leaves the first line to the title. */}
          <span className="hidden @max-md/inbox:contents">{props.signals}</span>
          <span className="flex min-w-0 max-w-48 shrink-0 items-center gap-1.5 @max-md/inbox:max-w-2/5">
            <SourceDot color={props.sourceColor} />
            <span className="truncate">
              <SearchHighlight text={props.source} />
            </span>
          </span>
          {props.summary === "" ? null : (
            <span
              data-inbox-row-summary
              className={cn("min-w-0 flex-1 truncate", props.squeezed && "@max-md/inbox:hidden")}
            >
              <SearchHighlight text={props.summary} />
            </span>
          )}
          {props.status ? (
            <span
              className={cn(
                "ml-auto flex max-w-3/5 shrink-0 items-center gap-1.5 pl-2",
                props.squeezed && "@max-md/inbox:max-w-full",
              )}
            >
              {props.status}
            </span>
          ) : null}
        </span>
      </span>
    </>
  );
}

/**
 * A row's buttons over its age, on hover, focus or an open menu. A narrow list shows `menu` alone,
 * which holds what the others do. So does a machine with a touch screen, always and in a place of
 * its own: a tap hovers before it clicks, so buttons shown on hover would take the row's taps.
 */
export function InboxRowActions(props: {
  readonly menu: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <span className="relative w-0 self-start any-pointer-coarse:w-auto any-pointer-coarse:self-center">
      <span className="pointer-events-none absolute top-2 right-2 flex items-center gap-0.5 opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100 has-focus-visible:pointer-events-auto has-focus-visible:opacity-100 has-data-popup-open:pointer-events-auto has-data-popup-open:opacity-100 any-pointer-coarse:pointer-events-auto any-pointer-coarse:static any-pointer-coarse:pr-2 any-pointer-coarse:opacity-100">
        <span className="contents @max-md/inbox:hidden any-pointer-coarse:hidden">
          {props.children}
        </span>
        {props.menu}
      </span>
    </span>
  );
}

/**
 * One of a row's buttons that opens a menu, which is built only once it opens. `more` marks the
 * row's ⋯ menu, which its context menu opens too.
 */
export function InboxRowMenu(props: {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly more?: boolean;
  /** The menu's items. */
  readonly children: ReactNode;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [built, setBuilt] = useState(false);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        ref={buttonRef}
        data-inbox-row-action
        data-inbox-row-menu={props.more ? "" : undefined}
        data-popup-open={open ? "" : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={props.label}
        size="icon-xs"
        variant="ghost"
        onClick={() => {
          setBuilt(true);
          setOpen(true);
        }}
      >
        <props.icon />
      </Button>
      {built ? (
        <Menu
          open={open}
          onOpenChange={setOpen}
          onOpenChangeComplete={(next) => {
            if (!next) setBuilt(false);
          }}
        >
          <MenuPopup align="end" anchor={buttonRef} finalFocus={buttonRef}>
            {props.children}
          </MenuPopup>
        </Menu>
      ) : null}
    </>
  );
}

/** The unread dot in a row's left gutter. */
export function UnreadMark() {
  const gt = useGT();
  return (
    <span
      data-inbox-unread
      role="img"
      aria-label={gt`Unread`}
      className="size-1.5 rounded-full bg-primary"
    />
  );
}

/** Where a row stands, in a word. Amber marks one that waits on the user. */
export function InboxRowStatus(props: {
  readonly waiting?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <span
      data-inbox-row-status
      className={cn("min-w-0 truncate", props.waiting && "text-warning-foreground")}
    >
      {props.children}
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

/** Rows set apart by space alone. */
export function InboxRows(props: {
  readonly label: string;
  readonly rows: ReadonlyArray<ReactElement>;
  /** The rows are cards, which stand further apart. */
  readonly cards?: boolean;
}) {
  return (
    <div
      role="list"
      aria-label={props.label}
      className={cn("flex w-full flex-col", props.cards ? "gap-2" : "gap-0.5")}
    >
      {props.rows}
    </div>
  );
}

/** A labelled group of rows, with how many it has. */
export function InboxGroup(props: {
  readonly label: string;
  readonly rows: ReadonlyArray<ReactElement>;
  /** How many the group has, when `rows` are only the first of them. */
  readonly count?: number;
  readonly cards?: boolean;
  /** Set on a group that starts closed; true holds it open. */
  readonly fold?: boolean;
}) {
  const rowsId = useId();
  const [opened, setOpened] = useState(false);
  const shown = props.fold === undefined || props.fold || opened;
  const heading = (
    <>
      <h2 className="min-w-0 truncate">{props.label}</h2>
      <span className="shrink-0 tabular-nums">{props.count ?? props.rows.length}</span>
    </>
  );
  const headingClass =
    "flex items-center gap-2 px-3 pb-1 font-medium text-muted-foreground text-xs";
  return (
    <section aria-label={props.label} className="w-full">
      {props.fold === undefined ? (
        <div data-inbox-group-header className={headingClass}>
          {heading}
        </div>
      ) : (
        <button
          type="button"
          data-inbox-group-header
          aria-expanded={shown}
          aria-controls={rowsId}
          disabled={props.fold}
          className={cn(
            headingClass,
            "cursor-pointer rounded-md outline-none transition-colors enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          )}
          onClick={() => setOpened(!opened)}
        >
          {heading}
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5 motion-safe:transition-transform", shown && "rotate-90")}
          />
        </button>
      )}
      <div id={rowsId}>
        {shown ? (
          <InboxRows label={props.label} rows={props.rows} cards={props.cards ?? false} />
        ) : null}
      </div>
    </section>
  );
}
