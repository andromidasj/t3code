import { readForkSettings, useForkSettings, type ForkSettings } from "./forkSettings";
import { useSidebarSpaceId } from "./sidebarSpace";
import { resolveSpaces, type SidebarSpace } from "./spaces.logic";

type SpacesSettings = Pick<
  ForkSettings,
  "spacesEnabled" | "spaces" | "defaultSpaceId" | "activeSpaceId"
>;

/** The Space `spaceId` names, else the active one, when its threads are its inbox. */
export function threadsInboxSpace(
  settings: SpacesSettings,
  spaceId: string | null,
): SidebarSpace | null {
  if (!settings.spacesEnabled) return null;
  const { spaces, activeSpace } = resolveSpaces(settings);
  const space = spaces.find((entry) => entry.id === spaceId) ?? activeSpace;
  return space.threadsInbox === true ? space : null;
}

/** The Spaces whose threads are their inbox. */
export const threadsInboxSpaces = (settings: SpacesSettings): readonly SidebarSpace[] =>
  settings.spacesEnabled
    ? resolveSpaces(settings).spaces.filter((space) => space.threadsInbox === true)
    : [];

/** The shown Space (in the sidebar, its page's), when its threads are its inbox; else null. */
export function useThreadsInboxSpace(): SidebarSpace | null {
  return threadsInboxSpace(useForkSettings(), useSidebarSpaceId());
}

export const readThreadsInboxSpace = (): SidebarSpace | null =>
  threadsInboxSpace(readForkSettings(), null);
