import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";

import { useForkSettings } from "./forkSettings";
import { sharedResult, sharedValue } from "./sharedResult";
import { useSidebarSpaceId } from "./sidebarSpace";
import { resolveSpaceScope, type SpaceScope } from "./spacesView.logic";
import type { LauncherEdges } from "./sidebarLineage";
import {
  sharedLauncherEdges,
  useForkLauncherSenders,
  useUnresolvedLaneKeys,
} from "./useLaunchedLanes";

const NO_EDGES: LauncherEdges = new Map();
const NO_THREADS: readonly EnvironmentThreadShell[] = [];

const scopeInput =
  sharedValue<
    Parameters<typeof resolveSpaceScope<EnvironmentThreadShell, SidebarProjectSnapshot>>[0]
  >();
const sharedSpaceScope = sharedResult((input: ReturnType<typeof scopeInput>) =>
  resolveSpaceScope(input),
);

/**
 * The sidebar's active Space, for what follows it, such as the Artifacts page; null while Spaces are off or
 * there is only one. Launcher edges come from the session cache the sidebar fills, followed as
 * each answer arrives: threads follow them while the hierarchy nests lanes, requests always; a
 * launched lane whose launcher is being looked up lists its requests nowhere meanwhile.
 */
export function useSpaceScope(threads: readonly EnvironmentThreadShell[]): SpaceScope | null {
  const settings = useForkSettings();
  const sidebarSpaceId = useSidebarSpaceId();
  const groups = useSidebarProjectGroups();
  const senders = useForkLauncherSenders();
  const now = `${useNowMinute()}:00.000Z`;
  const unresolvedLanes = useUnresolvedLaneKeys(settings.spacesEnabled ? threads : NO_THREADS, now);
  if (!settings.spacesEnabled) return null;
  const launchers = sharedLauncherEdges(threads, senders);
  const { spaces, defaultSpaceId } = settings;
  const activeSpaceId = sidebarSpaceId ?? settings.activeSpaceId;
  return sharedSpaceScope(
    scopeInput({
      state: { spaces, defaultSpaceId, activeSpaceId },
      groups,
      threads,
      launcherEdges: settings.sidebarHierarchyEnabled ? launchers : NO_EDGES,
      requestLaunchers: launchers,
      unresolvedLanes,
    }),
  );
}

/** The Space to show for what only another one than the active `lists`; null for none. */
export function useSpaceListing(
  lists: ((space: SpaceScope | null) => boolean) | null,
): string | null {
  const { spacesEnabled, spaces, defaultSpaceId, activeSpaceId } = useForkSettings();
  const groups = useSidebarProjectGroups();
  if (!spacesEnabled || lists === null) return null;
  const inSpace = (spaceId: string | null) =>
    lists(
      resolveSpaceScope({
        state: { spaces, defaultSpaceId, activeSpaceId: spaceId },
        groups,
        threads: NO_THREADS,
      }),
    );
  return inSpace(activeSpaceId) ? null : (spaces.find((space) => inSpace(space.id))?.id ?? null);
}
