import { useAtomValue } from "@effect/atom-react";
import type { WorkflowRunsSnapshot } from "@t3tools/contracts/workflow";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { workflowEnvironmentIdsAtom } from "~/components/workflows/useWorkflowEnvironmentIds";
import { serverEnvironment } from "~/state/server";

import { useForkSettings } from "./forkSettings";
import { sharedResult } from "./sharedResult";
import { resolveSpaces, type SidebarSpace } from "./spaces.logic";
import {
  spaceWorkflowSnapshot,
  workflowWaits,
  type MachineWorkflows,
  type WorkflowWaits,
} from "./spaceWorkflows.logic";
import { threadsInboxSpaces } from "./threadsInboxMode";

// The server's own count can't be told by Space, so the runs themselves are watched.
const machineWorkflowsAtom = Atom.make((get): readonly MachineWorkflows[] =>
  get(workflowEnvironmentIdsAtom).map((environmentId) => ({
    environmentId,
    snapshot: AsyncResult.getOrElse(
      get(serverEnvironment.workflowsLive({ environmentId, input: {} })),
      () => null,
    ),
  })),
);
const NO_MACHINES: readonly MachineWorkflows[] = [];
const noMachinesAtom = Atom.make(NO_MACHINES);

const sharedWaits = sharedResult(
  (
    machines: readonly MachineWorkflows[],
    spaces: readonly SidebarSpace[],
    defaultSpaceId: string | null,
  ): WorkflowWaits =>
    workflowWaits(machines, resolveSpaces({ spaces, defaultSpaceId, activeSpaceId: null })),
);

/** What waits on the user in workflows, by Space; watched only while some Space's threads are its inbox. */
export function useWorkflowWaits(): WorkflowWaits {
  const settings = useForkSettings();
  const watched = threadsInboxSpaces(settings).length > 0;
  const machines = useAtomValue(watched ? machineWorkflowsAtom : noMachinesAtom);
  return sharedWaits(machines, settings.spaces, settings.defaultSpaceId);
}

const sharedSpaceSnapshot = sharedResult(
  (
    snapshot: WorkflowRunsSnapshot,
    spaces: readonly SidebarSpace[],
    defaultSpaceId: string | null,
    spaceId: string,
  ) =>
    spaceWorkflowSnapshot(
      snapshot,
      resolveSpaces({ spaces, defaultSpaceId, activeSpaceId: null }),
      spaceId,
    ),
);

/** The Space the Workflows page is narrowed to, while it still exists. */
export function useWorkflowsSpace(spaceId: string | undefined): SidebarSpace | null {
  const settings = useForkSettings();
  if (spaceId === undefined || !settings.spacesEnabled) return null;
  return resolveSpaces(settings).spaces.find((space) => space.id === spaceId) ?? null;
}

/** A machine's runs as the Workflows page lists them: only `spaceId`'s, or all for null. */
export function useWorkflowsOfSpace(
  snapshot: WorkflowRunsSnapshot | null,
  spaceId: string | null,
): WorkflowRunsSnapshot | null {
  const { spaces, defaultSpaceId } = useForkSettings();
  return snapshot === null || spaceId === null
    ? snapshot
    : sharedSpaceSnapshot(snapshot, spaces, defaultSpaceId, spaceId);
}
