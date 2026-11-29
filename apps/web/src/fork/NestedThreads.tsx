import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ContextMenuSource, EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  CalendarClockIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  LayersIcon,
  MessageCircleQuestionIcon,
  ShieldQuestionIcon,
  XIcon,
} from "lucide-react";
import type { KeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent } from "react";

import { ProjectFavicon, type ProjectFaviconProject } from "~/components/ProjectFavicon";
import { Spinner } from "~/components/ui/spinner";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { cn } from "~/lib/utils";
import { useThreadShell } from "~/state/entities";

import { activeChildStatus } from "./hybridThreads.logic";
import {
  sidebarThreadKey,
  type ActiveChildStatus,
  type NestedChildThreads,
  type SidebarBotDrawerGroup,
} from "./sidebarHierarchy";

type Thread = EnvironmentThreadShell;

const STATUS_TONE: Record<ActiveChildStatus, string> = {
  approval: "text-warning-foreground",
  input: "text-indigo-600 dark:text-indigo-300",
  failed: "text-error-foreground",
  working: "text-info-foreground",
};

const STATUS_ICON = {
  approval: ShieldQuestionIcon,
  input: MessageCircleQuestionIcon,
  failed: CircleAlertIcon,
} as const;

function ChildStatusIcon(props: {
  readonly status: ActiveChildStatus;
  readonly className: string;
}) {
  if (props.status === "working") {
    return (
      <span aria-hidden className={cn("inline-flex shrink-0", props.className)}>
        <Spinner aria-hidden role="presentation" className="size-full" />
      </span>
    );
  }
  const Icon = STATUS_ICON[props.status];
  return <Icon aria-hidden className={cn("shrink-0", props.className)} />;
}

function useStatusLabel() {
  const gt = useGT();
  return (status: ActiveChildStatus) =>
    status === "approval"
      ? gt("needs approval", { $context: "background thread status" })
      : status === "input"
        ? gt("needs input", { $context: "background thread status" })
        : status === "failed"
          ? gt("failed", { $context: "background thread status" })
          : gt("working", { $context: "background thread status" });
}

// The pill sits inside the parent's row, so it keeps clicks, keys and drags to itself.
const stopRowEvent = (event: { stopPropagation: () => void }) => event.stopPropagation();
const stopActivationKeys = (event: KeyboardEvent) => {
  if (event.key === "Enter" || event.key === " ") event.stopPropagation();
};

