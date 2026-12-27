import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuSource } from "@t3tools/contracts/ipc";
import { useGT, part, plural } from "gt-react";
import { CheckIcon, ChevronDownIcon, PanelRightIcon, XIcon } from "lucide-react";
import {
  sideThreadOpenIntentOf,
  type SideThreadOpenIntent,
} from "@t3tools/client-runtime/side-thread";
import {
  memo,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { shallow } from "zustand/shallow";

import { ProjectFavicon, type ProjectFaviconProject } from "~/components/ProjectFavicon";
import { TopStatusIcon } from "~/components/sidebar/SidebarThreadRow";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn, isMacPlatform } from "~/lib/utils";
import { useThreadShell } from "~/state/entities";

import { isBlockedUnseen } from "./blockedThread.logic";
import { activeChildStatus } from "./hybridThreads.logic";
import { RUNNING_TEXT_CLASS } from "./runningLook";
import { forkSidePanelOpenTarget } from "./sidePanelLanes";
import {
  sidebarThreadKey,
  type ActiveChildStatus,
  type NestedChildThreads,
} from "./sidebarHierarchy";
import { useBlockedThreadRules } from "./useBlockedThreadRules";

type Thread = EnvironmentThreadShell;

/** "finished": a finished child, or a parent whose children all finished. */
type ShownStatus = ActiveChildStatus | "finished";

const STATUS_TONE: Record<ShownStatus, string | undefined> = {
  approval: "text-warning-foreground",
  input: "text-indigo-600 dark:text-indigo-300",
  failed: "text-error-foreground",
  working: RUNNING_TEXT_CLASS,
  finished: "text-sidebar-muted-foreground",
};

/** The open row, as the app's own thread rows show it; the edge gives way to the focus ring. */
const SELECTED_ROW_CLASS =
  "bg-sidebar-row-active text-sidebar-foreground light:not-focus-visible:ring-1 light:not-focus-visible:ring-inset light:not-focus-visible:ring-sidebar-border/70";

/** What the parent's toggle counts: the active children, or the finished ones when none are. */
const toggleCount = (nested: NestedChildThreads<unknown>) =>
  nested.status === null ? nested.finished.length : nested.threads.length;

function ChildStatusIcon(props: { readonly status: ShownStatus; readonly className: string }) {
  if (props.status === "working") {
    return (
      <span aria-hidden className={cn("inline-flex shrink-0", props.className)}>
        <Spinner aria-hidden role="presentation" className="size-full" />
      </span>
    );
  }
  return props.status === "finished" ? (
    <CheckIcon aria-hidden className={cn("shrink-0", props.className)} />
  ) : (
    <TopStatusIcon icon={props.status} className={props.className} />
  );
}

function useStatusLabel() {
  const gt = useGT();
  return (status: ShownStatus) =>
    status === "finished"
      ? gt({ context: "background thread status" })`finished`
      : status === "approval"
        ? gt({ context: "background thread status" })`needs approval`
        : status === "input"
          ? gt({ context: "background thread status" })`needs input`
          : status === "failed"
            ? gt({ context: "background thread status" })`failed`
            : gt({ context: "background thread status" })`working`;
}

// Grows an 18px pill's clickable area to 24px without moving what is beside it.
const HIT_AREA_CLASS = "after:absolute after:-inset-0.75 after:rounded-full";

// The pill sits inside the parent's row, so it keeps clicks, keys and drags to itself.
const stopRowEvent = (event: { stopPropagation: () => void }) => event.stopPropagation();
const stopActivationKeys = (event: KeyboardEvent) => {
  if (event.key === "Enter" || event.key === " ") event.stopPropagation();
};

/** Counts what the parent's toggle shows: the active children, or the finished ones when none are. */
function childCountLabel(
  gt: ReturnType<typeof useGT>,
  statusLabel: ReturnType<typeof useStatusLabel>,
  nested: NestedChildThreads<unknown>,
) {
  return nested.status === null
    ? gt`${plural({ count: nested.finished.length }, { one: part`${{ count: nested.finished.length }} finished background thread`, other: part`${{ count: nested.finished.length }} finished background threads` })}`
    : gt`${plural({ count: nested.threads.length }, { one: part`${{ count: nested.threads.length }} active background thread`, other: part`${{ count: nested.threads.length }} active background threads` })}, ${{ status: statusLabel(nested.status) }}`;
}

