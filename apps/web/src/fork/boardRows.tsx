import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { T, useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  SendIcon,
  SplitIcon,
  ListTodoIcon,
  ChevronDownIcon,
  PinIcon,
} from "lucide-react";
import {
  Fragment,
  memo,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
} from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { RelativeTime } from "~/components/RelativeTime";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { CollapsibleSectionHeader } from "~/components/ui/collapsible-section-header";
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
import { Separator } from "~/components/ui/separator";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { usePrimarySettings } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { formatShortTimestamp } from "~/timestampFormat";

import {
  BOARD_GROUPINGS,
  NO_TAG_FILTER,
  boardDeskColors,
  boardRunningSince,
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
  type BoardTagFacets,
  type BoardProjectInput,
  type BoardTagFilter,
  type BoardThreadInput,
  type BoardThreadRef,
  type BoardTodayRow,
  type BoardUrgency,
} from "./board.logic";
import { boardStartLabel, DeskBadge } from "./boardBadges";
import type { BoardData, BoardItem } from "./boardData";
import { InboxCountChip } from "./InboxCountChip";
import { RUNNING_TEXT_CLASS } from "./runningLook";

export type ThreadOpener = (thread: BoardThreadInput, full?: boolean) => void;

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

const MENU_CHEVRON_CLASS = "size-3 shrink-0 text-muted-foreground/70";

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
              <ChevronDownIcon aria-hidden className={MENU_CHEVRON_CLASS} />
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
        <ChevronDownIcon aria-hidden className={MENU_CHEVRON_CLASS} />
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

/** A section's title and count, as every section of the Board and Home heads itself. */
export function BoardSectionTitle(props: { title: string; count?: number; children?: ReactNode }) {
  return (
    <h2 className="flex min-h-6 min-w-0 items-center gap-2 text-sm font-medium">
      <span className="truncate">{props.title}</span>
      {props.count === undefined ? null : (
        <Badge size="sm" variant="secondary">
          {props.count}
        </Badge>
      )}
      {props.children}
    </h2>
  );
}

/** The official section fold with a title and count, for a list that starts folded. */
export function BoardFoldButton({
  title,
  icon,
  count,
  ...button
}: Omit<ComponentProps<typeof CollapsibleSectionHeader>, "children" | "title"> & {
  title: string;
  icon?: ReactNode;
  count: number;
}) {
  return (
    <CollapsibleSectionHeader {...button}>
      <span className="flex items-center gap-2 [&_svg]:size-3.5">
        {icon}
        {title}
        <span className="tabular-nums opacity-70">{count}</span>
      </span>
    </CollapsibleSectionHeader>
  );
}

export function BoardSection(props: {
  title: string;
  count: number;
  /** Shown instead of the rows; null when there are rows. */
  empty: ReactNode;
  /** The children are headed groups, set apart by space instead of a line. */
  grouped?: boolean;
  children: ReactNode;
  /** Below the rows or the empty note, such as the Not ready and Later folds. */
  footer?: ReactNode;
}) {
  return (
    <section className="@container/rows flex min-w-0 flex-col gap-2">
      <div className="px-3">
        <BoardSectionTitle title={props.title} count={props.count} />
      </div>
      {props.empty !== null ? (
        <p className="px-3 text-muted-foreground text-sm">{props.empty}</p>
      ) : (
        <div className={props.grouped ? "flex flex-col gap-3 pt-1" : ROW_LIST_CLASS}>
          {props.children}
        </div>
      )}
      {props.footer}
    </section>
  );
}

export const ROW_LIST_CLASS = "flex flex-col divide-y divide-border";
const ROW_CLASS =
  "flex w-full min-w-0 items-start gap-2 rounded-md px-3 py-2.5 text-left outline-none group-hover/row:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current=true]:bg-accent";
const ROW_ICON_CLASS =
  "flex h-5 w-4 shrink-0 items-center justify-center text-muted-foreground [&_svg:not([class*='size-'])]:size-4";
const ROW_TIME_CLASS =
  "flex h-5 shrink-0 items-center whitespace-nowrap text-2xs text-muted-foreground tabular-nums";
/** Rows scrolled out of view skip layout and paint; the size stands in until one is shown. */
const ROW_BOX_CLASS =
  "group/row relative min-w-0 [contain-intrinsic-size:auto_3.75rem] [content-visibility:auto]";

