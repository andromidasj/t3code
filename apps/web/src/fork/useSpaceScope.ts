import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";

import { useForkSettings } from "./forkSettings";
import { resolveLauncherEdges } from "./launchedLanes";
import { resolveSpaceScope, type SpaceScope } from "./spacesView.logic";
import { unresolvedLaneKeys, useForkLauncherSenders } from "./useLaunchedLanes";

/**
 * The sidebar's active Space, for the Board and Home to follow; null while Spaces are off or
 * there is only one. Launcher edges come from the session cache the sidebar fills, followed as
 * each answer arrives; a launched lane whose launcher hasn't answered lists its requests nowhere.
 */
export function useSpaceScope(threads: readonly EnvironmentThreadShell[]): SpaceScope | null {
  const settings = useForkSettings();
  const groups = useSidebarProjectGroups();
  const senders = useForkLauncherSenders();
  const now = `${useNowMinute()}:00.000Z`;
  if (!settings.spacesEnabled) return null;
  return resolveSpaceScope({
    state: {
      spaces: settings.spaces,
      defaultSpaceId: settings.defaultSpaceId,
      activeSpaceId: settings.activeSpaceId,
    },
    groups,
    threads,
    launcherEdges: resolveLauncherEdges(threads, senders),
    unresolvedLanes: unresolvedLaneKeys(threads, senders, settings, now),
  });
}
