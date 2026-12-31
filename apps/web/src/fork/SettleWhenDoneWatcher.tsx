import { parseScopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useEffect } from "react";

import { useThreadActions } from "~/hooks/useThreadActions";
import { readThreadShell, useQuietThreadShell, useQuietThreadShells } from "~/state/entities";

import { followsSettledParent } from "./settleCascade";
import {
  clearSettleWhenDoneFor,
  createSettleWhenDoneRunner,
  intermediateOwnerKeys,
  observeSettledRoot,
  readSettleWhenDoneMarks,
  rootOwnerKeys,
  settleWhenDoneVerdict,
  useSettleWhenDoneMarks,
  type SettleWhenDoneMark,
} from "./settleWhenDone";
import type { LauncherEdges } from "./sidebarLineage";
import { readAskHold } from "./threadAskStore";
import { launchersThatRead } from "./threadsReadByUser.logic";
import { useForkLauncherEdges } from "./useLaunchedLanes";

// Kept for the app session, so a remount never settles a lane twice at once.
const applyMark = createSettleWhenDoneRunner();

type SettleFinishedLane = ReturnType<typeof useThreadActions>["settleFinishedLane"];

/** Settles marked lanes as they finish; subscribes to nothing while none is marked. */
export function SettleWhenDone() {
  const marks = useSettleWhenDoneMarks();
  return Object.keys(marks).length > 0 ? <MarkedLanes marks={marks} /> : null;
}

function MarkedLanes({ marks }: { readonly marks: Readonly<Record<string, SettleWhenDoneMark>> }) {
  const { settleFinishedLane } = useThreadActions();
  // Marks an older build made can hold a jobs thread's report, which no longer goes along.
  const launcherEdges = launchersThatRead(useForkLauncherEdges(), useQuietThreadShells());
  return (
    <>
      {Object.entries(marks).map(([key, mark]) => (
        <MarkedLane
          key={key}
          laneKey={key}
          mark={mark}
          settle={settleFinishedLane}
          launcherEdges={launcherEdges}
        />
      ))}
      {rootOwnerKeys(marks).map((key) => (
        <MarkRoot key={key} rootKey={key} />
      ))}
      {intermediateOwnerKeys(marks).map((key) => (
        <MarkOwner key={key} ownerKey={key} launcherEdges={launcherEdges} />
      ))}
    </>
  );
}

/** The thread the user settled; once they unsettle it on any client, its marks are dropped. */
function MarkRoot({ rootKey }: { readonly rootKey: string }) {
  const thread = useQuietThreadShell(parseScopedThreadKey(rootKey));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops the stored marks under a thread once another client unsettles it
  useEffect(() => {
    if (thread !== null) observeSettledRoot(rootKey, thread);
  }, [thread, rootKey]);

  return null;
}

/** A lane marks depend on; once the user takes it over (even after it settled) they're dropped. */
function MarkOwner({
  ownerKey,
  launcherEdges,
}: {
  readonly ownerKey: string;
  readonly launcherEdges: LauncherEdges;
}) {
  const thread = useQuietThreadShell(parseScopedThreadKey(ownerKey));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops the stored marks that depend on a lane once the user takes it over
  useEffect(() => {
    if (thread === null) return;
    const now = new Date().toISOString();
    if (!followsSettledParent(thread, { now, launcherEdges })) {
      clearSettleWhenDoneFor(ownerKey);
    }
  }, [thread, ownerKey, launcherEdges]);

  return null;
}

// One lane's own shell, not the sidebar's list, which leaves out threads hidden by tag.
function MarkedLane({
  laneKey,
  mark,
  settle,
  launcherEdges,
}: {
  readonly laneKey: string;
  readonly mark: SettleWhenDoneMark;
  readonly settle: SettleFinishedLane;
  readonly launcherEdges: LauncherEdges;
}) {
  const thread = useQuietThreadShell(scopeThreadRef(mark.environmentId, mark.threadId));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- settles the marked lane on the server once its shell shows a clean finish, including a lane that finished while the app was closed
  useEffect(() => {
    void applyMark({
      key: laneKey,
      mark,
      thread,
      context: { now: new Date().toISOString(), launcherEdges },
      settle: async (ref, ownerKeys) => {
        const hold = thread === null ? null : await readAskHold(thread);
        // The user may have taken the lane or its mark back during the read.
        const latest = readThreadShell(ref);
        const verdict = settleWhenDoneVerdict(latest, {
          now: new Date().toISOString(),
          launcherEdges,
        });
        if (hold === "asks" || verdict === "clear") clearSettleWhenDoneFor(laneKey);
        const marked = readSettleWhenDoneMarks()[laneKey] !== undefined;
        const sameRun = latest?.latestRun?.runId === thread?.latestRun?.runId;
        return hold === null && verdict === "settle" && sameRun && marked
          ? settle(ref, ownerKeys)
          : { _tag: "Held" };
      },
    });
  }, [laneKey, mark, thread, settle, launcherEdges]);

  return null;
}
