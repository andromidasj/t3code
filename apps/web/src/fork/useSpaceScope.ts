import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { useProjects } from "~/state/entities";

import { boardForSpace } from "./board.logic";
import type { BoardData } from "./boardData";
import { useForkSettings } from "./forkSettings";
import { sharedResult, sharedValue } from "./sharedResult";
import { useSidebarSpaceId } from "./sidebarSpace";
import { resolveSpaceScope, type SpaceScope } from "./spacesView.logic";
import type { LauncherEdges } from "./sidebarLineage";
import { useRequestLaunchers, useUnplacedLanes } from "./workstreamOwnership";
import { useWorkstreamsMode } from "./workstreamsMode";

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
 * The sidebar's active Space, for the Board and Home to follow; null while Spaces are off or
 * there is only one. Launcher edges come from the session cache the sidebar fills, followed as
 * each answer arrives: threads follow them while the hierarchy nests lanes, requests always; a
 * launched lane whose launcher is being looked up lists its requests nowhere meanwhile.
 */
export function useSpaceScope(threads: readonly EnvironmentThreadShell[]): SpaceScope | null {
  const settings = useForkSettings();
  const sidebarSpaceId = useSidebarSpaceId();
  const groups = useSidebarProjectGroups();
  const workstreams = useWorkstreamsMode();
  const launchers = useRequestLaunchers(threads);
  const now = `${useNowMinute()}:00.000Z`;
  const unresolvedLanes = useUnplacedLanes(settings.spacesEnabled ? threads : NO_THREADS, now);
  if (!settings.spacesEnabled) return null;
  const { spaces, defaultSpaceId } = settings;
  const activeSpaceId = sidebarSpaceId ?? settings.activeSpaceId;
  return sharedSpaceScope(
    scopeInput({
      state: { spaces, defaultSpaceId, activeSpaceId },
      groups,
      threads,
      launcherEdges: settings.sidebarHierarchyEnabled || workstreams ? launchers : NO_EDGES,
      requestLaunchers: launchers,
      unresolvedLanes,
    }),
  );
}

/** The Space to show for a desk when only another one lists it, else null. */
export function useSpaceOfDesk(
  data: BoardData | null,
  deskSlug: string | undefined,
): string | null {
  const { spacesEnabled, spaces, defaultSpaceId, activeSpaceId } = useForkSettings();
  const groups = useSidebarProjectGroups();
  const projects = useProjects();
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
