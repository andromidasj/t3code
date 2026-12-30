import { scopedThreadKey } from "@t3tools/client-runtime/environment";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import { useThreadRouteRef } from "~/hooks/useThreadRouteTarget";
import { useQuietThreadShells } from "~/state/entities";

import { useForkSettings } from "./forkSettings";
import { mayWorkForLauncher } from "./launchedLanes";
import { canHoldAsk } from "./liveThreads.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";
import type { LauncherEdges } from "./sidebarLineage";
import { resolveSpaceScope } from "./spacesView.logic";
import { hasOpenAsks, useReadThreadAsks } from "./threadAskStore";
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
  const scopesBy = (launcherEdges: LauncherEdges, requestLaunchers: LauncherEdges) =>
    threadsInboxSpaces(settings).map((space) =>
      resolveSpaceScope({
        state: { spaces, defaultSpaceId, activeSpaceId: space.id },
        groups,
        threads,
        launcherEdges,
        requestLaunchers,
        unresolvedLanes,
      }),
    );
  const scopes = scopesBy(settings.sidebarHierarchyEnabled ? launchers : NO_EDGES, launchers);
  // Work of a listed thread counts wherever it is done, and so do the asks it leaves open.
  const workScopes = scopesBy(workLaunchers, workLaunchers);
  const isIn = (within: typeof scopes, key: string) =>
    within.some(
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
        (isIn(scopes, key) ||
          ((mayWorkForLauncher(thread) || hasOpenAsks(key)) && isIn(workScopes, key)))
      );
    })
    .map(sidebarThreadKey)
    .toSorted()
    .join("\n");
  useReadThreadAsks(keys, openKey);
  return null;
}
