import { parseScopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useEffect } from "react";

import { useThreadActions } from "~/hooks/useThreadActions";
import { useQuietThreadShell } from "~/state/entities";

import { useForkSettings } from "./forkSettings";
import { followsSettledParent } from "./settleCascade";
import {
  clearSettleWhenDoneFor,
  createSettleWhenDoneRunner,
  intermediateOwnerKeys,
  useSettleWhenDoneMarks,
  type SettleWhenDoneMark,
} from "./settleWhenDone";
import type { LauncherEdges } from "./sidebarLineage";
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
  const launcherEdges = useForkLauncherEdges();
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

function useSettleContext() {
  const { threadPlacementOverrides, spaces } = useForkSettings();
  return {
    placementOverrides: threadPlacementOverrides,
    keptKeys: new Set(spaces.flatMap((space) => space.gridThreadKeys)),
  };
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
  const { placementOverrides, keptKeys } = useSettleContext();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops the stored marks that depend on a lane once the user takes it over
  useEffect(() => {
    if (thread === null) return;
    const now = new Date().toISOString();
    if (!followsSettledParent(thread, { placementOverrides, keptKeys, now, launcherEdges })) {
      clearSettleWhenDoneFor(ownerKey);
    }
  }, [thread, placementOverrides, keptKeys, ownerKey, launcherEdges]);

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
  const { placementOverrides, keptKeys } = useSettleContext();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- settles the marked lane on the server once its shell shows a clean finish, including a lane that finished while the app was closed
  useEffect(() => {
    void applyMark({
      key: laneKey,
      mark,
      thread,
      context: { placementOverrides, keptKeys, now: new Date().toISOString(), launcherEdges },
      settle,
    });
  }, [laneKey, mark, thread, placementOverrides, keptKeys, settle, launcherEdges]);

  return null;
}