/** One live, running or pinned thread. Memoized: pass values that keep their identity. */
export const BoardThreadRow = memo(function BoardThreadRow(props: {
  thread: BoardThreadInput;
  projectName: string | null;
  /** Null hides it, while one environment is connected. */
  environmentLabel?: string | null | undefined;
  selected: boolean;
  /** What a live thread waits on, or that it runs; null for a pinned one. */
  state: BoardUrgency | "running" | null;
  onOpen: ThreadOpener;
}) {
  const gt = useGT();
  const { thread, projectName, environmentLabel, state, onOpen } = props;
  return (
    <div className={ROW_BOX_CLASS}>
      <button
        type="button"
        data-board-row={boardThreadKey(thread)}
        aria-current={props.selected || undefined}
        className={ROW_CLASS}
        onClick={(event: MouseEvent) => onOpen(thread, opensFullThread(event))}
        onDoubleClick={() => onOpen(thread, true)}
      >
        <span className={ROW_ICON_CLASS}>
          {state === "running" ? (
            <span className={cn("inline-flex", RUNNING_TEXT_CLASS)}>
              <Spinner size="sm" />
            </span>
          ) : state === null ? (
            <PinIcon />
          ) : (
            <UrgencyDot urgency={state} />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col items-start gap-x-3 gap-y-1 @md/rows:flex-row">
          <span className="flex max-w-full min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-sm leading-5">
              {thread.title.trim() === "" ? gt`Untitled thread` : thread.title}
            </span>
            {projectName === null && !environmentLabel ? null : (
              <span className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
                {projectName === null ? null : <span className="truncate">{projectName}</span>}
                {environmentLabel ? (
                  <Badge size="sm" variant="outline">
                    {environmentLabel}
                  </Badge>
                ) : null}
              </span>
            )}
          </span>
          {state === null || state === "running" ? null : (
            <span className="flex @md/rows:h-5 @md/rows:items-center">
              <UrgencyBadge urgency={state} />
            </span>
          )}
        </span>
        <span data-board-time className={ROW_TIME_CLASS}>
          <RelativeTime
            timestamp={state === "running" ? boardRunningSince(thread) : thread.updatedAt}
          />
        </span>
      </button>
    </div>
  );
});

/** One Board item. Memoized by content, since each read of the board makes every item anew. */
export const BoardItemListRow = memo(function BoardItemListRow(props: {
  itemKey: string;
  item: BoardItem;
  deskName: string;
  color: string | undefined;
  domainLabel: string | null;
  showDesk: boolean;
  /** The grouping whose heading the row sits under, which the row doesn't repeat. */
  heading?: BoardGrouping | undefined;
  brief?: boolean;
  featured?: boolean;
  selected: boolean;
  /** Whether the item's desk has a thread here for `onOpenDesk` to open. */
  hasDeskThread: boolean;
  onOpen: (itemKey: string) => void;
  onOpenDesk: (itemKey: string) => void;
}) {
  const gt = useGT();
  const { itemKey, item, deskName, heading, hasDeskThread, onOpen, onOpenDesk } = props;
  const Icon = item.type === "send" ? SendIcon : item.type === "decide" ? SplitIcon : ListTodoIcon;
  const when =
    item.when === "anytime" && item.startsAt !== null
      ? boardStartLabel(item.startsAt, gt)
      : heading === "priority"
        ? null
        : item.when === "now"
          ? gt({ context: "board item priority" })`Do now`
          : item.when === "anytime"
            ? gt({ context: "board item timing" })`Anytime`
            : null;
  const meta = [
    { key: "domain", label: heading === "domain" ? null : props.domainLabel },
    {
      key: "type",
      label:
        heading === "type" || (props.brief && item.type === "do")
          ? null
          : boardItemTypeLabel(item.type, gt),
    },
    {
      key: "when",
      label: when,
      className: item.when === "now" ? "text-warning-foreground" : undefined,
    },
    ...(props.brief
      ? []
      : item.labels.map((label) => ({ key: `label:${label}`, label: `#${label}` }))),
  ].filter((part) => part.label);
  const showDesk = props.showDesk && heading !== "bot";
  // The desk action sits over the time column on hover, so every row's time ends at one x.
  return (
    <div className={ROW_BOX_CLASS}>
      <button
        type="button"
        data-board-row={itemKey}
        aria-current={props.selected || undefined}
        className={cn(ROW_CLASS, item.banner !== null && "opacity-75")}
        onClick={(event: MouseEvent) => {
          if (hasDeskThread && opensFullThread(event)) onOpenDesk(itemKey);
          else onOpen(itemKey);
        }}
        onDoubleClick={hasDeskThread ? () => onOpenDesk(itemKey) : undefined}
      >
        <span className={ROW_ICON_CLASS}>
          <Icon />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span
            className={
              props.featured
                ? "text-base font-semibold leading-snug text-balance"
                : "line-clamp-2 text-sm leading-5"
            }
          >
            {plainBoardText(item.ask)}
          </span>
          {item.summary && (
            <span
              className={cn(
                "text-muted-foreground",
                props.featured
                  ? "line-clamp-4 text-sm"
                  : props.brief
                    ? "line-clamp-1 text-xs"
                    : "line-clamp-2 text-sm leading-5",
              )}
            >
              {plainBoardText(item.summary)}
            </span>
          )}
          {!showDesk && meta.length === 0 ? null : (
            <span data-board-meta className="truncate text-2xs text-muted-foreground">
              {showDesk && (
                <>
                  <span
                    aria-hidden
                    className="mr-1.5 inline-block size-1.5 rounded-full align-middle"
                    style={{ backgroundColor: props.color }}
                  />
                  {deskName}
                </>
              )}
              {meta.map((part, index) => (
                <Fragment key={part.key}>
                  {index > 0 || showDesk ? " · " : null}
                  <span className={part.className}>{part.label}</span>
                </Fragment>
              ))}
            </span>
          )}
        </span>
        <span
          data-board-time
          className={cn(
            ROW_TIME_CLASS,
            hasDeskThread &&
              "group-hover/row:opacity-0 group-has-[[data-desk-action]:focus-within]/row:opacity-0",
          )}
        >
          {item.checked === null ? null : <CheckedTime timestamp={item.checked} />}
        </span>
      </button>
      {hasDeskThread ? (
        <span
          data-desk-action
          className="absolute top-2 right-3 flex opacity-0 focus-within:opacity-100 group-hover/row:opacity-100"
        >
          <SharedTooltipTrigger
            label={gt`Open in ${{ desk: deskName }}`}
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={gt`Open in ${{ desk: deskName }}`}
                onClick={() => onOpenDesk(itemKey)}
              />
            }
          >
            <ArrowUpRightIcon />
          </SharedTooltipTrigger>
        </span>
      ) : null}
    </div>
  );
}, Equal.equals);

/** When a desk last checked an item, with the full wording on hover. */
function CheckedTime({ timestamp }: { timestamp: string }) {
  const gt = useGT();
  const relative = useRelativeTimeState(timestamp);
  if (relative.status !== "relative") return null;
  return (
    <SharedTooltipTrigger
      render={<span />}
      label={gt({
        context: "when a bot last checked a board item",
      })`Checked ${{ when: relative.label }}`}
    >
      {relative.label}
    </SharedTooltipTrigger>
  );
}

/** What waits on the user, as the Inbox names it. */
export const needsYouLabel = (gt: ReturnType<typeof useGT>) =>
  gt({ context: "inbox tab of asks waiting on the user" })`Needs you`;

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

/** What Needs you says when it lists nothing; null while it lists something. */
export function boardNeedsYouEmpty(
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

/** A sub-header inside Needs you, headed as the pull request list heads its groups. */
export function BoardGroupHeader(props: {
  label: string;
  count: number;
  color?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div role="group" aria-label={props.label}>
      <h3 className="flex items-center gap-2 px-3 pb-1 text-xs font-medium text-muted-foreground/70">
        {props.color === undefined ? null : (
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full"
            style={{ background: props.color }}
          />
        )}
        <span className="truncate">{props.label}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground/50">{props.count}</span>
        <Separator aria-hidden className="min-w-2 flex-1" />
      </h3>
      <div className={ROW_LIST_CLASS}>{props.children}</div>
    </div>
  );
}

/** A folded list below Needs you: items not ready yet, or parked for later. */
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
  renderRow: (row: BoardItemRow) => ReactNode;
}) {
  const holdsSelection = props.rows.some((row) => row.key === props.selectedKey);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(props.defaultOpen ?? false);
  const open = props.open ?? uncontrolledOpen;
  const setOpen = props.onOpenChange ?? setUncontrolledOpen;
  // Stays open once it held the selection, so closing that item leaves its row to take focus.
  if (holdsSelection && !open) setOpen(true);
  return (
    <div>
      <div className="px-1">
        <BoardFoldButton
          ref={(button) => props.reveal?.(button, () => setOpen(true))}
          data-board-row={`fold:${props.label}`}
          expanded={open}
          title={props.label}
          icon={props.icon}
          count={props.rows.length}
          onClick={() => setOpen(!open)}
        />
      </div>
      {open ? (
        <div className={ROW_LIST_CLASS}>{props.rows.map((row) => props.renderRow(row))}</div>
      ) : null}
    </div>
  );
}

