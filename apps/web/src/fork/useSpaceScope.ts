import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";

import { useForkSettings } from "./forkSettings";
import { resolveLauncherEdges } from "./launchedLanes";
import { resolveSpaceScope, type SpaceScope } from "./spacesView.logic";
import type { LauncherEdges } from "./sidebarLineage";
import { unresolvedLaneKeys, useForkLauncherSenders } from "./useLaunchedLanes";

const NO_EDGES: LauncherEdges = new Map();

/**
 * The sidebar's active Space, for the Board and Home to follow; null while Spaces are off or
 * there is only one. Launcher edges come from the session cache the sidebar fills, followed as
 * each answer arrives: threads follow them while the hierarchy nests lanes, requests always; a
 * launched lane whose launcher hasn't answered lists its requests nowhere.
 */
export function useSpaceScope(threads: readonly EnvironmentThreadShell[]): SpaceScope | null {
  const settings = useForkSettings();
  const groups = useSidebarProjectGroups();
  const senders = useForkLauncherSenders();
  const now = `${useNowMinute()}:00.000Z`;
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
    unresolvedLanes: unresolvedLaneKeys(threads, senders, settings, now),
  });
}