/**
 * On a parent row's meta line: its children's top status and count, and a chevron that shows or
 * collapses them. It sits outside the status slot, which widens on hover.
 */
export function NestedChildrenPill(props: {
  readonly nested: NestedChildThreads<unknown>;
  readonly expanded: boolean;
  readonly onToggle: (parentKey: string) => void;
}) {
  const gt = useGT();
  const statusLabel = useStatusLabel();
  const { nested, expanded } = props;
  const shown = nested.status ?? "finished";
  return (
    <button
      type="button"
      data-testid="fork-nested-pill"
      data-status={shown}
      aria-expanded={expanded}
      aria-label={childCountLabel(gt, statusLabel, nested)}
      className={cn(
        HIT_AREA_CLASS,
        "pointer-events-auto relative z-20 inline-flex h-4.5 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-sidebar-border bg-sidebar-control-surface px-1.5 text-2xs font-medium tabular-nums outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        STATUS_TONE[shown],
      )}
      onClick={(event) => {
        event.stopPropagation();
        event.preventDefault();
        props.onToggle(nested.parentKey);
      }}
      onPointerDown={stopRowEvent}
      onDoubleClick={stopRowEvent}
      onKeyDown={stopActivationKeys}
    >
      <ChildStatusIcon status={shown} className="size-3" />
      <span>{toggleCount(nested)}</span>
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
  /** Whether the "N finished" toggle is open. */
  readonly finishedExpanded: boolean;
  readonly onToggleFinished: (parentKey: string) => void;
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
  /**
   * Opening a child as a tab beside the open thread (or its parent): the hover button, and a
   * plain click or ⌘/Ctrl and middle click, whichever `openOnClick` does not give the main view.
   */
  readonly sidePanel?: NestedChildSidePanel | undefined;
}

export interface NestedChildSidePanel {
  /** Children open as tabs in the open thread's panel, by thread key. */
  readonly openThreadKeys: ReadonlySet<string>;
  /** Labs `openInSidePanelOnClick`: a plain click (and Enter) opens the side panel. */
  readonly openOnClick: boolean;
  readonly canOpen: (ref: ScopedThreadRef, parentRef: ScopedThreadRef) => boolean;
  readonly open: (ref: ScopedThreadRef, parentRef: ScopedThreadRef) => void;
}

/** The connector: a line down the children, ending in an elbow at the last row's middle. */
function Connector(props: { readonly last: boolean }) {
  return props.last ? (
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
  );
}

/**
 * A parent's children on a connector line: the active ones, then one "N finished" toggle that
 * shows the finished ones under it.
 */
function NestedChildList(props: NestedChildListProps & { readonly label: string }) {
  const gt = useGT();
  const { nested } = props;
  const { sidePanel } = props;
  const finished = props.finishedExpanded ? nested.finished : [];
  const hasToggle = nested.finished.length > 0;
  const openInSidePanel = useStableCallback((ref: ScopedThreadRef) =>
    sidePanel?.open(ref, nested.parentRef),
  );
  const row = (thread: Thread, last: boolean) => {
    const key = sidebarThreadKey(thread);
    const selected = props.routeThreadKey === key;
    return (
      <NestedChildRow
        key={key}
        thread={thread}
        last={last}
        selected={selected}
        navigationParent={props.navigationParent}
        environmentLabel={
          props.showEnvironments
            ? (props.environmentLabelById.get(thread.environmentId) ?? null)
            : null
        }
        revealRef={selected ? props.revealRef : undefined}
        canOpenInSidePanel={
          sidePanel?.canOpen(scopeThreadRef(thread.environmentId, thread.id), nested.parentRef) ===
          true
        }
        inSidePanel={sidePanel?.openThreadKeys.has(key) === true}
        openInSidePanelOnClick={sidePanel?.openOnClick === true}
        onOpen={props.onOpen}
        onOpenInSidePanel={openInSidePanel}
        onContextMenu={props.onContextMenu}
      />
    );
  };
  return (
    <ul
      role="group"
      aria-label={props.label}
      data-testid={`fork-nested-children-${nested.parentKey}`}
      className="relative ms-4.5 me-0.5 flex flex-col"
    >
      {nested.threads.map((thread, index) =>
        row(thread, !hasToggle && index === nested.threads.length - 1),
      )}
      {hasToggle ? (
        <li className="relative list-none ps-3">
          <Connector last={finished.length === 0} />
          <button
            type="button"
            data-sidebar-row={`finished:${nested.parentKey}`}
            data-sidebar-parent={props.navigationParent}
            data-testid="fork-nested-finished-toggle"
            aria-expanded={props.finishedExpanded}
            className="flex h-6 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-start text-2xs text-sidebar-muted-foreground outline-none transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            onClick={() => props.onToggleFinished(nested.parentKey)}
          >
            <span className="tabular-nums">
              {gt({
                context: "background threads that finished, behind a toggle",
              })`${{ count: nested.finished.length }} finished`}
            </span>
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-3 transition-transform motion-reduce:transition-none",
                !props.finishedExpanded && "-rotate-90",
              )}
            />
          </button>
        </li>
      ) : null}
      {finished.map((thread, index) => row(thread, index === finished.length - 1))}
    </ul>
  );
}