/**
 * The Board's Today rows, for the Board page and the Inbox's Running: each with its desk's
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
  const desks = new Map(
    [...new Set(props.rows.map(({ desk }) => desk))].map((desk) => {
      const thread = findDeskThreadRef(desk, props.projects, props.threads);
      const context = boardTodayContext(desk, thread, props.threads, props.fallbackEnvironmentId);
      return [desk.slug, { thread, ...context }] as const;
    }),
  );
  const openFile = useStableCallback((slug: string, path: string, line: number | undefined) => {
    const thread = desks.get(slug)?.thread;
    if (!thread) return;
    useRightPanelStore.getState().openFile(toScopedRef(thread), path, line);
    props.onOpenThread(thread);
  });
  const times = boardTodayTimes(props.rows, timestampFormat);
  return props.rows.map((row, index) => {
    const desk = desks.get(row.desk.slug);
    const mediaThread = desk?.mediaThread ?? null;
    return (
      <TodayRow
        key={row.key}
        text={row.event.text}
        desk={row.desk.slug}
        deskName={props.showDesk ? row.desk.name : null}
        color={deskColors.get(row.desk.slug)}
        time={times?.[index] ?? null}
        environmentId={desk?.environmentId ?? null}
        mediaThreadKey={mediaThread === null ? null : scopedThreadKey(toScopedRef(mediaThread))}
        panelKey={props.panelRef === null ? null : scopedThreadKey(props.panelRef)}
        boardItemCards={props.boardItemCards}
        onOpenFile={desk?.thread ? openFile : null}
      />
    );
  });
}

const toScopedRef = (ref: BoardThreadRef) =>
  scopeThreadRef(EnvironmentId.make(ref.environmentId), ThreadId.make(ref.threadId));

/** Each row's time of day, or null when none has one, so the list keeps no empty time column. */
export function boardTodayTimes(
  rows: ReadonlyArray<BoardTodayRow>,
  timestampFormat: TimestampFormat,
): ReadonlyArray<string> | null {
  const times = rows.map((row) => formatShortTimestamp(row.event.t, timestampFormat));
  return times.some((time) => time !== "") ? times : null;
}

