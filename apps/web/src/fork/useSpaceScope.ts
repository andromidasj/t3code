import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { useProjects } from "~/state/entities";

import { boardForSpace, parseBoardItemKey } from "./board.logic";
import type { BoardData } from "./boardData";
import { useForkSettings, type ForkSettings } from "./forkSettings";
import { sharedResult, sharedValue } from "./sharedResult";
import { resolveSpaceScope, type SpaceScope } from "./spacesView.logic";
import type { LauncherEdges } from "./sidebarLineage";
import {
  sharedLauncherEdges,
  useForkLauncherSenders,
  useUnresolvedLaneKeys,
} from "./useLaunchedLanes";

const NO_EDGES: LauncherEdges = new Map();
const NO_THREADS: readonly EnvironmentThreadShell[] = [];

const sharedGroups = sharedValue<ReadonlyArray<SidebarProjectSnapshot>>();
const sharedLaneKeys = sharedValue<ReadonlySet<string>>();
const sharedSpaceScope = sharedResult(
  (
    settings: ForkSettings,
    groups: ReadonlyArray<SidebarProjectSnapshot>,
    threads: readonly EnvironmentThreadShell[],
    launchers: LauncherEdges,
    unresolvedLanes: ReadonlySet<string>,
  ): SpaceScope | null =>
    resolveSpaceScope({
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
    }),
);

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
  return sharedSpaceScope(
    settings,
    sharedGroups(groups),
    threads,
    sharedLauncherEdges(threads, senders),
    sharedLaneKeys(unresolvedLanes),
  );
}

/** The Space to show for the ask `key` names when only another one lists its desk, else null. */
export function useSpaceOfAsk(data: BoardData | null, key: string | null): string | null {
  const { spacesEnabled, spaces, defaultSpaceId, activeSpaceId } = useForkSettings();
  const groups = useSidebarProjectGroups();
  const projects = useProjects();
  const deskSlug = key === null ? undefined : parseBoardItemKey(key)?.deskSlug;
  if (!spacesEnabled || deskSlug === undefined) return null;
  const lists = (spaceId: string | null) =>
    boardForSpace(
      data,
      projects,
      resolveSpaceScope({
        state: { spaces, defaultSpaceId, activeSpaceId: spaceId },
        groups,
        threads: NO_THREADS,
      }),
    )?.desks.some((desk) => desk.slug === deskSlug) === true;
  return lists(activeSpaceId) ? null : (spaces.find((space) => lists(space.id))?.id ?? null);
}