type NestedChildrenItemProps = NestedChildListProps & {
  readonly parentTitle: string;
  /** Keys of the children a side panel can show now: `canOpen` also reads the open pop-outs. */
  readonly panelChildKeys: string;
};

/** The sidebar rebuilds every parent's `nested` on each thread change; this compares its threads. */
function sameChildren(before: NestedChildrenItemProps, after: NestedChildrenItemProps): boolean {
  const { nested, ...rest } = before;
  const { nested: next, ...nextRest } = after;
  return (
    shallow(rest, nextRest) &&
    nested.parentKey === next.parentKey &&
    shallow(nested.threads, next.threads) &&
    shallow(nested.finished, next.finished)
  );
}

/** The list item under a parent row that holds its children while the row is open. */
export const NestedChildrenItem = memo(function NestedChildrenItem(props: NestedChildrenItemProps) {
  const gt = useGT();
  return (
    <li className="list-none pb-0.5">
      <NestedChildList
        {...props}
        label={gt`Background threads of ${{ title: props.parentTitle }}`}
      />
    </li>
  );
}, sameChildren);

/** Memoized: the sidebar rebuilds every list on each thread change, and a row shows one thread. */
const NestedChildRow = memo(function NestedChildRow(props: {
  readonly thread: Thread;
  readonly last: boolean;
  /** It is the open thread. */
  readonly selected: boolean;
  readonly navigationParent: string;
  readonly environmentLabel: string | null;
  readonly revealRef: NestedChildListProps["revealRef"];
  readonly canOpenInSidePanel: boolean;
  /** It is a tab in the open thread's panel. */
  readonly inSidePanel: boolean;
  readonly openInSidePanelOnClick: boolean;
  readonly onOpen: (ref: ScopedThreadRef) => void;
  readonly onOpenInSidePanel: (ref: ScopedThreadRef) => void;
  readonly onContextMenu: NestedChildListProps["onContextMenu"];
}) {
  const gt = useGT();
  const statusLabel = useStatusLabel();
  const ref = scopeThreadRef(props.thread.environmentId, props.thread.id);
  // The list arranges quiet shells; the row reads the live one for its status.
  const thread = useThreadShell(ref) ?? props.thread;
  const key = sidebarThreadKey(thread);
  const blocked = isBlockedUnseen(thread, useBlockedThreadRules([thread]));
  const status = activeChildStatus(thread, blocked) ?? "finished";
  const title = thread.title.trim() === "" ? gt`Untitled thread` : thread.title;
  const { selected, environmentLabel, revealRef, canOpenInSidePanel, inSidePanel } = props;
  // A plain click and Enter go where the setting says; ⌘/Ctrl and a middle click the other way.
  const openFor = (intent: SideThreadOpenIntent) => {
    const target = forkSidePanelOpenTarget({
      openInSidePanelOnClick: props.openInSidePanelOnClick,
      intent,
      panelAvailable: canOpenInSidePanel,
    });
    if (target === "panel") props.onOpenInSidePanel(ref);
    else props.onOpen(ref);
  };
  return (
    <li className="group/nested-child relative list-none ps-3">
      <Connector last={props.last} />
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
        aria-label={gt`${{ title }}, ${{ status: statusLabel(status) }}`}
        data-in-side-panel={inSidePanel || undefined}
        className={cn(
          "flex h-7 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 text-start text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          canOpenInSidePanel && "pe-7",
          selected
            ? SELECTED_ROW_CLASS
            : status === "finished"
              ? "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
              : "text-sidebar-foreground/85 hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
        )}
        onClick={(event: ReactMouseEvent) =>
          openFor(sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)))
        }
        // ⌘/Ctrl+Enter matches ⌘/Ctrl-click; a plain Enter clicks the button.
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key !== "Enter" || !canOpenInSidePanel) return;
          if (sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)) !== "alternate") {
            return;
          }
          event.preventDefault();
          openFor("alternate");
        }}
        // Middle button: keeps the browser's autoscroll from starting under the click.
        onMouseDown={(event: ReactMouseEvent) => {
          if (event.button === 1 && canOpenInSidePanel) event.preventDefault();
        }}
        onAuxClick={(event: ReactMouseEvent) => {
          if (event.button !== 1 || !canOpenInSidePanel) return;
          event.preventDefault();
          openFor("alternate");
        }}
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
          <span className="max-w-20 shrink-0 truncate text-secondary-label">
            {environmentLabel}
          </span>
        ) : null}
      </button>
      {canOpenInSidePanel ? (
        <span
          className={cn(
            // Clips the button's 44px touch target, which would cover the rows above and below.
            "absolute inset-y-0 right-0.5 flex items-center overflow-clip",
            !inSidePanel &&
              "opacity-0 focus-within:opacity-100 group-hover/nested-child:opacity-100 pointer-coarse:opacity-100",
          )}
        >
          <SharedTooltipTrigger
            side="right"
            label={inSidePanel ? gt`Shown in side panel` : gt`Open in side panel`}
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                data-testid="fork-nested-child-side-panel"
                aria-label={
                  inSidePanel
                    ? gt`Show ${{ title }} in side panel`
                    : gt`Open ${{ title }} in side panel`
                }
                aria-pressed={inSidePanel}
                onClick={() => props.onOpenInSidePanel(ref)}
              />
            }
          >
            <PanelRightIcon
              aria-hidden
              className={cn("size-3.5", inSidePanel && "text-info-foreground")}
            />
          </SharedTooltipTrigger>
        </span>
      ) : null}
    </li>
  );
});

