import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { MessageSquareIcon } from "lucide-react";
import { memo, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { shallow } from "zustand/shallow";

import { ProviderInstanceIcon } from "~/components/chat/ProviderInstanceIcon";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import { JumpHintBadge, type SidebarProviderEntry } from "~/components/sidebar/SidebarThreadRow";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
import { readLocalApi } from "~/localApi";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";

import { TileChildrenBadge, TileChildrenDrawer } from "./NestedThreads";
import { RUNNING_TEXT_CLASS } from "./runningLook";
import type { NestedChildThreads } from "./sidebarHierarchy";
import { setGridLabel, setGridThread } from "./spaces.logic";
import type { SpaceGridTile } from "./spacesView.logic";
import type { SpaceGridNesting } from "./useForkSidebarNesting";
import type { ForkSidebarSpaces, SpacesGroup, SpacesThread } from "./useSidebarSpaces";

type GridTile = SpaceGridTile<SpacesThread, SpacesGroup>;

export interface SpacePinnedGridProps {
  readonly spaces: ForkSidebarSpaces;
  readonly providerEntriesByEnvironment: ReadonlyMap<
    string,
    ReadonlyMap<string, SidebarProviderEntry>
  >;
  readonly environmentLabelById: ReadonlyMap<EnvironmentId, string | null>;
  /** Projects span several environments, so the tooltip names the thread's. */
  readonly showEnvironments: boolean;
  /** The ⌘1–9 labels by thread key while ⌘ is held; null otherwise. */
  readonly jumpLabelByKey: ReadonlyMap<string, string> | null;
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
  readonly onNewThread: (group: SpacesGroup) => void;
  /** Tiles with active background children get a badge that opens them under the grid. */
  readonly nesting?: SpaceGridNesting | null;
}

/**
 * The shown Space's pinned threads as avatars, three across, and the open tile's active
 * background children under them; nothing at all when it has none.
 */
export function SpacePinnedGrid(props: SpacePinnedGridProps) {
  const gt = useGT();
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const { spaces } = props;
  const view = spaces.view;
  const nesting = props.nesting ?? null;
  const openThread = useStableCallback((tile: GridTile) =>
    props.onOpenThread(scopeThreadRef(tile.thread.environmentId, tile.thread.id)),
  );
  const toggleChildren = useStableCallback((tile: GridTile) => nesting?.toggleTile(tile.key));
  const commitLabel = useStableCallback((tile: GridTile, value: string) => {
    setRenamingKey(null);
    if (view === null) return;
    const space = view.shownSpace;
    const label = value.trim() === tile.defaultLabel ? "" : value;
    if ((space.gridLabels[tile.key] ?? "") === label.trim()) return;
    spaces.save(setGridLabel(spaces.state, space.id, tile.key, label));
  });
  const showMenu = useStableCallback((tile: GridTile, event: ReactMouseEvent<HTMLElement>) => {
    event.preventDefault();
    const position = { x: event.clientX, y: event.clientY };
    const source = contextMenuSourceOf(event);
    const api = readLocalApi();
    if (!api || view === null) return;
    const space = view.shownSpace;
    const { group } = tile;
    void (async () => {
      let clicked: string | null;
      try {
        clicked = await api.contextMenu.show(
          [
            { id: "rename", label: gt`Rename tile label`, icon: "pencil" },
            { id: "unpin", label: gt`Move back to list`, icon: "pin-off" },
            ...(group === null
              ? []
              : [
                  {
                    id: "new-thread",
                    label: gt`New thread in ${{ project: group.displayName }}`,
                    icon: "message-square-plus",
                  },
                ]),
          ],
          position,
          source,
        );
      } catch {
        return;
      }
      switch (clicked) {
        case "rename":
          setRenamingKey(tile.key);
          return;
        case "unpin":
          spaces.save(setGridThread(spaces.state, space.id, tile.key, false));
          return;
        case "new-thread":
          if (group !== null) props.onNewThread(group);
          return;
      }
    })();
  });
  if (view === null || view.tiles.length === 0) return null;
  const space = view.shownSpace;
  const openTile =
    nesting?.openTileKey == null
      ? null
      : (view.tiles.find((tile) => tile.key === nesting.openTileKey) ?? null);
  const tileNested = (key: string) => {
    const nested = nesting?.byParentKey.get(key);
    return nested?.placement === "tile" ? nested : null;
  };
  const openNested = openTile === null ? null : tileNested(openTile.key);
  return (
    <>
      <div
        role="group"
        aria-label={gt`Pinned threads in ${{ space: space.name }}`}
        data-testid="space-grid"
        className="flex flex-wrap justify-center gap-x-2 gap-y-0.5 px-2 pb-1"
      >
        {view.tiles.map((tile) => (
          <SpaceGridTileView
            key={tile.key}
            tile={tile}
            childNested={tileNested(tile.key)}
            childrenOpen={nesting?.openTileKey === tile.key}
            onToggleChildren={toggleChildren}
            jumpLabel={props.jumpLabelByKey?.get(tile.key) ?? null}
            renaming={renamingKey === tile.key}
            providerEntry={
              props.providerEntriesByEnvironment
                .get(tile.thread.environmentId)
                ?.get(tile.thread.providerInstanceId) ?? null
            }
            environmentLabel={
              props.showEnvironments
                ? (props.environmentLabelById.get(tile.thread.environmentId) ?? null)
                : null
            }
            onOpen={openThread}
            onRenamingChange={setRenamingKey}
            onCommitLabel={commitLabel}
            onContextMenu={showMenu}
          />
        ))}
      </div>
      {nesting !== null && openTile !== null && openNested !== null ? (
        <TileChildrenDrawer
          {...nesting.listProps}
          nested={openNested}
          finishedExpanded={nesting.isFinishedExpanded(openTile.key)}
          navigationParent={`space-grid:${openTile.key}`}
          tileLabel={openTile.label}
          project={openTile.group}
          onClose={() => nesting.toggleTile(openTile.key)}
        />
      ) : null}
    </>
  );
}

// The badge sits in a hole cut out of the avatar and its ring, so it stays crisp on any tint.
// In spacing units like the avatar (size-12), ring (-inset-1) and badge (size-4.5 at -0.75),
// so the hole stays on the badge at any interface font size: its centre is 10.5 units into
// the avatar, 11.5 into the ring.
const unit = (count: number) => `calc(var(--spacing) * ${count})`;
const cutout = (center: number) =>
  `radial-gradient(circle at ${unit(center)} ${unit(center)}, transparent ${unit(2.75)}, #000 ${unit(2.875)})`;
const AVATAR_CUTOUT = cutout(10.5);
const RING_CUTOUT = cutout(11.5);
const RING_BAND =
  "radial-gradient(farthest-side, transparent calc(100% - 2px), #000 calc(100% - 1.5px))";

const maskStyle = (...layers: string[]): CSSProperties => {
  const image = layers.join(", ");
  return {
    maskImage: image,
    WebkitMaskImage: image,
    ...(layers.length > 1 ? { maskComposite: "intersect", WebkitMaskComposite: "source-in" } : {}),
  };
};

const WORKING_SWEEP: CSSProperties = {
  animationDuration: "1.6s",
  background:
    "conic-gradient(from 0deg, transparent 0 38%, currentColor 93%, transparent 93.5%), color-mix(in oklab, currentColor 16%, transparent)",
};

interface SpaceGridTileViewProps {
  readonly tile: GridTile;
  /** The tile's active background children, which its corner badge counts. */
  readonly childNested: NestedChildThreads<unknown> | null;
  readonly childrenOpen: boolean;
  readonly onToggleChildren: (tile: GridTile) => void;
  readonly jumpLabel: string | null;
  readonly renaming: boolean;
  readonly providerEntry: SidebarProviderEntry | null;
  readonly environmentLabel: string | null;
  readonly onOpen: (tile: GridTile) => void;
  /** The key of the tile to rename; null ends the rename. */
  readonly onRenamingChange: (key: string | null) => void;
  readonly onCommitLabel: (tile: GridTile, value: string) => void;
  readonly onContextMenu: (tile: GridTile, event: ReactMouseEvent<HTMLElement>) => void;
}

/** The sidebar rebuilds every tile on each thread change; this compares what one shows. */
function sameTile(before: SpaceGridTileViewProps, after: SpaceGridTileViewProps): boolean {
  const { tile, childNested, ...rest } = before;
  const { tile: nextTile, childNested: nextNested, ...nextRest } = after;
  return (
    shallow(rest, nextRest) &&
    shallow(tile, nextTile) &&
    childNested?.status === nextNested?.status &&
    childNested?.threads.length === nextNested?.threads.length &&
    childNested?.finished.length === nextNested?.finished.length
  );
}

const SpaceGridTileView = memo(function SpaceGridTileView(props: SpaceGridTileViewProps) {
  const gt = useGT();
  const { tile, providerEntry } = props;
  const statusLabel =
    tile.status === "needs"
      ? gt({ context: "space grid status" })`Needs you`
      : tile.status === "working"
        ? gt({ context: "space grid status" })`Working`
        : tile.unread
          ? gt({ context: "space grid status" })`New reply`
          : gt({ context: "space grid status" })`Idle`;
  const avatar = (
    <span className="relative size-12 shrink-0 transition-transform duration-100 group-active/tile:scale-96 motion-reduce:transition-none">
      {tile.status === "working" ? (
        <span
          aria-hidden
          data-testid="space-grid-ring-working"
          className={cn("pointer-events-none absolute -inset-1 rounded-full", RUNNING_TEXT_CLASS)}
          style={maskStyle(RING_BAND, ...(providerEntry === null ? [] : [RING_CUTOUT]))}
        >
          <span
            ref={observeVisibleAnimation}
            className="absolute inset-0 rounded-full motion-safe:visible-animate-spin"
            style={WORKING_SWEEP}
          />
        </span>
      ) : tile.status === "needs" ? (
        <span
          aria-hidden
          data-testid="space-grid-ring-needs"
          className="pointer-events-none absolute -inset-1 rounded-full bg-warning"
          style={maskStyle(RING_BAND, ...(providerEntry === null ? [] : [RING_CUTOUT]))}
        />
      ) : null}
      <span
        aria-hidden
        className="relative flex size-12 items-center justify-center overflow-hidden rounded-full bg-sidebar-control-surface ring-1 ring-foreground/10 ring-inset [&_[data-slot=project-monogram]]:size-full [&_[data-slot=project-monogram]_svg]:rounded-none"
        style={providerEntry === null ? undefined : maskStyle(AVATAR_CUTOUT)}
      >
        {tile.group !== null ? (
          <ProjectFavicon
            project={tile.group}
            className={
              tile.group.projectIcon?.kind === "lucide"
                ? "size-6"
                : tile.group.projectIcon?.kind === "emoji"
                  ? "size-7"
                  : "size-[86%] rounded-lg"
            }
          />
        ) : (
          <MessageSquareIcon className="size-5 text-sidebar-muted-foreground" />
        )}
      </span>
      {providerEntry !== null ? (
        <span
          aria-hidden
          data-testid="space-grid-provider"
          className="absolute -right-0.75 -bottom-0.75 flex size-4.5 items-center justify-center rounded-full bg-sidebar-control-surface ring-1 ring-foreground/10 ring-inset"
        >
          <ProviderInstanceIcon
            driverKind={providerEntry.driverKind}
            displayName={providerEntry.displayName}
            accentColor={providerEntry.accentColor}
            acpRegistryAgentId={providerEntry.acpRegistryAgentId}
            acpRegistryIconUrl={providerEntry.acpRegistryIconUrl}
            iconClassName="size-3"
          />
        </span>
      ) : null}
    </span>
  );
  const tileClass = "flex w-full flex-col items-center gap-1.5 rounded-xl px-0.5 pt-2 pb-1.5";
  return (
    <div
      data-testid={`space-grid-tile-${tile.key}`}
      data-selected={tile.selected || undefined}
      data-status={tile.status}
      className={cn(
        "group/tile relative w-[calc((100%-1rem)/3)] rounded-xl transition-colors duration-150",
        !props.renaming && "hover:bg-sidebar-row-hover has-focus-visible:bg-sidebar-row-hover",
        tile.selected &&
          "bg-sidebar-row-active hover:bg-sidebar-row-active light:ring-1 light:ring-inset light:ring-sidebar-border/70",
      )}
    >
      {props.renaming ? (
        <div className={tileClass}>
          {avatar}
          {/* As tall as a two-line name, so the grid holds still. */}
          <span className="flex h-7 w-full items-start px-0.5">
            <input
              autoFocus
              defaultValue={tile.label}
              maxLength={40}
              aria-label={gt`Tile label`}
              spellCheck={false}
              data-testid="space-grid-rename"
              className="h-4 w-full rounded-sm border border-ring bg-background px-1 text-center text-2xs leading-3.5 text-foreground outline-none ring-3 ring-ring/20"
              onFocus={(event) => event.currentTarget.select()}
              onBlur={(event) => props.onCommitLabel(tile, event.currentTarget.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Enter") {
                  event.preventDefault();
                  props.onCommitLabel(tile, event.currentTarget.value);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  props.onRenamingChange(null);
                }
              }}
            />
          </span>
        </div>
      ) : (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={gt`${{ label: tile.label }}: ${{ title: tile.thread.title }}, ${{ status: statusLabel }}`}
                aria-current={tile.selected ? "true" : undefined}
                className={cn(
                  tileClass,
                  "cursor-pointer outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                )}
                onClick={() => props.onOpen(tile)}
                onContextMenu={(event) => props.onContextMenu(tile, event)}
                onKeyDown={(event) => {
                  if (event.key === "F2") {
                    event.preventDefault();
                    props.onRenamingChange(tile.key);
                    return;
                  }
                  openContextMenuFromKeyboard(event);
                }}
              />
            }
          >
            {avatar}
            {props.jumpLabel !== null ? (
              <span className="pointer-events-none absolute top-1 right-0.5">
                <JumpHintBadge label={props.jumpLabel} />
              </span>
            ) : null}
            <span
              className={cn(
                // Room for two lines whatever the name, so every row of the grid is as tall.
                "h-7 w-full px-0.5 text-center text-2xs leading-3.5",
                tile.selected || tile.unread
                  ? "text-sidebar-foreground"
                  : "text-sidebar-foreground/80",
                tile.unread ? "font-semibold" : tile.selected ? "font-medium" : "font-normal",
              )}
            >
              <span className="line-clamp-2 wrap-break-word">
                {tile.unread ? (
                  <span
                    aria-hidden
                    data-testid="space-grid-unread"
                    className="me-1 inline-block size-1.5 rounded-full bg-info align-middle"
                  />
                ) : null}
                {tile.label}
              </span>
            </span>
          </TooltipTrigger>
          <TooltipPopup side="top" className="max-w-64">
            <div className="flex min-w-0 flex-col gap-0.5 py-0.5">
              <div className="font-semibold">{tile.thread.title}</div>
              <div className="truncate text-muted-foreground text-xs">
                {[statusLabel, providerEntry?.displayName ?? null, props.environmentLabel]
                  .filter((part): part is string => part !== null)
                  .join(" · ")}
              </div>
            </div>
          </TooltipPopup>
        </Tooltip>
      )}
      {props.renaming || props.childNested === null ? null : (
        <TileChildrenBadge
          nested={props.childNested}
          open={props.childrenOpen}
          tileLabel={tile.label}
          onToggle={() => props.onToggleChildren(tile)}
        />
      )}
    </div>
  );
}, sameTile);
