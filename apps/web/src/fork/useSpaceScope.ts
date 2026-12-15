import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";

import { useForkSettings } from "./forkSettings";
import { resolveSpaceScope, type SpaceScope } from "./spacesView.logic";
import { readForkLauncherEdges } from "./useLaunchedLanes";

/**
 * The sidebar's active Space, for the Board and Home to follow; null while Spaces are off or
 * there is only one. Launcher edges come from the session cache the sidebar fills.
 */
export function useSpaceScope(threads: readonly EnvironmentThreadShell[]): SpaceScope | null {
  const settings = useForkSettings();
  const groups = useSidebarProjectGroups();
  if (!settings.spacesEnabled) return null;
  return resolveSpaceScope({
    state: {
      spaces: settings.spaces,
      defaultSpaceId: settings.defaultSpaceId,
      activeSpaceId: settings.activeSpaceId,
    },
    groups,
    threads,
    launcherEdges: readForkLauncherEdges(threads),
  });
}
