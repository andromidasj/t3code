import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { WorkflowRunsSnapshot } from "@t3tools/contracts/workflow";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect } from "react";

import { workflowEnvironmentIdsAtom } from "~/components/workflows/useWorkflowEnvironmentIds";
import { environmentPresentations, environmentSummaries } from "~/state/presentation";
import { serverEnvironment } from "~/state/server";

import { useForkSettings } from "./forkSettings";
import { savedWorkflowWaitsAtom, saveWorkflowWaits } from "./savedWorkflowWaits";
import { sharedResult } from "./sharedResult";
import { resolveSpaces, type SidebarSpace } from "./spaces.logic";
import {
  spaceWorkflowSnapshot,
  threadWorkflowQuestions,
  waitingWorkflows,
  workflowWaits,
  type MachineWorkflows,
  type ThreadWorkflowQuestion,
  type WorkflowWaits,
} from "./spaceWorkflows.logic";
import { threadsInboxSpaces, useThreadsInboxSpace } from "./threadsInboxMode";

// The server's own count can't be told by Space, so the runs themselves are watched.
const liveWorkflowsAtom = Atom.make((get) =>
  get(workflowEnvironmentIdsAtom).map((environmentId) => ({
    environmentId,
    snapshot: AsyncResult.getOrElse(
      get(serverEnvironment.workflowsLive({ environmentId, input: {} })),
      () => null,
    ),
  })),
);
/** Every machine's list; what last waited on one that can't be reached or hasn't answered yet. */
const machineWorkflowsAtom = Atom.make((get): readonly MachineWorkflows[] => {
  const live = new Map(
    get(liveWorkflowsAtom).map(({ environmentId, snapshot }) => [environmentId, snapshot]),
  );
  const saved = get(savedWorkflowWaitsAtom);
  return get(environmentSummaries.environmentIdsAtom).flatMap((environmentId) => {
    const listed = live.get(environmentId);
    const snapshot = listed ? waitingWorkflows(listed) : (saved[environmentId] ?? null);
    return snapshot === null ? [] : [{ environmentId, snapshot, reached: live.has(environmentId) }];
  });
});
/** The connected machines that have workflows off, whose last waits are over. */
const workflowsOffAtom = Atom.make((get) => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  return get(environmentSummaries.connectedEnvironmentIdsAtom).filter(
    (id) => configs.get(id)?.settings.workflowsEnabled === false,
  );
});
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

/** Keeps what waits on each machine for when it can't be reached. */
export function useSaveWorkflowWaits(): void {
  const live = useAtomValue(liveWorkflowsAtom);
  const off = useAtomValue(workflowsOffAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes the machines' lists to this device's storage as they change
  useEffect(() => {
    for (const { environmentId, snapshot } of live) {
      if (snapshot !== null) saveWorkflowWaits(environmentId, snapshot);
    }
    for (const environmentId of off) saveWorkflowWaits(environmentId, null);
  }, [live, off]);
}

const NO_QUESTIONS: readonly ThreadWorkflowQuestion[] = [];

/** The open workflow questions that belong to the thread, while its Space's threads are the inbox. */
export function useThreadWorkflowQuestions(
  threadRef: ScopedThreadRef,
): readonly ThreadWorkflowQuestion[] {
  const settings = useForkSettings();
  const watched = useThreadsInboxSpace() !== null;
  const machines = useAtomValue(watched ? machineWorkflowsAtom : noMachinesAtom);
  return watched
    ? threadWorkflowQuestions(machines, resolveSpaces(settings), threadRef)
    : NO_QUESTIONS;
}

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
