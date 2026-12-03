import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useEffect } from "react";

import { useThreadActions } from "~/hooks/useThreadActions";
import { useQuietThreadShells } from "~/state/entities";

import { useForkSettings } from "./forkSettings";
import { createSettleWhenDoneRunner, useSettleWhenDoneMarks } from "./settleWhenDone";

// Kept for the app session, so a remount never settles a lane twice at once.
const applyMarks = createSettleWhenDoneRunner();

/** Settles marked lanes as they finish; subscribes to thread shells only while any is marked. */
export function SettleWhenDone() {
  const marks = useSettleWhenDoneMarks();
  return Object.keys(marks).length > 0 ? <SettleWhenDoneWatcher /> : null;
}

function SettleWhenDoneWatcher() {
  const marks = useSettleWhenDoneMarks();
  const threads: readonly EnvironmentThreadShell[] = useQuietThreadShells();
  const { threadPlacementOverrides, spaces } = useForkSettings();
  const { settleFinishedLane } = useThreadActions();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- settles marked lanes on the server once their shells show a clean finish, including lanes that finished while the app was closed
  useEffect(() => {
    void applyMarks({
      marks,
      threads,
      placementOverrides: threadPlacementOverrides,
      keptKeys: new Set(spaces.flatMap((space) => space.gridThreadKeys)),
      now: new Date().toISOString(),
      settle: settleFinishedLane,
    });
  }, [marks, threads, threadPlacementOverrides, spaces, settleFinishedLane]);

  return null;
}
