import { readForkSettings, useForkSettings, type ForkSettings } from "./forkSettings";
import { useSidebarSpaceId } from "./sidebarSpace";
import { resolveSpaces, type SidebarSpace } from "./spaces.logic";

const shownSpace = (settings: ForkSettings, spaceId: string | null): SidebarSpace => {
  const { spaces, activeSpace } = resolveSpaces(settings);
  return spaces.find((space) => space.id === spaceId) ?? activeSpace;
};

/** The active Space (in the sidebar, its page's). */
export const useShownSpace = (): SidebarSpace => shownSpace(useForkSettings(), useSidebarSpaceId());

/** The sidebar's page shows a Space a swipe is bringing in, whose place isn't open yet. */
export const useSpacePeeked = (): boolean => {
  const active = resolveSpaces(useForkSettings()).activeSpace.id;
  return (useSidebarSpaceId() ?? active) !== active;
};

/** The active Space's id, read now, for a check outside React. */
export const readActiveSpaceId = (): string => resolveSpaces(readForkSettings()).activeSpace.id;