const BADGE_TONE: Record<ShownStatus, string> = {
  approval: "bg-warning-surface text-warning-foreground ring-warning/40",
  input: "bg-indigo-500/15 text-indigo-600 ring-indigo-500/35 dark:text-indigo-300",
  failed: "bg-error-surface text-error-foreground ring-error/40",
  working: cn("bg-sidebar-control-surface ring-foreground/10", RUNNING_TEXT_CLASS),
  finished: "bg-sidebar-control-surface text-sidebar-muted-foreground ring-foreground/10",
};

/** The corner badge on a grid tile with background children; it opens their drawer under the grid. */
export function TileChildrenBadge(props: {
  readonly nested: NestedChildThreads<unknown>;
  readonly open: boolean;
  readonly tileLabel: string;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const statusLabel = useStatusLabel();
  const { nested } = props;
  const shown = nested.status ?? "finished";
  return (
    <button
      type="button"
      data-testid={`space-grid-child-badge-${nested.parentKey}`}
      data-status={shown}
      aria-expanded={props.open}
      aria-label={gt`${{ label: props.tileLabel }}: ${{ children: childCountLabel(gt, statusLabel, nested) }}`}
      className={cn(
        HIT_AREA_CLASS,
        "absolute top-1 left-1 z-10 inline-flex h-4.5 min-w-4.5 cursor-pointer items-center justify-center gap-0.5 rounded-full px-1 text-2xs font-semibold tabular-nums ring-1 ring-inset outline-none transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none",
        BADGE_TONE[shown],
        props.open && "ring-2",
      )}
      onClick={(event) => {
        event.stopPropagation();
        props.onToggle();
      }}
      onPointerDown={(event: PointerEvent) => event.stopPropagation()}
    >
      <ChildStatusIcon status={shown} className="size-2.5" />
      <span>{toggleCount(nested)}</span>
    </button>
  );
}

/** The one tile drawer under the grid: the open tile's children. */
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
      aria-label={gt`Background threads of ${{ title: props.tileLabel }}`}
      className="mx-2 mb-1.5 rounded-lg border border-sidebar-border bg-sidebar-control-surface/50 pb-1"
    >
      {/* Clipped, or Close's 44px touch target would cover the tiles and the first row. */}
      <div className="flex h-7 items-center gap-1.5 overflow-clip ps-2.5 pe-0.5 text-xs">
        {props.project !== null ? (
          <ProjectFavicon project={props.project} className="size-3.5 shrink-0" />
        ) : null}
        <span className="min-w-0 flex-1 truncate font-medium text-sidebar-foreground">
          {props.tileLabel}
        </span>
        {count > 0 ? (
          <span className="shrink-0 tabular-nums text-sidebar-muted-foreground">
            {gt({ context: "background threads running or waiting" })`${{ count }} active`}
          </span>
        ) : null}
        <Button
          size="icon-xs"
          variant="ghost-muted"
          data-testid="space-grid-children-close"
          aria-label={gt`Close`}
          onClick={props.onClose}
        >
          <XIcon aria-hidden />
        </Button>
      </div>
      <NestedChildList {...props} label={props.tileLabel} />
    </section>
  );
}

