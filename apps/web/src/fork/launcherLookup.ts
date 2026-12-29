import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { connectionAtomRuntime } from "~/connection/runtime";

import { launchMessageItemId, type LaunchedLaneRef } from "./launchedLanes";

const firstTurnItemRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "fork:launched-lane:first-turn-item",
  tag: ORCHESTRATION_V2_WS_METHODS.getTurnItem,
});

/**
 * One `orchestration.getTurnItem` read of the lane's first item; null when the thread has no
 * such item. Rejects when the read fails, so the caller can try again later.
 */
export async function readFirstTurnItem(
  registry: AtomRegistry.AtomRegistry,
  ref: LaunchedLaneRef,
  signal?: AbortSignal,
): Promise<OrchestrationV2TurnItem | null> {
  const result = await runAtomCommand(
    registry,
    firstTurnItemRead,
    {
      environmentId: ref.environmentId,
      input: { threadId: ref.threadId, itemId: launchMessageItemId(ref.threadId) },
    },
    { reportFailure: false, reportDefect: false, signal },
  );
  if (result._tag !== "Success") throw new Error("The launched lane's first item did not load.");
  return result.value.item;
}
