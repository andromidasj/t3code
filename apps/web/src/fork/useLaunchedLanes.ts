import { RegistryContext } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import { useContext, useEffect, useRef, useSyncExternalStore } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useQuietThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { environmentThreadShells } from "~/state/threads";

import { isLiveThread } from "./liveThreads.logic";
import { useForkSettings, type ForkSettings } from "./forkSettings";
import {
  isLaunchedLaneCandidate,
  launcherLookupTargets,
  resolveLauncherEdges,
  senderFromFirstItem,
  type LaunchedLaneRef,
  type LauncherSenders,
} from "./launchedLanes";
import { createLauncherCache, type LauncherCache } from "./launcherCache";
import { readFirstTurnItem } from "./launcherLookup";
import { sidebarThreadKey } from "./sidebarHierarchy";
import type { LauncherEdges } from "./sidebarLineage";

const LOOKUP_CONCURRENCY = 2;
const RETRY_AFTER_MS = 5 * 60_000;
const NO_EDGES: LauncherEdges = new Map();
const PERSISTED_SENDERS_KEY = "t3code:fork:launched-lane-senders";
const MAX_PERSISTED_SENDERS = 1_000;

function readPersistedSenders(): LauncherSenders {
  try {
    const raw = globalThis.localStorage?.getItem(PERSISTED_SENDERS_KEY);
    if (!raw) return new Map();
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return new Map();
    const senders = new Map<string, ThreadId>();
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" && value !== "") {
        senders.set(key, ThreadId.make(value));
      }
    }
    return senders;
  } catch {
    return new Map();
  }
}

function persistSender(key: string, sender: ThreadId | null): void {
  if (sender === null) return;
  try {
    const storage = globalThis.localStorage;
    if (!storage) return;
    const entries = [...readPersistedSenders().entries()].filter(([existing]) => existing !== key);
    entries.push([key, sender]);
    const trimmed =
      entries.length > MAX_PERSISTED_SENDERS
        ? entries.slice(entries.length - MAX_PERSISTED_SENDERS)
        : entries;
    storage.setItem(PERSISTED_SENDERS_KEY, JSON.stringify(Object.fromEntries(trimmed)));
  } catch {
    // Storage quota or unavailable localStorage falls back to in-memory caching.
  }
}

const makeCache = () =>
  createLauncherCache({
    concurrency: LOOKUP_CONCURRENCY,
    retryAfterMs: RETRY_AFTER_MS,
    initialSenders: readPersistedSenders(),
    onAnswer: persistSender,
  });

/** Kept for the app session, outside React, so a remounted sidebar reads no lane twice. */
let cache: LauncherCache = makeCache();

/** Test seam: forgets every answer, persisted ones included. */
export function resetLauncherCache(): void {
  try {
    globalThis.localStorage?.removeItem(PERSISTED_SENDERS_KEY);
  } catch {
    // Ignore when localStorage is unavailable.
  }
  cache = makeCache();
}

/** Test seam: rebuilds the in-memory cache from persisted storage, simulating a reload. */
export function reloadLauncherCache(): void {
  cache = makeCache();
}

/**
 * The launched lanes looked up: the ones the sidebar would list as ownerless bot lanes. Their
 * launchers decide the Space their requests belong to, so they're looked up whether or not the
 * hierarchy nests them.
 */
function launchedLaneCandidates(
  threads: readonly EnvironmentThreadShell[],
  settings: Pick<ForkSettings, "threadPlacementOverrides">,
  now: string,
): EnvironmentThreadShell[] {
  return threads.filter((thread) =>
    isLaunchedLaneCandidate(
      thread,
      (live) => isLiveThread(live, now),
      settings.threadPlacementOverrides,
    ),
  );
}

/**
 * The launcher edges of same-environment launched lanes. Looks up the lanes the sidebar would
 * list as ownerless bot lanes, and the launched lanes up their launcher chains, once each (a lane
 * whose first message isn't there yet again as its thread moves). The edges are none while the
 * hierarchy is off. Until a lane's answer arrives it keeps no edge, so it stays where it lands.
 */
export function useForkLauncherEdges(): LauncherEdges {
  const threads: readonly EnvironmentThreadShell[] = useQuietThreadShells();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const settings = useForkSettings();
  const registry = useContext(RegistryContext);
  const nowMinute = useNowMinute();
  const current = cache;
  const senders = useForkLauncherSenders();
  const previousConnectedRef = useRef<ReadonlySet<EnvironmentId>>(new Set());
  const connectedSet = new Set(connectedEnvironmentIds);
  const candidates = launchedLaneCandidates(threads, settings, `${nowMinute}:00.000Z`);
  const targets = launcherLookupTargets(candidates, threads, senders).filter((ref) =>
    connectedSet.has(ref.environmentId),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- queues connected environments' unanswered lanes in the session's launcher cache, again as a lane's live shell moves (its first message may land late), and clears failure cooldowns when an environment reconnects
  useEffect(() => {
    const previous = previousConnectedRef.current;
    for (const environmentId of connectedEnvironmentIds) {
      if (!previous.has(environmentId)) current.clearFailuresForEnvironment(environmentId);
    }
    previousConnectedRef.current = new Set(connectedEnvironmentIds);
    if (targets.length === 0) return;
    const read = (ref: LaunchedLaneRef) =>
      readFirstTurnItem(registry, ref).then((item) =>
        item === null ? undefined : senderFromFirstItem(ref.threadId, item),
      );
    // Quiet shells hold the item count through a run, so the live one says when to look again.
    const live = (ref: LaunchedLaneRef) =>
      environmentThreadShells.threadShellAtom(scopeThreadRef(ref.environmentId, ref.threadId));
    const ask = (ref: LaunchedLaneRef) =>
      current.request([{ ...ref, state: String(registry.get(live(ref))?.itemCount ?? "") }], read);
    for (const ref of targets) ask(ref);
    const stops = targets.map((ref) => registry.subscribe(live(ref), () => ask(ref)));
    return () => {
      for (const stop of stops) stop();
    };
  }, [connectedEnvironmentIds, registry, targets]);

  if (!settings.sidebarHierarchyEnabled) return NO_EDGES;
  return resolveLauncherEdges(threads, senders);
}

/** The launcher edges the session has learned so far, for code outside React. */
export function readForkLauncherEdges(threads: readonly EnvironmentThreadShell[]): LauncherEdges {
  return resolveLauncherEdges(threads, cache.snapshot());
}

/** The session's launcher answers so far, re-rendering as each arrives. */
export function useForkLauncherSenders(): LauncherSenders {
  const current = cache;
  return useSyncExternalStore(current.subscribe, current.snapshot, current.snapshot);
}

/**
 * The launched lanes looked up whose launcher hasn't answered yet: their root, and so the Space
 * their requests belong to, isn't known.
 */
export function unresolvedLaneKeys(
  threads: readonly EnvironmentThreadShell[],
  senders: LauncherSenders,
  settings: Pick<ForkSettings, "threadPlacementOverrides">,
  now: string,
): ReadonlySet<string> {
  return new Set(
    launchedLaneCandidates(threads, settings, now)
      .map(sidebarThreadKey)
      .filter((key) => !senders.has(key)),
  );
}
