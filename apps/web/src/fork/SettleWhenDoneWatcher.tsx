import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useEffect } from "react";

import { useThreadActions } from "~/hooks/useThreadActions";
import { useQuietThreadShell } from "~/state/entities";

import { useForkSettings } from "./forkSettings";
import {
  createSettleWhenDoneRunner,
  useSettleWhenDoneMarks,
  type SettleWhenDoneMark,
} from "./settleWhenDone";

// Kept for the app session, so a remount never settles a lane twice at once.
const applyMark = createSettleWhenDoneRunner();

type SettleFinishedLane = ReturnType<typeof useThreadActions>["settleFinishedLane"];

/** Settles marked lanes as they finish; subscribes to nothing while none is marked. */
export function SettleWhenDone() {
  const marks = Object.entries(useSettleWhenDoneMarks());
  return marks.length > 0 ? <MarkedLanes marks={marks} /> : null;
}

function MarkedLanes({
  marks,
}: {
  readonly marks: ReadonlyArray<readonly [string, SettleWhenDoneMark]>;
}) {
  const { settleFinishedLane } = useThreadActions();
  return marks.map(([key, mark]) => (
    <MarkedLane key={key} laneKey={key} mark={mark} settle={settleFinishedLane} />
  ));
}

// One lane's own shell, not the sidebar's list, which leaves out threads hidden by tag.
function MarkedLane({
  laneKey,
  mark,
  settle,
}: {
  readonly laneKey: string;
  readonly mark: SettleWhenDoneMark;
  readonly settle: SettleFinishedLane;
}) {
  const thread = useQuietThreadShell(scopeThreadRef(mark.environmentId, mark.threadId));
  const { threadPlacementOverrides, spaces } = useForkSettings();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- settles the marked lane on the server once its shell shows a clean finish, including a lane that finished while the app was closed
  useEffect(() => {
    void applyMark({
      key: laneKey,
      mark,
      thread,
      context: {
        placementOverrides: threadPlacementOverrides,
        keptKeys: new Set(spaces.flatMap((space) => space.gridThreadKeys)),
        now: new Date().toISOString(),
      },
      settle,
    });
  }, [laneKey, mark, thread, threadPlacementOverrides, spaces, settle]);

  return null;
}
