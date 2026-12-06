import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useContext, useEffect, useSyncExternalStore } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useQuietThreadShells } from "~/state/entities";

import { isLiveThread } from "./liveThreads.logic";
import { useForkSettings } from "./forkSettings";
import {
  isLaunchedLaneCandidate,
  launcherLookupTargets,
  resolveLauncherEdges,
  senderFromFirstItem,
} from "./launchedLanes";
import { createLauncherCache, type LauncherCache } from "./launcherCache";
import { readFirstTurnItem } from "./launcherLookup";
import type { LauncherEdges } from "./sidebarLineage";

const LOOKUP_CONCURRENCY = 2;
const RETRY_AFTER_MS = 5 * 60_000;
const NO_EDGES: LauncherEdges = new Map();

const makeCache = () =>
  createLauncherCache({ concurrency: LOOKUP_CONCURRENCY, retryAfterMs: RETRY_AFTER_MS });

/** Kept for the app session, outside React, so a remounted sidebar reads no lane twice. */
let cache: LauncherCache = makeCache();

/** Test seam: forgets every answer. */
export function resetLauncherCache(): void {
  cache = makeCache();
}

/**
 * The launcher edges of same-environment launched lanes. Looks up the lanes the sidebar would
 * list as ownerless bot lanes, and the launched lanes up their launcher chains, once each; none
 * while the hierarchy is off. Until a lane's answer arrives it keeps no edge, so it stays where
 * it lands without one.
 */
export function useForkLauncherEdges(): LauncherEdges {
  const threads: readonly EnvironmentThreadShell[] = useQuietThreadShells();
  const { sidebarHierarchyEnabled, threadPlacementOverrides } = useForkSettings();
  const registry = useContext(RegistryContext);
  const nowMinute = useNowMinute();
  const current = cache;
  const senders = useSyncExternalStore(current.subscribe, current.snapshot, current.snapshot);
  const now = `${nowMinute}:00.000Z`;
  const candidates = sidebarHierarchyEnabled
    ? threads.filter((thread) =>
        isLaunchedLaneCandidate(
          thread,
          (live) => isLiveThread(live, now),
          threadPlacementOverrides,
        ),
      )
    : [];
  const targets = launcherLookupTargets(candidates, threads, senders);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- queues the sidebar's unanswered lanes in the session's launcher cache, which reads each once outside React with bounded concurrency; a rerun for lanes already answered or in flight reads nothing
  useEffect(() => {
    if (targets.length === 0) return;
    current.request(targets, (ref) =>
      readFirstTurnItem(registry, ref).then((item) => senderFromFirstItem(ref.threadId, item)),
    );
  }, [registry, targets]);

  if (!sidebarHierarchyEnabled) return NO_EDGES;
  return resolveLauncherEdges(threads, senders);
}

/** The launcher edges the session has learned so far, for code outside React. */
export function readForkLauncherEdges(threads: readonly EnvironmentThreadShell[]): LauncherEdges {
  return resolveLauncherEdges(threads, cache.snapshot());
}
