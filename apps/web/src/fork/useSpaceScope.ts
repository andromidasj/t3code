import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";

import { useForkSettings } from "./forkSettings";
import { resolveLauncherEdges } from "./launchedLanes";
import { resolveSpaceScope, type SpaceScope } from "./spacesView.logic";
import type { LauncherEdges } from "./sidebarLineage";
import { useForkLauncherSenders, useUnresolvedLaneKeys } from "./useLaunchedLanes";

const NO_EDGES: LauncherEdges = new Map();
const NO_THREADS: readonly EnvironmentThreadShell[] = [];

/**
 * The sidebar's active Space, for the Board and Home to follow; null while Spaces are off or
 * there is only one. Launcher edges come from the session cache the sidebar fills, followed as
 * each answer arrives: threads follow them while the hierarchy nests lanes, requests always; a
 * launched lane whose launcher is being looked up lists its requests nowhere meanwhile.
 */
export function useSpaceScope(threads: readonly EnvironmentThreadShell[]): SpaceScope | null {
  const settings = useForkSettings();
  const groups = useSidebarProjectGroups();
  const senders = useForkLauncherSenders();
  const now = `${useNowMinute()}:00.000Z`;
  const unresolvedLanes = useUnresolvedLaneKeys(settings.spacesEnabled ? threads : NO_THREADS, now);
  if (!settings.spacesEnabled) return null;
  const launchers = resolveLauncherEdges(threads, senders);
  return resolveSpaceScope({
    state: {
      spaces: settings.spaces,
      defaultSpaceId: settings.defaultSpaceId,
      activeSpaceId: settings.activeSpaceId,
    },
    groups,
    threads,
    launcherEdges: settings.sidebarHierarchyEnabled ? launchers : NO_EDGES,
    requestLaunchers: launchers,
    unresolvedLanes,
  });
}
