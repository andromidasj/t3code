import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";

import { useForkSettings } from "./forkSettings";
import { sharedResult } from "./sharedResult";
import { useSidebarSpaceId } from "./sidebarSpace";
import type { SidebarSpace } from "./spaces.logic";
import { resolveSpaceScope, type SpaceScope } from "./spacesView.logic";

const sharedSpaceScope = sharedResult(
  (
    spaces: readonly SidebarSpace[],
    defaultSpaceId: string | null,
    activeSpaceId: string | null,
    groups: readonly SidebarProjectSnapshot[],
  ) => resolveSpaceScope({ spaces, defaultSpaceId, activeSpaceId }, groups),
);

/** The sidebar's active Space, for what follows it, such as the Artifacts page; null with only one. */
export function useSpaceScope(): SpaceScope | null {
  const { spaces, defaultSpaceId, activeSpaceId } = useForkSettings();
  const shownId = useSidebarSpaceId() ?? activeSpaceId;
  return sharedSpaceScope(spaces, defaultSpaceId, shownId, useSidebarProjectGroups());
}

/** The Space to show for what only another one than the active `lists`; null for none. */
export function useSpaceListing(
  lists: ((space: SpaceScope | null) => boolean) | null,
): string | null {
  const { spaces, defaultSpaceId, activeSpaceId } = useForkSettings();
  const groups = useSidebarProjectGroups();
  if (lists === null) return null;
  const inSpace = (id: string | null) =>
    lists(resolveSpaceScope({ spaces, defaultSpaceId, activeSpaceId: id }, groups));
  return inSpace(activeSpaceId) ? null : (spaces.find((space) => inSpace(space.id))?.id ?? null);
}
