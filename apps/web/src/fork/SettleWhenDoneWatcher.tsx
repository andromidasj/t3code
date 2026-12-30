import { parseScopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useEffect } from "react";

import { useThreadActions } from "~/hooks/useThreadActions";
import { useQuietThreadShell, useQuietThreadShells } from "~/state/entities";

import { useForkSettings } from "./forkSettings";
import { followsSettledParent, settlingLauncherEdges } from "./settleCascade";
import {
  clearSettleWhenDoneFor,
  createSettleWhenDoneRunner,
  intermediateOwnerKeys,
  readSettleWhenDoneMarks,
  useSettleWhenDoneMarks,
  type SettleWhenDoneMark,
} from "./settleWhenDone";
import type { LauncherEdges } from "./sidebarLineage";
import { readAskHold } from "./threadAskStore";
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
  const settings = useForkSettings();
  // Marks an older build made can hold a jobs thread's report, which no longer goes along.
  const launcherEdges = settlingLauncherEdges(
    useForkLauncherEdges(),
    useQuietThreadShells(),
    settings,
  );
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
      {intermediateOwnerKeys(marks).map((key) => (
        <MarkOwner key={key} ownerKey={key} launcherEdges={launcherEdges} />
      ))}
    </>
  );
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
  const { threadPlacementOverrides: placementOverrides } = useForkSettings();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops the stored marks that depend on a lane once the user takes it over
  useEffect(() => {
    if (thread === null) return;
    const now = new Date().toISOString();
    if (!followsSettledParent(thread, { placementOverrides, now, launcherEdges })) {
      clearSettleWhenDoneFor(ownerKey);
    }
  }, [thread, placementOverrides, ownerKey, launcherEdges]);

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
  const { threadPlacementOverrides: placementOverrides } = useForkSettings();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- settles the marked lane on the server once its shell shows a clean finish, including a lane that finished while the app was closed
  useEffect(() => {
    void applyMark({
      key: laneKey,
      mark,
      thread,
      context: { placementOverrides, now: new Date().toISOString(), launcherEdges },
      settle: async (ref, ownerKeys) => {
        const hold = thread === null ? null : await readAskHold(thread);
        if (hold === "asks") clearSettleWhenDoneFor(laneKey);
        // The user may have taken the mark back during the read.
        const marked = readSettleWhenDoneMarks()[laneKey] !== undefined;
        return hold === null && marked ? settle(ref, ownerKeys) : { _tag: "Held" };
      },
    });
  }, [laneKey, mark, thread, placementOverrides, settle, launcherEdges]);

  return null;
}
