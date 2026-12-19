import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  SendIcon,
  SplitIcon,
  ListTodoIcon,
  ChevronDownIcon,
  ChevronRightIcon,
} from "lucide-react";
import { useState, type MouseEvent, type ReactNode } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { RelativeTime } from "~/components/RelativeTime";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuItemDetail,
  MenuCheckboxItem,
  MenuSeparator,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "~/components/ui/menu";

import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { usePrimarySettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { formatShortTimestamp } from "~/timestampFormat";

import {
  BOARD_GROUPINGS,
  NO_TAG_FILTER,
  boardDeskColors,
  boardItemDomain,
  boardThreadKey,
  boardTodayContext,
  findDeskThreadRef,
  isBoardTagFilterActive,
  opensFullThread,
  plainBoardText,
  rewriteBoardThreadLinks,
  type BoardGrouping,
  type BoardItemGroup,
  type BoardItemRow,
  type BoardRow,
  type BoardTagFacets,
  type BoardProjectInput,
  type BoardTagFilter,
  type BoardThreadInput,
  type BoardThreadRef,
  type BoardTodayRow,
  type BoardUrgency,
} from "./board.logic";
import { boardStartLabel, DeskBadge } from "./boardBadges";
import type { BoardData } from "./boardData";
import { InboxCountChip } from "./InboxCountChip";
import { IconAction } from "./boardPanels";

export type ThreadOpener = (thread: BoardThreadInput, full: boolean) => void;

const BOARD_GROUPING_KEY = "t3code:fork:board-grouping";
const BoardGroupingSchema = Schema.Literals(BOARD_GROUPINGS);

/** How ready items group, one choice per Mac for the Board page and every Board tab. */
export function useBoardGrouping() {
  return useLocalStorage<BoardGrouping, BoardGrouping>(
    BOARD_GROUPING_KEY,
    "priority",
    BoardGroupingSchema,
  );
}

const BOARD_TAG_FILTER_KEY = "t3code:fork:board-tag-filter";
const BoardTagFilterSchema = Schema.Struct({
  domains: Schema.Array(Schema.String),
  labels: Schema.Array(Schema.String),
});

/** The domain and label picks, one choice per Mac for the Board page and every Board tab. */
export function useBoardTagFilter() {
  return useLocalStorage<BoardTagFilter, typeof BoardTagFilterSchema.Encoded>(
    BOARD_TAG_FILTER_KEY,
    NO_TAG_FILTER,
    BoardTagFilterSchema,
  );
}

export function BoardTagMenus({
  showCounts = true,
  countChips = false,
  facets,
  filter,
  onChange,
}: {
  showCounts?: boolean;
  /** Counts as the Inbox's count chips. */
  countChips?: boolean;
  facets: BoardTagFacets;
  filter: BoardTagFilter;
  onChange: (next: BoardTagFilter) => void;
}) {
  const gt = useGT();
  return (
    <>
      {(["domains", "labels"] as const).map((key) => {
        const domains = key === "domains";
        const label = domains ? gt`Filter by domain` : gt`Filter by label`;
        const all = domains
          ? gt({ context: "board filter for every domain's items" })`All domains`
          : gt({ context: "board filter for items with any label" })`All labels`;
        const options = domains
          ? facets.domains.map(({ domain, count }) => ({
              value: domain.slug,
              title: domain.label,
              count,
              color: domain.color,
            }))
          : facets.labels.map(({ label, count }) => ({
              value: label,
              title: "#" + label,
              count,
              color: null,
            }));
        const picked = filter[key];
        if (!options.length) return null;
        const names = options.filter((o) => picked.includes(o.value)).map((o) => o.title);
        const title = names.length
          ? names[0] + (names.length > 1 ? " +" + (names.length - 1) : "")
          : all;
        return (
          <Menu key={key}>
            <MenuTrigger
              aria-label={label + ": " + title}
              render={<Button size="sm" variant={picked.length ? "secondary" : "ghost"} />}
            >
              <span className="max-w-32 truncate">{title}</span>
              <ChevronDownIcon />
            </MenuTrigger>
            <MenuPopup
              align="start"
              className="max-h-80 overflow-y-auto [&_[role=menuitemcheckbox]]:cursor-pointer"
            >
              <MenuCheckboxItem
                closeOnClick={false}
                checked={!picked.length}
                onCheckedChange={() => onChange({ ...filter, [key]: [] })}
              >
                {all}
              </MenuCheckboxItem>
              <MenuSeparator />
              {options.map((o) => (
                <MenuCheckboxItem
                  key={o.value}
                  checked={picked.includes(o.value)}
                  closeOnClick={false}
                  onCheckedChange={(checked) =>
                    onChange({
                      ...filter,
                      [key]: checked ? [...picked, o.value] : picked.filter((v) => v !== o.value),
                    })
                  }
                >
                  {o.color && (
                    <span className="size-2 rounded-full" style={{ background: o.color }} />
                  )}
                  {o.title}
                  {showCounts && (
                    <MenuItemDetail>
                      {countChips ? <InboxCountChip count={o.count} /> : o.count}
                    </MenuItemDetail>
                  )}
                </MenuCheckboxItem>
              ))}
            </MenuPopup>
          </Menu>
        );
      })}
    </>
  );
}

interface BoardHeaderMenuOption<Value extends string> {
  readonly value: Value;
  readonly label: string;
  /** The option's live count, or a short status. */
  readonly detail?: number | string;
  readonly warn?: boolean;
  readonly error?: boolean;
}

/** A compact `Label: Value ▾` menu for the Board's header. */
export function BoardHeaderMenu<Value extends string>(props: {
  label: string;
  compact?: boolean;
  /** Shows the pick as a filter that is on, as the tag menus do. */
  active?: boolean;
  value: Value;
  options: ReadonlyArray<BoardHeaderMenuOption<Value>>;
  onChange: (value: Value) => void;
}) {
  const current = props.options.find((option) => option.value === props.value) ?? props.options[0];
  if (!current) return null;
  return (
    <Menu>
      <MenuTrigger
        aria-label={`${props.label}: ${current.label}`}
        render={
          <Button
            variant={props.active ? "secondary" : props.compact ? "ghost" : "outline"}
            size="sm"
          />
        }
        className="min-w-0 shrink-0"
      >
        {!props.compact && <span className="text-muted-foreground">{props.label}:</span>}
        <span className="truncate">{current.label}</span>
        <ChevronDownIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/70" />
      </MenuTrigger>
      <MenuPopup align="end" side="bottom" className="[&_[role=menuitemradio]]:cursor-pointer">
        <MenuRadioGroup value={props.value} onValueChange={(next) => props.onChange(next as Value)}>
          {props.options.map((option) => (
            <MenuRadioItem key={option.value} value={option.value} closeOnClick>
              <span className="flex min-w-0 items-center">
                <span className="min-w-0 truncate">{option.label}</span>
                {option.detail === undefined || (option.detail === 0 && !props.compact) ? null : (
                  <MenuItemDetail>
                    <span
                      className={cn(
                        option.error && "text-destructive-foreground",
                        option.warn && "text-warning-foreground",
                      )}
                    >
                      {option.detail}
                    </span>
                  </MenuItemDetail>
                )}
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

export function BoardSection(props: {
  title: string;
  count: number;
  /** Shown instead of the rows; null when there are rows. */
  empty: ReactNode;
  children: ReactNode;
  /** Below the rows or the empty note, such as the Not ready and Later folds. */
  footer?: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-3 ">
      <h2 className="flex items-center gap-2 px-3 text-base font-semibold tracking-tight">
        {props.title}
        <span className="text-sm font-normal text-muted-foreground tabular-nums">
          {props.count}
        </span>
      </h2>
      {props.empty !== null ? (
        <p className="px-3 text-muted-foreground text-sm">{props.empty}</p>
      ) : (
        <div className="flex flex-col divide-y divide-border/60">{props.children}</div>
      )}
      {props.footer ? <div className="flex flex-col gap-0.5">{props.footer}</div> : null}
    </section>
  );
}

const ROW_CLASS =
  "flex w-full min-w-0 items-center gap-3 rounded-md px-3 py-2 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

export function BoardThreadRow(props: {
  row: BoardRow;
  showEnvironment: boolean;
  environmentLabels: ReadonlyMap<string, string>;
  selectedKey: string | null;
  onOpen: ThreadOpener;
  leading?: ReactNode;
  status?: ReactNode;
  timestamp: string;
}) {
  const gt = useGT();
  const { thread, projectName } = props.row;
  const selected = props.selectedKey === boardThreadKey(thread);
  const environmentLabel = props.showEnvironment
    ? (props.environmentLabels.get(thread.environmentId) ?? null)
    : null;
  return (
    <button
      type="button"
      data-board-row={boardThreadKey(thread)}
      aria-current={selected || undefined}
      className={cn(ROW_CLASS, selected && "bg-accent")}
      onClick={(event: MouseEvent) => props.onOpen(thread, opensFullThread(event))}
      onDoubleClick={() => props.onOpen(thread, true)}
    >
      <span className="flex size-4 shrink-0 items-center justify-center">{props.leading}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate font-medium text-sm">
          {thread.title.trim() === "" ? gt`Untitled thread` : thread.title}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
          {projectName === null ? null : <span className="truncate">{projectName}</span>}
          {environmentLabel === null ? null : (
            <Badge size="sm" variant="outline" className="shrink-0">
              {environmentLabel}
            </Badge>
          )}
        </span>
      </span>
      {props.status}
      <span
        data-board-time
        className="w-14 shrink-0 text-right text-muted-foreground text-xs tabular-nums"
      >
        <RelativeTime timestamp={props.timestamp} />
      </span>
    </button>
  );
}

export interface BoardItemListRowProps {
  brief?: boolean;
  featured?: boolean;
  row: BoardItemRow;
  color: string | undefined;
  showDesk: boolean;
  /** Off while the row sits under its domain's heading. */
  showDomain: boolean;
  selected: boolean;
  onOpen: () => void;
  /** Opens the desk's bot thread full screen; null when the desk has no thread here. */
  onOpenDesk: (() => void) | null;
}

export function BoardItemListRow(props: BoardItemListRowProps) {
  const gt = useGT();
  const { item, desk } = props.row;
  const { onOpenDesk } = props;
  const domain = props.showDomain ? boardItemDomain(desk, item) : null;
  const Icon = item.type === "send" ? SendIcon : item.type === "decide" ? SplitIcon : ListTodoIcon;
  // The desk action sits over the time column on hover, so every row's time ends at one x.
  return (
    <div
      className={cn(
        "group/row relative flex min-w-0 items-center rounded-lg",
        props.featured ? "hover:bg-foreground/5" : "hover:bg-accent/65",
        props.selected && "bg-accent",
      )}
    >
      <button
        type="button"
        data-board-row={props.row.key}
        aria-current={props.selected || undefined}
        className={cn(
          ROW_CLASS,
          "items-start py-3 hover:bg-transparent",
          item.banner !== null && "opacity-75",
        )}
        onClick={(event: MouseEvent) => {
          if (onOpenDesk !== null && opensFullThread(event)) onOpenDesk();
          else props.onOpen();
        }}
        onDoubleClick={onOpenDesk ?? undefined}
      >
        <span className="mt-0.5 grid size-5 shrink-0 place-items-center text-muted-foreground">
          <Icon className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span
            className={
              props.featured
                ? "text-lg font-semibold leading-snug tracking-tight text-balance"
                : "line-clamp-2 text-sm leading-5 font-medium"
            }
          >
            {plainBoardText(item.ask)}
          </span>
          {item.summary && (
            <span
              className={
                props.featured
                  ? "line-clamp-4 text-sm leading-relaxed text-foreground/80"
                  : props.brief
                    ? "line-clamp-1 text-xs text-muted-foreground"
                    : "line-clamp-2 text-sm leading-5 text-muted-foreground"
              }
            >
              {plainBoardText(item.summary)}
            </span>
          )}
          <span className="mt-1 flex min-w-0 items-center gap-2 overflow-hidden text-2xs text-muted-foreground whitespace-nowrap">
            {props.showDesk && (
              <span className="flex items-center gap-1.5 font-medium text-foreground/80">
                <span className="size-1.5 rounded-full" style={{ backgroundColor: props.color }} />
                {desk.name}
              </span>
            )}
            {domain && <span>{domain.label}</span>}
            {(!props.brief || item.type !== "do") && (
              <span>{boardItemTypeLabel(item.type, gt)}</span>
            )}
            {item.when === "now" ? (
              <span className="text-warning-foreground dark:text-board-decision">{gt({
                context: "board item priority",
              })`Do now`}</span>
            ) : item.when === "anytime" ? (
              <span>
                {item.startsAt === null
                  ? gt({ context: "board item timing" })`Anytime`
                  : boardStartLabel(item.startsAt, gt)}
              </span>
            ) : null}
            {!props.brief &&
              item.labels.map((label) => (
                <span key={label} className="text-muted-foreground">
                  #{label}
                </span>
              ))}
            {!props.brief && (
              <span className="truncate font-mono text-muted-foreground">{item.id}</span>
            )}
          </span>
        </span>
        <span
          data-board-time
          className={cn(
            "shrink-0 text-right text-muted-foreground text-2xs tabular-nums",
            onOpenDesk !== null &&
              "group-hover/row:opacity-0 group-has-[[data-desk-action]:focus-within]/row:opacity-0",
          )}
        >
          {item.checked === null ? null : <CheckedTime timestamp={item.checked} />}
        </span>
      </button>
      {onOpenDesk === null ? null : (
        <span
          data-desk-action
          className="absolute top-1/2 right-3 flex -translate-y-1/2 opacity-0 focus-within:opacity-100 group-hover/row:opacity-100"
        >
          <IconAction label={gt`Open in ${{ desk: desk.name }}`} onClick={onOpenDesk}>
            <ArrowUpRightIcon />
          </IconAction>
        </span>
      )}
    </div>
  );
}

/** When a desk last checked an item, with the full wording on hover. */
function CheckedTime({ timestamp }: { timestamp: string }) {
  const gt = useGT();
  const relative = useRelativeTimeState(timestamp);
  if (relative.status !== "relative") return null;
  return (
    <Tooltip>
      <TooltipTrigger render={<span />}>{relative.label}</TooltipTrigger>
      <TooltipPopup side="top">
        {gt({
          context: "when a bot last checked a board item",
        })`Checked ${{ when: relative.label }}`}
      </TooltipPopup>
    </Tooltip>
  );
}

/** A Board item's type as the Board and the Inbox name it: Send, Decide or Do. */
export function boardItemTypeLabel(type: string, gt: ReturnType<typeof useGT>): string {
  return type === "send"
    ? gt({ context: "board item type" })`Send`
    : type === "decide"
      ? gt({ context: "board item type" })`Decide`
      : type === "do"
        ? gt({ context: "board item type" })`Do`
        : type;
}

export function boardGroupLabel(group: BoardItemGroup, gt: ReturnType<typeof useGT>): string {
  if (group.desk !== null) return group.desk.name;
  if (group.domain !== null) return group.domain.label;
  switch (group.id) {
    case "now":
      return gt({ context: "board item priority" })`Do now`;
    case "anytime":
      return gt({ context: "board item priority" })`Anytime`;
    case "send":
    case "decide":
    case "do":
      return boardItemTypeLabel(group.id, gt);
    case null:
    case "":
      return gt({ context: "board items without a priority or type" })`Other`;
    default:
      return group.id;
  }
}

export function boardGroupColor(
  group: BoardItemGroup,
  deskColors: ReadonlyMap<string, string>,
): string | undefined {
  if (group.desk !== null) return deskColors.get(group.desk.slug);
  return group.domain?.color;
}

/** What Needs me says when it lists nothing; null while it lists something. */
export function boardNeedsMeEmpty(
  gt: ReturnType<typeof useGT>,
  count: number,
  tagFilter: BoardTagFilter,
  hasFolds: boolean,
): string | null {
  if (count > 0) return null;
  if (isBoardTagFilterActive(tagFilter)) {
    return hasFolds
      ? gt`Nothing matching the filters is ready right now.`
      : gt`Nothing here matches the filters.`;
  }
  return hasFolds ? gt`Nothing is ready for you right now.` : gt`Nothing is waiting on you.`;
}

/** A sub-header inside Needs me, for one priority, type, desk or domain. */
export function BoardGroupHeader(props: {
  label: string;
  count: number;
  color?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5" role="group" aria-label={props.label}>
      <h3 className="mt-1 flex items-center gap-2 rounded-md bg-muted/50 px-3 py-2 text-2xs font-semibold uppercase tracking-widest text-muted-foreground">
        {props.color === undefined ? null : (
          <span aria-hidden className="size-2 rounded-full" style={{ background: props.color }} />
        )}
        {props.label}
        <span className="tabular-nums text-muted-foreground/70">{props.count}</span>
      </h3>
      {props.children}
    </div>
  );
}

/** A folded list below Needs me: items not ready yet, or parked for later. */
export function BoardItemFold(props: {
  label: string;
  icon?: ReactNode;
  rows: ReadonlyArray<BoardItemRow>;
  selectedKey: string | null;
  open?: boolean;
  /** Where an uncontrolled fold starts. */
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  reveal?: (button: HTMLButtonElement | null, expand: () => void) => void;
  rowProps: (row: BoardItemRow) => BoardItemListRowProps;
}) {
  const holdsSelection = props.rows.some((row) => row.key === props.selectedKey);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(props.defaultOpen ?? false);
  const open = props.open ?? uncontrolledOpen;
  const setOpen = props.onOpenChange ?? setUncontrolledOpen;
  // Stays open once it held the selection, so closing that item leaves its row to take focus.
  if (holdsSelection && !open) setOpen(true);
  return (
    <>
      <button
        type="button"
        ref={(button) => props.reveal?.(button, () => setOpen(true))}
        data-board-row={`fold:${props.label}`}
        aria-expanded={open}
        className={cn(ROW_CLASS, "py-1.5 text-muted-foreground text-xs")}
        onClick={() => setOpen(!open)}
      >
        <span className="flex size-4 shrink-0 items-center justify-center">
          <ChevronRightIcon className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        </span>
        <span className="flex items-center gap-1.5">
          {props.icon}
          {props.label}
          <span className="tabular-nums text-muted-foreground/70">{props.rows.length}</span>
        </span>
      </button>
      {open
        ? props.rows.map((row) => <BoardItemListRow key={row.key} {...props.rowProps(row)} />)
        : null}
    </>
  );
}

/**
 * The Board's Today rows, for the Board page and the Inbox's In progress: each with its desk's
 * machine for its links and media (boardTodayContext), and its file links opening in its desk's
 * thread.
 */
export function BoardTodayRows(props: {
  readonly rows: ReadonlyArray<BoardTodayRow>;
  readonly data: BoardData | null;
  readonly showDesk: boolean;
  /** The threads the page shows (the active Space's), for each desk's thread and its media. */
  readonly threads: ReadonlyArray<BoardThreadInput>;
  readonly projects: ReadonlyArray<BoardProjectInput>;
  readonly fallbackEnvironmentId: string | null;
  /** The panel entry that pull request links open in. */
  readonly panelRef: ScopedThreadRef | null;
  readonly onOpenThread: (ref: BoardThreadRef) => void;
  /** False keeps a standalone ask link a link instead of an inline card that answers it. */
  readonly boardItemCards?: boolean;
}) {
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const deskColors = boardDeskColors(props.data);
  const deskThreads = new Map<string, BoardThreadRef | null>();
  const deskThreadOf = (row: BoardTodayRow) => {
    if (!deskThreads.has(row.desk.slug)) {
      deskThreads.set(row.desk.slug, findDeskThreadRef(row.desk, props.projects, props.threads));
    }
    return deskThreads.get(row.desk.slug) ?? null;
  };
  const scoped = (ref: BoardThreadRef) =>
    scopeThreadRef(EnvironmentId.make(ref.environmentId), ThreadId.make(ref.threadId));
  return props.rows.map((row) => {
    const deskThread = deskThreadOf(row);
    const { environmentId, mediaThread } = boardTodayContext(
      row.desk,
      deskThread,
      props.threads,
      props.fallbackEnvironmentId,
    );
    return (
      <TodayRow
        key={row.key}
        row={row}
        color={deskColors.get(row.desk.slug)}
        showDesk={props.showDesk}
        time={formatShortTimestamp(row.event.t, timestampFormat)}
        environmentId={environmentId === null ? null : EnvironmentId.make(environmentId)}
        mediaThreadRef={mediaThread === null ? null : scoped(mediaThread)}
        panelRef={props.panelRef}
        boardItemCards={props.boardItemCards}
        onOpenFile={
          deskThread === null
            ? null
            : (path, line) => {
                useRightPanelStore.getState().openFile(scoped(deskThread), path, line);
                props.onOpenThread(deskThread);
              }
        }
      />
    );
  });
}

export function TodayRow(props: {
  row: BoardTodayRow;
  color: string | undefined;
  showDesk: boolean;
  time: string;
  environmentId: EnvironmentId | null;
  mediaThreadRef: ScopedThreadRef | null;
  /** The Board panel's entry that pull request links open in. */
  panelRef: ScopedThreadRef | null;
  /** Opens a file link in a thread's side panel; null leaves it to the default app. */
  onOpenFile: ((path: string, line: number | undefined) => void) | null;
  boardItemCards?: boolean | undefined;
}) {
  const { row } = props;
  return (
    <div className="flex min-w-0 items-start gap-3 rounded-md px-3 py-1.5 text-sm">
      <span className="w-16 shrink-0 pt-px text-muted-foreground text-xs tabular-nums">
        {props.time}
      </span>
      {props.showDesk ? <DeskBadge desk={row.desk} color={props.color} className="mt-px" /> : null}
      <div className="min-w-0 flex-1 leading-snug">
        <ChatMarkdown
          inline
          text={rewriteBoardThreadLinks(row.event.text)}
          cwd={undefined}
          environmentId={props.environmentId ?? undefined}
          mediaThreadRef={props.mediaThreadRef ?? undefined}
          pullRequestPanelRef={props.panelRef ?? undefined}
          onOpenFileInPanel={props.onOpenFile ?? undefined}
          boardItemCards={props.boardItemCards}
        />
      </div>
    </div>
  );
}

export function UrgencyDot({ urgency }: { urgency: BoardUrgency }) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-2 rounded-full",
        urgency === "approval" ? "bg-warning" : urgency === "input" ? "bg-info" : "bg-success",
      )}
    />
  );
}

export function UrgencyBadge({ urgency }: { urgency: BoardUrgency }) {
  switch (urgency) {
    case "approval":
      return (
        <Badge variant="warning" className="shrink-0">
          <T context="a live thread waits on the user's approval">Live approval</T>
        </Badge>
      );
    case "input":
      return (
        <Badge variant="info" className="shrink-0">
          <T>Input needed</T>
        </Badge>
      );
    case "plan":
      return (
        <Badge variant="success" className="shrink-0">
          <T>Plan ready</T>
        </Badge>
      );
  }
}
