import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuSource } from "@t3tools/contracts/ipc";
import { useState, type ReactElement, type ReactNode } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";

import { ActionNeededStrip } from "./ActionNeededStrip";
import {
  HiddenParentRow,
  NestedChildrenItem,
  NestedChildrenPill,
  type NestedChildListProps,
} from "./NestedThreads";
import {
  sidebarThreadKey,
  type NestedChildThreads,
  type SidebarHierarchyView,
} from "./sidebarHierarchy";
import type { LauncherEdges } from "./sidebarLineage";
import { useForkActionNeeded } from "./useActionNeeded";
import type { ForkLaneSidePanel } from "./useForkLaneSidePanel";
import { useForkNestedThreads } from "./useNestedThreads";
import type { ForkSidebarSpaces } from "./useSidebarSpaces";
import { useWorkstreamsMode } from "./workstreamsMode";

type Thread = EnvironmentThreadShell;

/** What the Space's grid needs to badge tiles with children and show their drawer. */
export interface SpaceGridNesting {
  readonly byParentKey: ReadonlyMap<string, NestedChildThreads<Thread>>;
  readonly openTileKey: string | null;
  readonly toggleTile: (parentKey: string) => void;
  readonly isFinishedExpanded: (parentKey: string) => boolean;
  readonly listProps: Omit<
    NestedChildListProps,
    "nested" | "navigationParent" | "finishedExpanded"
  >;
}

export interface ForkSidebarNesting {
  /** The toggle for a list row with background children; undefined otherwise. */
  readonly rowPill: (threadKey: string) => ReactNode;
  /** With Workstreams on, the pill says a child waits on the user, so the row's status needn't. */
  readonly rowPillAsks: (threadKey: string) => boolean;
  /** The row's children, right below it; null while collapsed or with none. */
  readonly rowChildren: (thread: Thread) => ReactNode;
  /**
   * Dimmed rows for hidden parents that sit above the active row `beforeKey`, each with its
   * children: null for those after the last active row, "all" for every one.
   */
  readonly hiddenParentRows: (beforeKey: string | null | "all") => ReactNode[];
  readonly grid: SpaceGridNesting;
  /** The Action needed strip above the list; null while nothing waits or search is open. */
  readonly strip: ReactNode;
}

type PillProps = Parameters<typeof NestedChildrenPill>[0];

/**
 * The parent row's toggle, the same element until it shows something new: the official row is
 * memoized on it, and a new one for each thread change would render every parent row again.
 */
function reusedPill(pills: Map<string, ReactElement<PillProps>>, props: PillProps) {
  const { nested, expanded, onToggle } = props;
  const last = pills.get(nested.parentKey);
  if (
    last !== undefined &&
    last.props.expanded === expanded &&
    last.props.onToggle === onToggle &&
    last.props.nested.status === nested.status &&
    last.props.nested.threads.length === nested.threads.length &&
    last.props.nested.finished.length === nested.finished.length
  ) {
    return last;
  }
  const pill = <NestedChildrenPill {...props} />;
  pills.set(nested.parentKey, pill);
  return pill;
}

/**
 * The fork's nesting in the sidebar list: background children under their parent row, a dimmed
 * row for a hidden parent, or a grid tile, and the Action needed strip above the list.
 */