/** On a parent row with active background children: their top status and count, and a chevron. */
export function NestedChildrenPill(props: {
  readonly nested: NestedChildThreads<unknown>;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const statusLabel = useStatusLabel();
  const { nested, expanded } = props;
  const count = nested.threads.length;
  return (
    <button
      type="button"
      data-testid="fork-nested-pill"
      data-status={nested.status}
      aria-expanded={expanded}
      aria-label={gt(
        "{count, plural, one {# active background thread} other {# active background threads}}, {status}",
        { count, status: statusLabel(nested.status) },
      )}
      className={cn(
        "relative z-20 inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-sidebar-border bg-sidebar-control-surface px-1.5 text-2xs font-medium tabular-nums outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        STATUS_TONE[nested.status],
      )}
      onClick={(event) => {
        event.stopPropagation();
        event.preventDefault();
        props.onToggle();
      }}
      onPointerDown={stopRowEvent}
      onDoubleClick={stopRowEvent}
      onKeyDown={stopActivationKeys}
    >
      <ChildStatusIcon status={nested.status} className="size-3" />
      <span>{count}</span>
      <ChevronDownIcon
        aria-hidden
        className={cn(
          "size-3 text-sidebar-muted-foreground transition-transform motion-reduce:transition-none",
          !expanded && "-rotate-90",
        )}
      />
    </button>
  );
}

export interface NestedChildListProps {
  readonly nested: NestedChildThreads<Thread>;
  /** The open thread itself. */
  readonly routeThreadKey: string | null;
  /** The tree row the children belong to, for arrow-key navigation. */
  readonly navigationParent: string;
  readonly showEnvironments: boolean;
  readonly environmentLabelById: ReadonlyMap<EnvironmentId, string | null>;
  readonly onOpen: (ref: ScopedThreadRef) => void;
  readonly onContextMenu: (
    ref: ScopedThreadRef,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  /** Scrolls the open child into view when the route owes a reveal. */
  readonly revealRef?:
    | ((row: HTMLElement, threadKey: string) => (() => void) | undefined)
    | undefined;
}

/** A parent's active children, one compact row each on a connector line. */
function NestedChildList(props: NestedChildListProps & { readonly label: string }) {
  const { nested } = props;
  return (
    <ul
      role="group"
      aria-label={props.label}
      data-testid={`fork-nested-children-${nested.parentKey}`}
      className="relative ms-4.5 me-0.5 flex flex-col"
    >
      {nested.threads.map((thread, index) => (
        <NestedChildRow
          key={sidebarThreadKey(thread)}
          {...props}
          thread={thread}
          last={index === nested.threads.length - 1}
        />
      ))}
    </ul>
  );
}

/** The list item under a parent row that holds its children while the row is open. */
export function NestedChildrenItem(props: NestedChildListProps & { readonly parentTitle: string }) {
  const gt = useGT();
  return (
    <li className="list-none pb-0.5">
      <NestedChildList
        {...props}
        label={gt("Active background threads of {title}", { title: props.parentTitle })}
      />
    </li>
  );
}

function NestedChildRow(props: NestedChildListProps & { readonly thread: Thread; last: boolean }) {
  const gt = useGT();
  const statusLabel = useStatusLabel();
  const ref = scopeThreadRef(props.thread.environmentId, props.thread.id);
  // The list arranges quiet shells; the row reads the live one for its status.
  const thread = useThreadShell(ref) ?? props.thread;
  const key = sidebarThreadKey(thread);
  const status = activeChildStatus(thread) ?? "working";
  const selected = props.routeThreadKey === key;
  const title = thread.title.trim() === "" ? gt("Untitled thread") : thread.title;
  const environmentLabel = props.showEnvironments
    ? (props.environmentLabelById.get(thread.environmentId) ?? null)
    : null;
  const { revealRef } = props;
  return (
    <li className="relative list-none ps-3">
      {/* The connector: a line down the children, ending in an elbow at the last row's middle. */}
      {props.last ? (
        <span
          aria-hidden
          className="pointer-events-none absolute top-0 left-0 h-1/2 w-2 rounded-bl-md border-b border-l border-sidebar-border"
        />
      ) : (
        <>
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-0 border-l border-sidebar-border"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-0 w-2 border-t border-sidebar-border"
          />
        </>
      )}
      <button
        type="button"
        ref={
          selected && revealRef ? (node) => (node ? revealRef(node, key) : undefined) : undefined
        }
        data-sidebar-row={`nested:${key}`}
        data-sidebar-parent={props.navigationParent}
        data-testid="fork-nested-child"
        data-thread-key={key}
        aria-current={selected ? "page" : undefined}
        aria-label={gt("{title}, {status}", { title, status: statusLabel(status) })}
        className={cn(
          "flex h-7 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 text-start text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          selected
            ? "bg-sidebar-row-selected text-sidebar-foreground"
            : "text-sidebar-foreground/85 hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
        )}
        onClick={() => props.onOpen(ref)}
        onContextMenu={(event: ReactMouseEvent) => {
          event.preventDefault();
          props.onContextMenu(
            ref,
            { x: event.clientX, y: event.clientY },
            contextMenuSourceOf(event),
          );
        }}
      >
        <ChildStatusIcon status={status} className={cn("size-3.5", STATUS_TONE[status])} />
        <span className={cn("min-w-0 flex-1 truncate", selected && "font-medium")}>{title}</span>
        {environmentLabel !== null ? (
          <span className="max-w-20 shrink-0 truncate rounded-sm border border-sidebar-border px-1 text-2xs leading-4 text-sidebar-muted-foreground">
            {environmentLabel}
          </span>
        ) : null}
      </button>
    </li>
  );
}

const BADGE_TONE: Record<ActiveChildStatus, string> = {
  approval: "bg-warning-surface text-warning-foreground ring-warning/40",
  input: "bg-indigo-500/15 text-indigo-600 ring-indigo-500/35 dark:text-indigo-300",
  failed: "bg-error-surface text-error-foreground ring-error/40",
  working: "bg-sidebar-control-surface text-info-foreground ring-foreground/10",
};

/** The corner badge on a grid tile with active children; it opens their drawer under the grid. */
export function TileChildrenBadge(props: {
  readonly nested: NestedChildThreads<unknown>;
  readonly open: boolean;
  readonly tileLabel: string;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const statusLabel = useStatusLabel();
  const { nested } = props;
  const count = nested.threads.length;
  return (
    <button
      type="button"
      data-testid={`space-grid-child-badge-${nested.parentKey}`}
      data-status={nested.status}
      aria-expanded={props.open}
      aria-label={gt(
        "{label}: {count, plural, one {# active background thread} other {# active background threads}}, {status}",
        { label: props.tileLabel, count, status: statusLabel(nested.status) },
      )}
      className={cn(
        "absolute top-1 left-1 z-10 inline-flex h-4.5 min-w-4.5 cursor-pointer items-center justify-center gap-0.5 rounded-full px-1 text-2xs font-semibold tabular-nums ring-1 ring-inset outline-none transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none",
        BADGE_TONE[nested.status],
        props.open && "ring-2",
      )}
      onClick={(event) => {
        event.stopPropagation();
        props.onToggle();
      }}
      onPointerDown={(event: PointerEvent) => event.stopPropagation()}
    >
      <ChildStatusIcon status={nested.status} className="size-2.5" />
      <span>{count}</span>
    </button>
  );
}

/** The one tile drawer under the grid: the open tile's active children. */
export function TileChildrenDrawer(
  props: NestedChildListProps & {
    readonly tileLabel: string;
    readonly project: ProjectFaviconProject | null;
    readonly onClose: () => void;
  },
) {
  const gt = useGT();
  const count = props.nested.threads.length;
  return (
    <section
      data-testid="space-grid-children-drawer"
      aria-label={gt("Active background threads of {title}", { title: props.tileLabel })}
      className="mx-2 mb-1.5 rounded-lg border border-sidebar-border bg-sidebar-control-surface/50 pb-1"
    >
      <div className="flex h-7 items-center gap-1.5 ps-2.5 pe-1 text-xs">
        {props.project !== null ? (
          <ProjectFavicon project={props.project} className="size-3.5 shrink-0" />
        ) : null}
        <span className="min-w-0 flex-1 truncate font-medium text-sidebar-foreground">
          {props.tileLabel}
        </span>
        <span className="shrink-0 tabular-nums text-sidebar-muted-foreground">
          {gt("{count} active", { count, $context: "background threads running or waiting" })}
        </span>
        <button
          type="button"
          data-testid="space-grid-children-close"
          aria-label={gt("Close")}
          className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          onClick={props.onClose}
        >
          <XIcon aria-hidden className="size-3.5" />
        </button>
      </div>
      <NestedChildList {...props} label={props.tileLabel} />
    </section>
  );
}

/** A group header inside the Bot / Background drawer: the parent, or Scheduled / Other. */
export function BotDrawerGroupHeader(props: {
  readonly group: SidebarBotDrawerGroup<Thread>;
  readonly project: ProjectFaviconProject | null;
  readonly selected: boolean;
  readonly onToggle: (groupKey: string) => void;
}) {
  const gt = useGT();
  const { group } = props;
  const title =
    group.kind === "scheduled"
      ? gt("Scheduled", { $context: "sidebar group of scheduled-jobs threads" })
      : group.kind === "other"
        ? gt("Other background", { $context: "sidebar group of background threads" })
        : group.parent === null || group.parent.title.trim() === ""
          ? gt("Untitled thread")
          : group.parent.title;
  const Icon = group.kind === "scheduled" ? CalendarClockIcon : LayersIcon;
  return (
    <li
      data-testid={`sidebar-bot-group-${group.key}`}
      data-group-kind={group.kind}
      className="list-none px-0.5 pt-1"
    >
      <button
        type="button"
        data-sidebar-row={`bot-group:${group.key}`}
        data-sidebar-parent="shelf:bot"
        aria-expanded={!group.collapsed}
        onClick={() => props.onToggle(group.key)}
        className={cn(
          "flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-start text-xs outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          props.selected ? "text-sidebar-foreground" : "text-sidebar-muted-foreground",
        )}
      >
        {props.project !== null && group.kind === "parent" ? (
          <ProjectFavicon project={props.project} className="size-3.5 shrink-0" />
        ) : (
          <Icon aria-hidden className="size-3.5 shrink-0" />
        )}
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
        {group.runningCount > 0 ? <Spinner size="xs" tone="muted" /> : null}
        <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-sidebar-control-surface px-1 text-2xs tabular-nums leading-none">
          {group.threads.length}
        </span>
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 transition-transform motion-reduce:transition-none",
            group.collapsed && "-rotate-90",
          )}
        />
      </button>
    </li>
  );
}
