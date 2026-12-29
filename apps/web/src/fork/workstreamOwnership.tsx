import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { useEffect } from "react";

import { useQuietThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";

import { lastActivityMs } from "./hybridThreads.logic";
import { sharedResult } from "./sharedResult";
import { isThreadRunning, isWaitingOnUser, sidebarThreadKey } from "./sidebarHierarchy";
import type { LauncherEdges } from "./sidebarLineage";
import {
  readForkLauncherEdges,
  sharedLauncherEdges,
  useForkLauncherEdges,
  useForkLauncherSenders,
  useUnresolvedLaneKeys,
} from "./useLaunchedLanes";
import {
  ownerEdges,
  ownersToRead,
  resolveOwnership,
  type LaneOwners,
  type ThreadOwnership,
} from "./workstreamOwners.logic";
import {
  learnFromLaunchers,
  OWNER_READ_BATCH,
  readLaneOwners,
  useLaneOwners,
  useReadLaneOwners,
  useUnansweredLanes,
} from "./workstreamOwnerStore";
import { readWorkstreamsMode, useWorkstreamsMode } from "./workstreamsMode";

type Threads = ReadonlyArray<EnvironmentThreadShell>;

const NO_THREADS: Threads = [];

const sharedOwnership = sharedResult(
  (threads: Threads, owners: LaneOwners): ReadonlyMap<string, ThreadOwnership> =>
    resolveOwnership(threads, owners),
);
const sharedEdges = sharedResult(
  (threads: Threads, ownership: ReadonlyMap<string, ThreadOwnership>): LauncherEdges =>
    ownerEdges(threads, ownership),
);
const beingPlaced = sharedResult(
  (
    threads: Threads,
    ownership: ReadonlyMap<string, ThreadOwnership>,
    unanswered: ReadonlySet<string>,
    connected: ReadonlyArray<string>,
  ): ReadonlySet<string> =>
    new Set(
      lookedUp(threads).flatMap((thread) => {
        const key = sidebarThreadKey(thread);
        return ownership.get(key)?.kind === "unread" &&
          connected.includes(thread.environmentId) &&
          !unanswered.has(key)
          ? [key]
          : [];
      }),
    ),
);
const byPressing = (thread: EnvironmentThreadShell) =>
  isWaitingOnUser(thread)
    ? 0
    : thread.latestRun?.status === "failed"
      ? 1
      : isThreadRunning(thread)
        ? 2
        : 3;
/** The threads a surface can list, whose owner it needs: what waits, failed or runs first. */
const lookedUp = sharedResult((threads: Threads): Threads =>
  threads
    .filter(
      (thread) =>
        thread.deletedAt == null &&
        thread.archivedAt == null &&
        (thread.settledOverride !== "settled" || isWaitingOnUser(thread)),
    )
    .toSorted((a, b) => byPressing(a) - byPressing(b) || lastActivityMs(b) - lastActivityMs(a)),
);

/** Who stands above each loaded thread, as far as it is known now (resolveOwnership). */
export const useThreadOwnership = (threads: Threads): ReadonlyMap<string, ThreadOwnership> =>
  sharedOwnership(threads, useLaneOwners());

/** The looked-up owners as the edges Spaces and the sidebar nest by, across machines. */
export const useOwnerEdges = (threads: Threads): LauncherEdges =>
  sharedEdges(threads, useThreadOwnership(threads));

/** The same edges, read now, for code outside React. */
export const readOwnerEdges = (threads: Threads): LauncherEdges =>
  sharedEdges(threads, sharedOwnership(threads, readLaneOwners()));

/**
 * The lanes whose owner is on its way: listed nowhere until it answers, a moment after they load.
 * One whose read failed, or whose machine is offline, isn't here, and lists without an owner.
 */
export function useLanesBeingPlaced(threads: Threads): ReadonlySet<string> {
  return beingPlaced(
    threads,
    useThreadOwnership(threads),
    useUnansweredLanes(),
    useConnectedEnvironmentIds(),
  );
}

/**
 * The launchers the sidebar nests lanes by: every owner, on any machine, while Workstreams is on,
 * else useForkLauncherEdges'.
 */
export function useSidebarLauncherEdges(): LauncherEdges {
  const workstreams = useWorkstreamsMode();
  const owned = useOwnerEdges(useQuietThreadShells());
  const launched = useForkLauncherEdges(!workstreams);
  return workstreams ? owned : launched;
}

/** The launchers a thread's requests follow to their Space, nested or not. */
export function useRequestLaunchers(threads: Threads): LauncherEdges {
  const workstreams = useWorkstreamsMode();
  const owned = useOwnerEdges(threads);
  const launched = sharedLauncherEdges(threads, useForkLauncherSenders());
  return workstreams ? owned : launched;
}

/** The lanes no Space lists the requests of yet, as their launcher is being read. */
export function useUnplacedLanes(threads: Threads, now: string): ReadonlySet<string> {
  const workstreams = useWorkstreamsMode();
  const placing = useLanesBeingPlaced(workstreams ? threads : NO_THREADS);
  const unresolved = useUnresolvedLaneKeys(workstreams ? NO_THREADS : threads, now);
  return workstreams ? placing : unresolved;
}

/** Reads the owners the mode's surfaces need, for as long as it is on. Mounted once. */
export function WorkstreamOwnerReads() {
  return useWorkstreamsMode() ? <OwnerReads /> : null;
}

function OwnerReads() {
  const threads: Threads = useQuietThreadShells();
  const ownership = useThreadOwnership(threads);
  const launchers = useForkLauncherSenders();
  const connected = new Set<string>(useConnectedEnvironmentIds());
  const unanswered = useUnansweredLanes();
  const byKey = new Map(threads.map((thread) => [sidebarThreadKey(thread), thread]));
  const next = (canRead: (thread: EnvironmentThreadShell) => boolean) =>
    ownersToRead(lookedUp(threads), byKey, ownership, OWNER_READ_BATCH, (thread) => {
      return connected.has(thread.environmentId) && canRead(thread);
    });
  const isUnanswered = (thread: EnvironmentThreadShell) => unanswered.has(sidebarThreadKey(thread));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- takes what the older launcher lookup kept, ahead of the reads below, so no lane is read twice
  useEffect(() => learnFromLaunchers(launchers), [launchers]);
  // The unanswered are asked again as they move, in turns of their own.
  useReadLaneOwners([
    ...next((thread) => !isUnanswered(thread)),
    ...(unanswered.size === 0 ? NO_THREADS : next(isUnanswered)),
  ]);
  return null;
}

/** The owners on the lane's own machine, which settling a parent takes along with it. */
const sameMachineEdges = sharedResult(
  (edges: LauncherEdges): LauncherEdges =>
    new Map(
      [...edges].filter(
        ([lane, owner]) =>
          parseScopedThreadKey(lane)?.environmentId === parseScopedThreadKey(owner)?.environmentId,
      ),
    ),
);

/** The launchers settling a parent follows down to its lanes, for code outside React. */
export const readSettleEdges = (threads: Threads): LauncherEdges =>
  readWorkstreamsMode()
    ? sameMachineEdges(readOwnerEdges(threads))
    : readForkLauncherEdges(threads);

/** The same, for the lanes that settle once they finish. */
export function useSettleEdges(): LauncherEdges {
  const workstreams = useWorkstreamsMode();
  const owned = sameMachineEdges(useOwnerEdges(useQuietThreadShells()));
  const launched = useForkLauncherEdges(!workstreams);
  return workstreams ? owned : launched;
}