export function useForkSidebarNesting(input: {
  readonly hierarchy: SidebarHierarchyView<Thread>;
  /** Every loaded thread, for the strip, which also covers other Spaces. */
  readonly threads: readonly Thread[];
  readonly unlistedChildren: readonly Thread[];
  /** Same-environment launched lanes' launchers. */
  readonly launcherEdges?: LauncherEdges;
  /** Thread rows the list renders. */
  readonly renderedRowKeys: readonly string[];
  readonly spaces: ForkSidebarSpaces;
  /** The open thread itself. */
  readonly routeThreadKey: string | null;
  readonly revealActiveRow: NestedChildListProps["revealRef"];
  readonly routeRowThreadKey: string | null;
  /** The row layout hides Running subagents, so regular row parents have no toggle. */
  readonly rowToggleHidden: boolean;
  readonly projectByKey: ReadonlyMap<string, EnvironmentProject>;
  readonly environmentLabelById: ReadonlyMap<EnvironmentId, string | null>;
  readonly showEnvironments: boolean;
  readonly isSearching: boolean;
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
  readonly onThreadContextMenu: (
    ref: ScopedThreadRef,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  /** Settles a hidden parent's background lanes, not the parent. */
  readonly onSettleBackgroundLanes: (parent: ScopedThreadRef) => void;
  /** Opening lanes beside the open thread (`useForkLaneSidePanel`). */
  readonly sidePanel: ForkLaneSidePanel;
}): ForkSidebarNesting {
  const { hierarchy, routeThreadKey } = input;
  const workstreams = useWorkstreamsMode();
  const renderedRowKeys = [
    ...input.renderedRowKeys,
    ...hierarchy.hiddenParents.map((row) => row.key),
  ];
  const nested = useForkNestedThreads({
    hierarchy,
    routeThreadKey,
    renderedRowKeys,
    rowToggleHidden: input.rowToggleHidden,
  });
  const actionNeeded = useForkActionNeeded({
    threads: input.threads,
    unlistedChildKeys: new Set(input.unlistedChildren.map(sidebarThreadKey)),
    hierarchy,
    nested,
    renderedRowKeys,
    spaces: input.spaces,
    routeThreadKey,
    ...(input.launcherEdges ? { launcherEdges: input.launcherEdges } : {}),
    onNavigate: input.onOpenThread,
  });
  const projectOf = (thread: Thread | null) =>
    thread === null
      ? null
      : (input.projectByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? null);
  const toggleRow = useStableCallback(nested.toggleRow);
  const toggleFinished = useStableCallback(nested.toggleFinished);
  const { openThreadKeys, openOnClick, canOpen, open } = input.sidePanel.rows;
  const openInSidePanel = useStableCallback(open);
  const [pills] = useState(() => new Map<string, ReactElement<PillProps>>());
  const listProps: SpaceGridNesting["listProps"] = {
    routeThreadKey,
    showEnvironments: input.showEnvironments,
    environmentLabelById: input.environmentLabelById,
    onOpen: input.onOpenThread,
    onContextMenu: input.onThreadContextMenu,
    onToggleFinished: toggleFinished,
    revealRef: routeThreadKey === input.routeRowThreadKey ? input.revealActiveRow : undefined,
    sidePanel: { openThreadKeys, openOnClick, canOpen, open: openInSidePanel },
  };
  const hiddenParentKeys = new Set(hierarchy.hiddenParents.map((row) => row.key));
  // A hidden parent's children sit under its dimmed row, not under its own row on a shelf.
  const rowNested = (threadKey: string) => {
    const entry = hierarchy.nestedByParentKey.get(threadKey);
    return entry?.placement === "row" && !hiddenParentKeys.has(threadKey) ? entry : null;
  };

  const pill = (entry: NestedChildThreads<Thread>) =>
    reusedPill(pills, {
      nested: entry,
      expanded: nested.isRowExpanded(entry.parentKey),
      onToggle: toggleRow,
    });
  const children = (entry: NestedChildThreads<Thread>, parentTitle: string, rowKey: string) =>
    nested.isRowExpanded(entry.parentKey) ? (
      <NestedChildrenItem
        key={`fork-nested:${entry.parentKey}`}
        {...listProps}
        nested={entry}
        finishedExpanded={nested.isFinishedExpanded(entry.parentKey)}
        navigationParent={rowKey}
        parentTitle={parentTitle}
        panelChildKeys={[...entry.threads, ...entry.finished]
          .filter((thread) =>
            canOpen(scopeThreadRef(thread.environmentId, thread.id), entry.parentRef),
          )
          .map(sidebarThreadKey)
          .join()}
      />
    ) : null;

  return {
    rowPill: (threadKey) => {
      const entry = rowNested(threadKey);
      return entry === null ? undefined : pill(entry);
    },
    rowPillAsks: (threadKey) => {
      const status = workstreams ? rowNested(threadKey)?.status : null;
      return status === "approval" || status === "input";
    },
    rowChildren: (thread) => {
      const entry = rowNested(sidebarThreadKey(thread));
      return entry === null ? null : children(entry, thread.title, entry.parentKey);
    },
    hiddenParentRows: (beforeKey) =>
      hierarchy.hiddenParents
        .filter((row) => beforeKey === "all" || row.beforeKey === beforeKey)
        .flatMap((row) => {
          const entry = hierarchy.nestedByParentKey.get(row.key);
          if (entry === undefined) return [];
          return [
            <HiddenParentRow
              key={`fork-hidden-parent:${row.key}`}
              parent={row.parent}
              project={projectOf(row.parent)}
              selected={routeThreadKey === row.key}
              pill={pill(entry)}
              onOpen={input.onOpenThread}
              onContextMenu={input.onThreadContextMenu}
              onSettleChildren={() =>
                input.onSettleBackgroundLanes(
                  scopeThreadRef(row.parent.environmentId, row.parent.id),
                )
              }
            />,
            children(entry, row.parent.title, `hidden-parent:${row.key}`),
          ];
        }),
    grid: {
      byParentKey: hierarchy.nestedByParentKey,
      openTileKey: nested.openTileKey,
      toggleTile: nested.toggleTile,
      isFinishedExpanded: nested.isFinishedExpanded,
      listProps,
    },
    strip: input.isSearching ? null : (
      <ActionNeededStrip
        rows={actionNeeded.rows}
        projectByKey={input.projectByKey}
        spaceById={actionNeeded.spaceById}
        onOpen={actionNeeded.open}
      />
    ),
  };
}
