import { RegistryContext } from "@effect/atom-react";
import { parseScopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import { useContext, useEffect, useRef, useSyncExternalStore } from "react";

import { connectionAtomRuntime } from "~/connection/runtime";
import { readLocalStorageValue, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { environmentThreadShells } from "~/state/threads";

import type { LaunchedLaneRef, LauncherSenders } from "./launchedLanes";
import { createLauncherCache, type LauncherCache } from "./launcherCache";
import { readFirstTurnItem } from "./launcherLookup";
import { sidebarThreadKey } from "./sidebarHierarchy";
import {
  ownerFromFirstItem,
  ownerFromLaunch,
  type LaneOwner,
  type LaneOwners,
} from "./workstreamOwners.logic";

const READS_AT_ONCE = 3;
const RETRY_AFTER_MS = 5 * 60_000;
/** Lanes asked for at a time, most pressing first; the next ones follow as these answer. */
export const OWNER_READ_BATCH = 24;

const OWNERS_KEY = "t3code:fork:r2:owners";
const MAX_SAVED_OWNERS = 2_000;
/** By lane key: the owner's key and its title then, or null for a lane nothing names one for. */
const OwnersSchema = Schema.Record(
  Schema.String,
  Schema.NullOr(Schema.Tuple([Schema.String, Schema.NullOr(Schema.String)])),
);
const NO_OWNERS: typeof OwnersSchema.Type = {};

const readSavedOwners = (): LaneOwners =>
  new Map(
    Object.entries(readLocalStorageValue(OWNERS_KEY, NO_OWNERS, OwnersSchema)).map(
      ([key, saved]) => [key, saved === null ? null : { key: saved[0], title: saved[1] }],
    ),
  );

function saveOwner(key: string, owner: LaneOwner | null): void {
  writeLocalStorageValue(
    OWNERS_KEY,
    (saved) => {
      const { [key]: _old, ...rest } = saved;
      const entries = Object.entries(rest).slice(1 - MAX_SAVED_OWNERS);
      return Object.fromEntries([
        ...entries,
        [key, owner === null ? null : ([owner.key, owner.title] as const)],
      ]);
    },
    NO_OWNERS,
    OwnersSchema,
  );
}

const makeCache = () =>
  createLauncherCache<LaneOwner>({
    concurrency: READS_AT_ONCE,
    retryAfterMs: RETRY_AFTER_MS,
    initialSenders: readSavedOwners(),
    onAnswer: saveOwner,
  });

// Read on first use, so a test's storage reset comes before it.
let cache: LauncherCache<LaneOwner> | null = null;
const owners = () => (cache ??= makeCache());

/** Test seam: forgets the session's answers, and reads the saved ones again on the next use. */
export function resetLaneOwners(): void {
  cache = null;
}

const launchedFromRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "fork:workstreams:launched-from",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
});

/**
 * Who launched a lane: its first message, one small read, else the lane's own record, which a
 * lane launched without a message still has. Undefined while neither can say yet.
 */
async function readOwner(
  registry: AtomRegistry.AtomRegistry,
  ref: LaunchedLaneRef,
): Promise<LaneOwner | null | undefined> {
  const item = await readFirstTurnItem(registry, ref);
  const sender = ownerFromFirstItem(ref, item);
  if (sender !== null) return sender;
  const record = await runAtomCommand(
    registry,
    launchedFromRead,
    { environmentId: ref.environmentId, input: { threadId: ref.threadId, fields: [] } },
    { reportFailure: false, reportDefect: false },
  );
  if (record._tag !== "Success") throw new Error("The lane's record did not load.");
  const launcher = ownerFromLaunch(ref, record.value.thread.launchedFrom);
  if (launcher !== null) return launcher;
  // Before its first run the launch message may still land; after it, it never will.
  return item === null && ref.started !== true ? undefined : null;
}

/** A read nothing answers counts as failed, so its lane lists without an owner instead of waiting. */
const READ_TIMEOUT_MS = 10_000;
function answeredInTime<T>(read: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("The lane's record took too long.")),
      READ_TIMEOUT_MS,
    );
  });
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

/** The owners read so far, re-rendering as each arrives. */
export function useLaneOwners(): LaneOwners {
  const current = owners();
  return useSyncExternalStore(current.subscribe, current.snapshot, current.snapshot);
}

/** Lanes whose last read said nothing (their machine failed, or no message yet). */
export function useUnansweredLanes(): ReadonlySet<string> {
  const current = owners();
  return useSyncExternalStore(current.subscribe, current.unanswered, current.unanswered);
}

/** The owners read so far, for code outside React. */
export const readLaneOwners = (): LaneOwners => owners().snapshot();

/** Takes what the older launcher lookup kept on this device, so those lanes aren't read again. */
export function learnFromLaunchers(senders: LauncherSenders): void {
  for (const [key, sender] of senders) {
    const lane = parseScopedThreadKey(key);
    if (sender === null || lane === null) continue;
    owners().learn(key, {
      key: sidebarThreadKey({ environmentId: lane.environmentId, id: sender }),
      title: null,
    });
  }
}

/**
 * Reads the owners of `lanes` (ownersToRead's), once each and a few at a time: again as a lane
 * moves while it has no launch message yet, and at once when its machine reconnects.
 */
export function useReadLaneOwners(lanes: ReadonlyArray<EnvironmentThreadShell>): void {
  const registry = useContext(RegistryContext);
  const connected = useConnectedEnvironmentIds();
  const current = owners();
  const previous = useRef<ReadonlySet<EnvironmentId>>(new Set());
  const wanted = lanes.filter((lane) => connected.includes(lane.environmentId));
  const wantedKeys = wanted.map(sidebarThreadKey).join("\n");
  const readWanted = useStableCallback(() => wanted);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- queues reads of lanes' launch records on their environments, again as a lane's live shell moves or its environment reconnects
  useEffect(() => {
    for (const id of connected) {
      if (!previous.current.has(id)) current.clearFailuresForEnvironment(id);
    }
    previous.current = new Set(connected);
    if (wantedKeys === "") return;
    const live = (lane: EnvironmentThreadShell) =>
      environmentThreadShells.threadShellAtom(scopeThreadRef(lane.environmentId, lane.id));
    const ask = (lane: EnvironmentThreadShell) => {
      const shell = registry.get(live(lane)) ?? lane;
      const started = shell.latestRun !== null;
      current.request(
        [
          {
            environmentId: lane.environmentId,
            threadId: lane.id,
            state: `${shell.itemCount}:${started}`,
            started,
          },
        ],
        (ref) => answeredInTime(readOwner(registry, ref)),
      );
    };
    const asked = readWanted();
    for (const lane of asked) ask(lane);
    const stops = asked.map((lane) => registry.subscribe(live(lane), () => ask(lane)));
    return () => {
      for (const stop of stops) stop();
    };
  }, [connected, current, readWanted, registry, wantedKeys]);
}
