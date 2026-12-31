import { scopedThreadKey } from "@t3tools/client-runtime/environment";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useThreadRouteRef } from "~/hooks/useThreadRouteTarget";
import { useQuietThreadShells } from "~/state/entities";

import { canHoldAsk } from "./liveThreads.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";
import { useReadThreadAsks } from "./threadAskStore";
import { useSaveWorkflowWaits } from "./useSpaceWorkflows";

/** Reads what waits on the user in every Space, whichever one shows. */
export function ThreadsInboxSync() {
  return (
    <>
      <ReadThreadAsks />
      <SaveWorkflowWaits />
    </>
  );
}

function SaveWorkflowWaits() {
  useSaveWorkflowWaits();
  return null;
}

/** The unsettled threads, and the open one whatever its state. */
function ReadThreadAsks() {
  const threads = useQuietThreadShells();
  const now = `${useNowMinute()}:00.000Z`;
  const openRef = useThreadRouteRef();
  const openKey = openRef === null ? null : scopedThreadKey(openRef);
  const keys = threads
    .filter(
      (thread) =>
        thread.deletedAt === null &&
        // A side chat's copy of the conversation asks nothing.
        thread.lineage.sideChat !== true &&
        (sidebarThreadKey(thread) === openKey || canHoldAsk(thread, now)),
    )
    .map(sidebarThreadKey)
    .toSorted()
    .join("\n");
  useReadThreadAsks(keys, openKey);
  return null;
}