/** One logged event. Memoized, since its text is Markdown: pass keys instead of thread refs. */
export const TodayRow = memo(function TodayRow(props: {
  text: string;
  desk: string;
  /** Null hides the desk, while the list shows only one. */
  deskName: string | null;
  color: string | undefined;
  /** Null when no row of the list has a time; "" when only this one has none. */
  time: string | null;
  environmentId: string | null;
  mediaThreadKey: string | null;
  /** The Board panel's entry that pull request links open in. */
  panelKey: string | null;
  /** Opens a file link in the desk's thread; null leaves it to the default app. */
  onOpenFile: ((desk: string, path: string, line: number | undefined) => void) | null;
  boardItemCards?: boolean | undefined;
}) {
  const { desk, onOpenFile } = props;
  return (
    <div className="flex min-w-0 items-start gap-2 px-3 py-2 text-sm leading-5">
      {props.time === null ? null : (
        <span className={cn(ROW_TIME_CLASS, "w-14")}>{props.time}</span>
      )}
      {props.deskName === null ? null : (
        <DeskBadge desk={{ name: props.deskName }} color={props.color} className="mt-0.5" />
      )}
      <div className="min-w-0 flex-1">
        <ChatMarkdown
          inline
          text={rewriteBoardThreadLinks(props.text)}
          cwd={undefined}
          environmentId={
            props.environmentId === null ? undefined : EnvironmentId.make(props.environmentId)
          }
          mediaThreadRef={parseScopedThreadKey(props.mediaThreadKey ?? "") ?? undefined}
          pullRequestPanelRef={parseScopedThreadKey(props.panelKey ?? "") ?? undefined}
          onOpenFileInPanel={
            onOpenFile === null ? undefined : (path, line) => onOpenFile(desk, path, line)
          }
          boardItemCards={props.boardItemCards}
        />
      </div>
    </div>
  );
});

function UrgencyDot({ urgency }: { urgency: BoardUrgency }) {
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

function UrgencyBadge({ urgency }: { urgency: BoardUrgency }) {
  switch (urgency) {
    case "approval":
      return (
        <Badge size="sm" variant="warning">
          <T context="a live thread waits on the user's approval">Live approval</T>
        </Badge>
      );
    case "input":
      return (
        <Badge size="sm" variant="info">
          <T>Input needed</T>
        </Badge>
      );
    case "plan":
      return (
        <Badge size="sm" variant="success">
          <T>Plan ready</T>
        </Badge>
      );
  }
}
