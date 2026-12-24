import { SpaceEditorPopover } from "./SpaceEditorPopover";
import { SpacePinnedGrid, type SpacePinnedGridProps } from "./SpacePinnedGrid";
import { SpaceBadge } from "./spaceLook";
import type { ForkSidebarSpaces } from "./useSidebarSpaces";

/**
 * The shown Space's icon, name and editor, under the sidebar's search and above the pages that
 * follow it (Home, Project map, Board). Nothing when Spaces are off.
 */
export function SpaceHeader(props: {
  readonly spaces: ForkSidebarSpaces;
  readonly showEnvironments: boolean;
}) {
  const view = props.spaces.view;
  if (view === null) return null;
  const space = view.shownSpace;
  return (
    <div data-fork-space-slide data-testid="space-section" className="mt-1 flex flex-col">
      <div data-testid="space-header" className="flex h-8 items-center gap-2 ps-2 pe-1">
        <SpaceBadge icon={space.icon} tint={space.tint} size="row" />
        <span className="min-w-0 flex-1 truncate font-semibold text-sm tracking-tight text-sidebar-foreground">
          {space.name}
        </span>
        <SpaceEditorPopover
          spaces={props.spaces}
          space={space}
          showEnvironments={props.showEnvironments}
        />
      </div>
    </div>
  );
}

/** The shown Space's pinned threads, under its pages. Nothing when Spaces are off. */
export function SpaceGrid(props: SpacePinnedGridProps) {
  if (props.spaces.view === null) return null;
  return (
    <div data-fork-space-slide className="flex flex-col">
      <SpacePinnedGrid {...props} />
    </div>
  );
}
