import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { ContextMenuSource, EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import type { ReactNode } from "react";

import { ActionNeededStrip } from "./ActionNeededStrip";
import {
  BotDrawerGroupHeader,
  NestedChildrenItem,
  NestedChildrenPill,
  type NestedChildListProps,
} from "./NestedThreads";
import { sidebarThreadKey, type NestedChildThreads } from "./sidebarHierarchy";
import type { LauncherEdges } from "./sidebarLineage";
import { useForkActionNeeded } from "./useActionNeeded";
import { useForkNestedThreads } from "./useNestedThreads";
import type { ForkSidebarHierarchy } from "./useSidebarHierarchy";
import type { ForkSidebarSpaces } from "./useSidebarSpaces";

type Thread = EnvironmentThreadShell;

/** What the Space's grid needs to badge tiles with active children and show their drawer. */
export interface SpaceGridNesting {
  readonly byParentKey: ReadonlyMap<string, NestedChildThreads<Thread>>;
  readonly openTileKey: string | null;
  readonly toggleTile: (parentKey: string) => void;
  readonly listProps: Omit<NestedChildListProps, "nested" | "navigationParent">;
}

export interface ForkSidebarNesting {
  /** The pill for a list row whose background children are active; undefined otherwise. */
  readonly rowPill: (threadKey: string) => ReactNode;
  /** The row's open children, right below it; null while closed or with none. */
  readonly rowChildren: (thread: Thread) => ReactNode;
  /** The drawer's rows under its header, each group under its parent's header. */
  readonly drawerRows: (renderRow: (thread: Thread) => ReactNode) => ReactNode[];
  readonly grid: SpaceGridNesting;
  /** The Action needed strip above the list; null while nothing waits or search is open. */
  readonly strip: ReactNode;
}

/**
 * The fork's nesting in the sidebar list: active background children under their parent row or
 * grid tile, the drawer grouped by parent, and the Action needed strip above the list.
 */
export function useForkSidebarNesting(input: {
  readonly hierarchy: ForkSidebarHierarchy<Thread>;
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
}): ForkSidebarNesting {
  const { hierarchy, routeThreadKey } = input;
  const nested = useForkNestedThreads({
    hierarchy,
    routeThreadKey,
    renderedRowKeys: input.renderedRowKeys,
  });
  const actionNeeded = useForkActionNeeded({
    threads: input.threads,
    unlistedChildKeys: new Set(input.unlistedChildren.map(sidebarThreadKey)),
    hierarchy,
    nested,
    renderedRowKeys: input.renderedRowKeys,
    spaces: input.spaces,
    routeThreadKey,
    ...(input.launcherEdges ? { launcherEdges: input.launcherEdges } : {}),
    onNavigate: input.onOpenThread,
  });
  const projectOf = (thread: Thread | null) =>
    thread === null
      ? null
      : (input.projectByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? null);
  const listProps: SpaceGridNesting["listProps"] = {
    routeThreadKey,
    showEnvironments: input.showEnvironments,
    environmentLabelById: input.environmentLabelById,
    onOpen: input.onOpenThread,
    onContextMenu: input.onThreadContextMenu,
    revealRef: routeThreadKey === input.routeRowThreadKey ? input.revealActiveRow : undefined,
  };
  const rowNested = (threadKey: string) => {
    const entry = hierarchy.nestedByParentKey.get(threadKey);
    return entry?.placement === "row" ? entry : null;
  };

  return {
    rowPill: (threadKey) => {
      const entry = rowNested(threadKey);
      if (entry === null) return undefined;
      return (
        <NestedChildrenPill
          nested={entry}
          expanded={nested.isRowExpanded(threadKey)}
          onToggle={() => nested.toggleRow(threadKey)}
        />
      );
    },
    rowChildren: (thread) => {
      const threadKey = sidebarThreadKey(thread);
      const entry = rowNested(threadKey);
      if (entry === null || !nested.isRowExpanded(threadKey)) return null;
      return (
        <NestedChildrenItem
          key={`fork-nested:${threadKey}`}
          {...listProps}
          nested={entry}
          navigationParent={threadKey}
          parentTitle={thread.title}
        />
      );
    },
    drawerRows: (renderRow) => {
      const drawer = hierarchy.drawer;
      if (drawer === null) return [];
      // Closed, the drawer lists only the open thread, without group headers.
      if (!drawer.expanded) return drawer.listed.map(renderRow);
      return drawer.groups.flatMap((group) => [
        <BotDrawerGroupHeader
          key={`bot-group:${group.key}`}
          group={group}
          project={projectOf(group.parent)}
          selected={
            routeThreadKey !== null &&
            group.threads.some((thread) => sidebarThreadKey(thread) === routeThreadKey)
          }
          onToggle={hierarchy.toggleBotGroup}
        />,
        ...group.listed.map(renderRow),
      ]);
    },
    grid: {
      byParentKey: hierarchy.nestedByParentKey,
      openTileKey: nested.openTileKey,
      toggleTile: nested.toggleTile,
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
