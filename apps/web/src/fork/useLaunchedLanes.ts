import { RegistryContext } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useContext, useEffect, useRef, useSyncExternalStore } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useQuietThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { environmentThreadShells } from "~/state/threads";

import { isLiveThread } from "./liveThreads.logic";
import { useForkSettings } from "./forkSettings";
import { threadRequest } from "./threadRequest.logic";
import {
  isAgentLaunched,
  isScheduleOpened,
  launcherLookupTargets,
  namesNoLauncher,
  SENT_BY_SCRIPT,
  resolveLauncherEdges,
  senderFromFirstItem,
  workLookupTargets,
  type LaneSender,
  type LaunchedLaneRef,
  type LauncherSenders,
} from "./launchedLanes";
import { createLauncherCache, type LauncherCache } from "./launcherCache";
import { readFirstTurnItem } from "./launcherLookup";
import { sharedResult } from "./sharedResult";
import { sidebarThreadKey } from "./sidebarHierarchy";
import type { LauncherEdges } from "./sidebarLineage";
import { threadsInboxSpaces } from "./threadsInboxMode";

const LOOKUP_CONCURRENCY = 2;
const RETRY_AFTER_MS = 5 * 60_000;
const NO_REFS: readonly LaunchedLaneRef[] = [];
const NO_EDGES: LauncherEdges = new Map();
const PERSISTED_SENDERS_KEY = "t3code:fork:launched-lane-senders";
const MAX_PERSISTED_SENDERS = 1_000;

function readPersistedSenders(): LauncherSenders {
  try {
    const raw = globalThis.localStorage?.getItem(PERSISTED_SENDERS_KEY);
    if (!raw) return new Map();
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return new Map();
    const senders = new Map<string, LaneSender>();
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" && value !== "") {
        senders.set(key, value === SENT_BY_SCRIPT ? value : ThreadId.make(value));
      }
    }
    return senders;
  } catch {
    return new Map();
  }
}

function persistSender(key: string, sender: LaneSender): void {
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
 * The launchers to look up: those the live threads, and any with a request Needs you lists, need
 * to reach their root. The user's sidebar placements don't matter, as a root's Space owns the
 * requests under it wherever a lane shows.
 */
function unansweredLaunchers(
  threads: readonly EnvironmentThreadShell[],
  senders: LauncherSenders,
  now: string,
): readonly LaunchedLaneRef[] {
  const waiting = threads.filter(
    (thread) => isLiveThread(thread, now) || threadRequest(thread) !== null,
  );
  return launcherLookupTargets(waiting, threads, senders);
}

const sharedUnanswered = sharedResult(unansweredLaunchers);

const sharedWorkUnanswered = sharedResult(
  (threads: readonly EnvironmentThreadShell[], senders: LauncherSenders, now: string) =>
    workLookupTargets(
      threads.filter((thread) => isLiveThread(thread, now)),
      senders,
    ),
);

/** The snoozed reports whose sender says whether the Snoozed shelf lists them (threadsReadByUser). */
const sharedSnoozedUnanswered = sharedResult(
  (threads: readonly EnvironmentThreadShell[], senders: LauncherSenders, now: string) =>
    threads
      .filter(
        (thread) =>
          thread.archivedAt === null &&
          thread.settledOverride !== "settled" &&
          thread.worktreePath === null &&
          effectiveSnoozed(thread, { now }) &&
          isAgentLaunched(thread) &&
          thread.pinnedAt == null &&
          thread.latestUserAuthoredMessageAt == null &&
          !isScheduleOpened(thread) &&
          !senders.has(sidebarThreadKey(thread)),
      )
      .map((thread): LaunchedLaneRef => ({
        environmentId: thread.environmentId,
        threadId: thread.id,
      })),
);

/** resolveLauncherEdges over the loaded threads, worked out once for everything that nests by it. */
export const sharedLauncherEdges = sharedResult(
  (threads: readonly EnvironmentThreadShell[], senders: LauncherSenders): LauncherEdges =>
    resolveLauncherEdges(threads, senders),
);

/** The same for every lane, those with a group, a pin or the user's own words too: whose work it is. */
export const sharedWorkLaunchers = sharedResult(
  (threads: readonly EnvironmentThreadShell[], senders: LauncherSenders): LauncherEdges =>
    resolveLauncherEdges(threads, senders, isAgentLaunched),
);

/**
 * The launcher edges of same-environment launched lanes. Looks up each lane's launcher
 * (unansweredLaunchers) once (a lane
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
  const now = `${nowMinute}:00.000Z`;
  const inboxTargets =
    threadsInboxSpaces(settings).length > 0
      ? [
          ...sharedWorkUnanswered(threads, senders, now),
          ...sharedSnoozedUnanswered(threads, senders, now),
        ]
      : NO_REFS;
  const targets = [...sharedUnanswered(threads, senders, now), ...inboxTargets].filter((ref) =>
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
        item === null && !namesNoLauncher(ref)
          ? undefined
          : senderFromFirstItem(ref.threadId, item),
      );
    // Quiet shells hold these through a run, so the live one says when to look again.
    const live = (ref: LaunchedLaneRef) =>
      environmentThreadShells.threadShellAtom(scopeThreadRef(ref.environmentId, ref.threadId));
    const ask = (ref: LaunchedLaneRef) => {
      const shell = registry.get(live(ref));
      const started = shell != null && shell.latestRun !== null;
      current.request([{ ...ref, state: `${shell?.itemCount ?? ""}:${started}`, started }], read);
    };
    for (const ref of targets) ask(ref);
    const stops = targets.map((ref) => registry.subscribe(live(ref), () => ask(ref)));
    return () => {
      for (const stop of stops) stop();
    };
  }, [connectedEnvironmentIds, registry, targets]);

  if (!settings.sidebarHierarchyEnabled) return NO_EDGES;
  return sharedLauncherEdges(threads, senders);
}

/** The launcher edges the session has learned so far, for code outside React. */
export function readForkLauncherEdges(threads: readonly EnvironmentThreadShell[]): LauncherEdges {
  return sharedLauncherEdges(threads, cache.snapshot());
}

/** The session's launcher answers so far, re-rendering as each arrives. */
export function useForkLauncherSenders(): LauncherSenders {
  const current = cache;
  return useSyncExternalStore(current.subscribe, current.snapshot, current.snapshot);
}

/**
 * The launched lanes whose launcher is being looked up: their root, and so the Space the requests
 * under them belong to, isn't known yet. One whose read failed or found no message, or whose machine
 * is offline, isn't here, so its requests list where it is until a later read names its launcher.
 */
export function useUnresolvedLaneKeys(
  threads: readonly EnvironmentThreadShell[],
  now: string,
): ReadonlySet<string> {
  const current = cache;
  const senders = useForkLauncherSenders();
  const unanswered = useSyncExternalStore(
    current.subscribe,
    current.unanswered,
    current.unanswered,
  );
  const connected = useConnectedEnvironmentIds();
  return new Set(
    sharedUnanswered(threads, senders, now)
      .filter((ref) => connected.includes(ref.environmentId))
      .map((ref) => sidebarThreadKey({ environmentId: ref.environmentId, id: ref.threadId }))
      .filter((key) => !unanswered.has(key)),
  );
}
