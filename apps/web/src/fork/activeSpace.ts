import { readForkSettings, useForkSettings, type ForkSettings } from "./forkSettings";
import { useSidebarSpaceId } from "./sidebarSpace";
import { resolveSpaces } from "./spaces.logic";

const activeSpaceViewKey = (settings: ForkSettings): string | null =>
  settings.spacesEnabled
    ? resolveSpaces({
        spaces: settings.spaces,
        defaultSpaceId: settings.defaultSpaceId,
        activeSpaceId: settings.activeSpaceId,
      }).activeSpace.id
    : null;

/** The active Space's id (in the sidebar, its page's), its view's key; null while Spaces are off. */
export const useActiveSpaceViewKey = (): string | null => {
  const active = activeSpaceViewKey(useForkSettings());
  return useSidebarSpaceId() ?? active;
};

/** The sidebar's page shows a Space a swipe is bringing in, whose place isn't open yet. */
export const useSpacePeeked = (): boolean => {
  const active = activeSpaceViewKey(useForkSettings());
  return (useSidebarSpaceId() ?? active) !== active;
};

/** The active Space's id, read now, for a check outside React. */
export const readActiveSpaceViewKey = (): string | null => activeSpaceViewKey(readForkSettings());
