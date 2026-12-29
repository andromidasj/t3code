import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { useEffect } from "react";

import { useQuietThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";

import { lastActivityMs } from "./hybridThreads.logic";
import { sharedResult } from "./sharedResult";
import { isThreadRunning, isWaitingOnUser, sidebarThreadKey } from "./sidebarHierarchy";
import type { LauncherEdges } from "./sidebarLineage";
import {
  learnLauncherSenders,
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
import { useWorkstreamsMode } from "./workstreamsMode";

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
  const owners = useLaneOwners();
  const ownership = useThreadOwnership(threads);
  const launchers = useForkLauncherSenders();
  const byKey = new Map(threads.map((thread) => [sidebarThreadKey(thread), thread]));
  useReadLaneOwners(
    threads.length === 0
      ? NO_THREADS
      : ownersToRead(lookedUp(threads), byKey, ownership, OWNER_READ_BATCH),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands each lookup's answers to the other's store, so no lane is read twice and settling a parent still finds its own machine's lanes
  useEffect(() => {
    learnFromLaunchers(launchers);
    const senders = new Map<string, ThreadId>();
    for (const [key, owner] of owners) {
      const lane = parseScopedThreadKey(key);
      const above = owner === null ? null : parseScopedThreadKey(owner.key);
      if (lane !== null && above?.environmentId === lane.environmentId) {
        senders.set(key, above.threadId);
      }
    }
    learnLauncherSenders(senders);
  }, [launchers, owners]);
  return null;
}
