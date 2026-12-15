import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { RelativeTime } from "~/components/RelativeTime";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuItemDetail,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "~/components/ui/menu";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { cn } from "~/lib/utils";

import {
  BOARD_GROUPINGS,
  NO_TAG_FILTER,
  boardItemDomain,
  boardThreadKey,
  isBoardTagFilterActive,
  opensFullThread,
  plainBoardText,
  rewriteBoardThreadLinks,
  type BoardGrouping,
  type BoardItemGroup,
  type BoardItemRow,
  type BoardRow,
  type BoardTagFacets,
  type BoardTagFilter,
  type BoardThreadInput,
  type BoardTodayRow,
  type BoardUrgency,
} from "./board.logic";
import { DeskBadge, DomainBadge, ItemTypeBadge, LabelBadge, WhenBadge } from "./boardBadges";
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

// Not a slug board.py allows, so no domain or label can take the "All" chip's place.
const ALL_TAGS = "*";

/** One row of multi-select chips with an All chip that clears it. */
function BoardTagChipGroup(props: {
  label: string;
  allLabel: string;
  picked: ReadonlyArray<string>;
  onChange: (next: ReadonlyArray<string>) => void;
  children: ReactNode;
}) {
  const { picked } = props;
  return (
    <ToggleGroup
      aria-label={props.label}
      variant="default"
      size="xs"
      multiple
      className="flex-wrap"
      value={picked.length === 0 ? [ALL_TAGS] : [...picked]}
      onValueChange={(next) => {
        if (next.includes(ALL_TAGS) && picked.length > 0) props.onChange([]);
        else props.onChange(next.filter((value) => value !== ALL_TAGS));
      }}
    >
      <Toggle value={ALL_TAGS} variant="pill">
        {props.allLabel}
      </Toggle>
      {props.children}
    </ToggleGroup>
  );
}

export function ChipCount({ count }: { count: number }) {
  return (
    <span
      className={cn(
        "tabular-nums",
        count === 0 ? "text-muted-foreground/60" : "text-muted-foreground",
      )}
    >
      {count}
    </span>
  );
}

/**
 * Domain and label filter chips, each with its ready items. Renders nothing for a board whose
 * desks don't tag their items.
 */
export function BoardTagChips(props: {
  facets: BoardTagFacets;
  filter: BoardTagFilter;
  onChange: (next: BoardTagFilter) => void;
}) {
  const gt = useGT();
  const { facets, filter, onChange } = props;
  return (
    <>
      {facets.domains.length === 0 ? null : (
        <BoardTagChipGroup
          label={gt`Filter by domain`}
          allLabel={gt({ context: "board filter for every domain's items" })`All domains`}
          picked={filter.domains}
          onChange={(domains) => onChange({ ...filter, domains })}
        >
          {facets.domains.map(({ domain, count }) => (
            <Toggle key={domain.slug} value={domain.slug} variant="pill">
              <span
                aria-hidden
                className="size-2 rounded-full"
                style={{ background: domain.color }}
              />
              {domain.label}
              <ChipCount count={count} />
            </Toggle>
          ))}
        </BoardTagChipGroup>
      )}
      {facets.labels.length === 0 ? null : (
        <BoardTagChipGroup
          label={gt`Filter by label`}
          allLabel={gt({ context: "board filter for items with any label" })`All labels`}
          picked={filter.labels}
          onChange={(labels) => onChange({ ...filter, labels })}
        >
          {facets.labels.map(({ label, count }) => (
            <Toggle key={label} value={label} variant="pill">
              <span className="font-mono">#{label}</span>
              <ChipCount count={count} />
            </Toggle>
          ))}
        </BoardTagChipGroup>
      )}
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
        render={<Button variant="outline" size="sm" />}
        className="min-w-0 shrink-0"
      >
        <span className="text-muted-foreground">{props.label}:</span>
        <span className="truncate">{current.label}</span>
        <ChevronDownIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/70" />
      </MenuTrigger>
      <MenuPopup align="end" side="bottom">
        <MenuRadioGroup value={props.value} onValueChange={(next) => props.onChange(next as Value)}>
          {props.options.map((option) => (
            <MenuRadioItem key={option.value} value={option.value} closeOnClick>
              <span className="flex min-w-0 items-center">
                <span className="min-w-0 truncate">{option.label}</span>
                {option.detail === undefined || option.detail === 0 ? null : (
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
    <section className="flex flex-col gap-2">
      <h2 className="flex items-center gap-2 px-3 font-medium text-sm">
        {props.title}
        <span className="text-muted-foreground tabular-nums">{props.count}</span>
      </h2>
      {props.empty !== null ? (
        <p className="px-3 text-muted-foreground text-sm">{props.empty}</p>
      ) : (
        <div className="flex flex-col gap-0.5">{props.children}</div>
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
  // The desk action sits over the time column on hover, so every row's time ends at one x.
  return (
    <div
      className={cn(
        "group/row relative flex min-w-0 items-center rounded-md hover:bg-accent",
        props.selected && "bg-accent",
      )}
    >
      <button
        type="button"
        data-board-row={props.row.key}
        aria-current={props.selected || undefined}
        className={cn(ROW_CLASS, "hover:bg-transparent", item.banner !== null && "opacity-75")}
        onClick={(event: MouseEvent) => {
          if (onOpenDesk !== null && opensFullThread(event)) onOpenDesk();
          else props.onOpen();
        }}
        onDoubleClick={onOpenDesk ?? undefined}
      >
        <span className="flex size-4 shrink-0 items-center justify-center">
          <span
            aria-hidden
            className="size-2 rounded-full"
            style={{ background: props.color } as CSSProperties}
          />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate font-medium text-sm">{plainBoardText(item.ask)}</span>
          <span className="flex min-w-0 items-center gap-1.5 overflow-hidden text-muted-foreground text-xs">
            {props.showDesk ? <DeskBadge desk={desk} color={props.color} /> : null}
            {domain === null ? null : <DomainBadge domain={domain} />}
            <ItemTypeBadge type={item.type} />
            {item.when === "later" ? null : <WhenBadge when={item.when} startsAt={item.startsAt} />}
            {item.labels.map((label) => (
              <LabelBadge key={label} label={label} />
            ))}
            <span className="truncate font-mono">{item.id}</span>
          </span>
        </span>
        <span
          data-board-time
          className={cn(
            "w-14 shrink-0 text-right text-muted-foreground text-xs tabular-nums",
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

export function boardGroupLabel(group: BoardItemGroup, gt: ReturnType<typeof useGT>): string {
  if (group.desk !== null) return group.desk.name;
  if (group.domain !== null) return group.domain.label;
  switch (group.id) {
    case "now":
      return gt({ context: "board item priority" })`Do now`;
    case "anytime":
      return gt({ context: "board item priority" })`Anytime`;
    case "send":
      return gt({ context: "board item type" })`Send`;
    case "decide":
      return gt({ context: "board item type" })`Decide`;
    case "do":
      return gt({ context: "board item type" })`Do`;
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
      <h3 className="flex items-center gap-1.5 px-3 pt-2 pb-0.5 font-medium text-muted-foreground text-xs">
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

export function TodayRow(props: {
  row: BoardTodayRow;
  color: string | undefined;
  showDesk: boolean;
  time: string;
  environmentId: EnvironmentId | null;
  mediaThreadRef: ScopedThreadRef | null;
  /** The Board panel's entry that pull request links open in. */
  panelRef: ScopedThreadRef | null;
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