/**
 * A parent the list does not show (settled, snoozed, out of scope or archived), dimmed, holding
 * its live background children. A click opens the parent; Settle settles its children.
 */
export function HiddenParentRow(props: {
  readonly parent: Thread;
  readonly project: ProjectFaviconProject | null;
  readonly selected: boolean;
  readonly pill: ReactNode;
  readonly onOpen: (ref: ScopedThreadRef) => void;
  readonly onContextMenu: NestedChildListProps["onContextMenu"];
  readonly onSettleChildren: () => void;
}) {
  const gt = useGT();
  const { parent } = props;
  const ref = scopeThreadRef(parent.environmentId, parent.id);
  const key = sidebarThreadKey(parent);
  const title = parent.title.trim() === "" ? gt`Untitled thread` : parent.title;
  return (
    <li data-testid={`fork-hidden-parent-${key}`} className="group/hidden-parent list-none py-0.5">
      <div
        role="button"
        tabIndex={0}
        data-sidebar-row={`hidden-parent:${key}`}
        aria-current={props.selected ? "page" : undefined}
        aria-label={gt`${{ title }}, hidden parent of background threads`}
        className={cn(
          "flex h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2.5 text-start text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          props.selected
            ? SELECTED_ROW_CLASS
            : "text-sidebar-muted-foreground/80 hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
        )}
        onClick={() => props.onOpen(ref)}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          props.onOpen(ref);
        }}
        onContextMenu={(event: ReactMouseEvent) => {
          event.preventDefault();
          props.onContextMenu(
            ref,
            { x: event.clientX, y: event.clientY },
            contextMenuSourceOf(event),
          );
        }}
      >
        <span className="flex shrink-0 items-center opacity-50 grayscale">
          {props.project !== null ? (
            <ProjectFavicon project={props.project} className="size-4" />
          ) : null}
        </span>
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span className="relative flex h-6 shrink-0 items-center justify-end gap-0.5">
          <button
            type="button"
            data-testid="fork-hidden-parent-settle"
            aria-label={gt`Settle background threads of ${{ title }}`}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-0 outline-none hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover/hidden-parent:opacity-100 pointer-coarse:opacity-100"
            onClick={(event) => {
              event.stopPropagation();
              props.onSettleChildren();
            }}
            onPointerDown={stopRowEvent}
            onKeyDown={stopActivationKeys}
          >
            <CheckIcon aria-hidden className="size-3.5" />
          </button>
          {props.pill}
        </span>
      </div>
    </li>
  );
}
