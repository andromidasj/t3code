import { scopedThreadKey } from "@t3tools/client-runtime/environment";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import { useThreadRouteRef } from "~/hooks/useThreadRouteTarget";
import { useQuietThreadShells } from "~/state/entities";

import { useForkSettings } from "./forkSettings";
import { canHoldAsk } from "./liveThreads.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";
import type { LauncherEdges } from "./sidebarLineage";
import { resolveSpaceScope } from "./spacesView.logic";
import { useReadThreadAsks } from "./threadAskStore";
import { threadsInboxSpaces } from "./threadsInboxMode";
import { useSaveWorkflowWaits } from "./useSpaceWorkflows";
import {
  sharedLauncherEdges,
  sharedWorkLaunchers,
  useForkLauncherSenders,
  useUnresolvedLaneKeys,
} from "./useLaunchedLanes";

const NO_EDGES: LauncherEdges = new Map();

/** Reads the asks of the Spaces whose threads are their inbox, whichever Space shows. */
export function ThreadsInboxSync() {
  const on = threadsInboxSpaces(useForkSettings()).length > 0;
  return on ? (
    <>
      <ReadThreadAsks />
      <SaveWorkflowWaits />
    </>
  ) : null;
}

function SaveWorkflowWaits() {
  useSaveWorkflowWaits();
  return null;
}

/** The Spaces' unsettled threads, and the open one whatever its state. */
function ReadThreadAsks() {
  const settings = useForkSettings();
  const threads = useQuietThreadShells();
  const groups = useSidebarProjectGroups();
  const senders = useForkLauncherSenders();
  const now = `${useNowMinute()}:00.000Z`;
  const unresolvedLanes = useUnresolvedLaneKeys(threads, now);
  const openRef = useThreadRouteRef();
  const openKey = openRef === null ? null : scopedThreadKey(openRef);
  const launchers = sharedLauncherEdges(threads, senders);
  const workLaunchers = sharedWorkLaunchers(threads, senders);
  const { spaces, defaultSpaceId } = settings;
  const scopes = threadsInboxSpaces(settings).map((space) =>
    resolveSpaceScope({
      state: { spaces, defaultSpaceId, activeSpaceId: space.id },
      groups,
      threads,
      launcherEdges: settings.sidebarHierarchyEnabled ? launchers : NO_EDGES,
      requestLaunchers: launchers,
      unresolvedLanes,
    }),
  );
  const inScope = (key: string | undefined) =>
    key !== undefined &&
    scopes.some(
      (scope) => scope === null || scope.threadKeys.has(key) || scope.requestThreadKeys.has(key),
    );
  const keys = threads
    .filter((thread) => {
      const key = sidebarThreadKey(thread);
      return (
        thread.deletedAt === null &&
        // A side chat's copy of the conversation asks nothing.
        thread.lineage.sideChat !== true &&
        (key === openKey || canHoldAsk(thread, now)) &&
        // Work of a listed thread counts wherever it is done.
        (inScope(key) || inScope(workLaunchers.get(key)))
      );
    })
    .map(sidebarThreadKey)
    .toSorted()
    .join("\n");
  useReadThreadAsks(keys, openKey);
  return null;
}
