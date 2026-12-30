import { RegistryContext } from "@effect/atom-react";
import { parseScopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useContext, useEffect, useRef, useSyncExternalStore } from "react";
import { create } from "zustand";

import { useConnectedEnvironmentIds } from "~/state/environments";
import { environmentThreadShells } from "~/state/threads";

import { onEnvironmentRemoved } from "./environmentRemoved";
import { readForkSettings } from "./forkSettings";
import { sharedResult } from "./sharedResult";
import { sidebarThreadKey } from "./sidebarHierarchy";
import {
  createThreadAskCache,
  threadState,
  type AskLogStorage,
  type AskReadRequest,
  type AskThreadRef,
  type OpenAsksByThread,
  type SavedAskLog,
  type ThreadReads,
} from "./threadAskCache";
import { readThreadAskLog } from "./threadAskReads";
import {
  askOutcomes,
  askVersion,
  openAsks,
  type AskOutcome,
  type ThreadAsk,
} from "./threadAsks.logic";
import { threadsInboxSpaces } from "./threadsInboxMode";

const READ_CONCURRENCY = 2;
const RETRY_AFTER_MS = 5 * 60_000;
const OPEN_THREAD_EVERY_MS = 3_000;
const OTHER_THREADS_EVERY_MS = 60_000;

// The version drops logs an older build parsed by other rules.
const SAVED_PREFIX = "t3code:fork:asks:2:";
const MAX_SAVED = 500;

const isSavedLog = (value: unknown): value is SavedAskLog => {
  if (typeof value !== "object" || value === null) return false;
  const { log, state, progress } = value as Partial<Record<keyof SavedAskLog, unknown>>;
  return Array.isArray(log) && typeof state === "string" && typeof progress === "number";
};

const readSaved = (storage: Storage, key: string): SavedAskLog | null => {
  try {
    const value: unknown = JSON.parse(storage.getItem(key) ?? "null");
    return isSavedLog(value) ? value : null;
  } catch {
    return null;
  }
};

const savedKeys = (storage: Storage) =>
  Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(
    (key): key is string => key?.startsWith(SAVED_PREFIX) === true,
  );

/** Drops what is saved past `max`: logs with no open ask first, the oldest of them first. */
export function trimSavedAskLogs(storage: Storage, max: number): void {
  const extra = savedKeys(storage).map((key) => {
    const saved = readSaved(storage, key);
    return {
      key,
      open: saved !== null && openAsks(saved.log).length > 0,
      at: saved?.log.at(-1)?.at ?? 0,
    };
  });
  extra.sort((a, b) => Number(a.open) - Number(b.open) || a.at - b.at);
  for (const { key } of extra.slice(0, Math.max(0, extra.length - max))) storage.removeItem(key);
}

/** What the last reads found, so a reload knows the open asks before it reads anything again. */
const localLogs: AskLogStorage = {
  load: () => {
    const logs = new Map<string, SavedAskLog>();
    try {
      trimSavedAskLogs(localStorage, MAX_SAVED);
      for (const key of savedKeys(localStorage)) {
        const saved = readSaved(localStorage, key);
        if (saved !== null) logs.set(key.slice(SAVED_PREFIX.length), saved);
      }
    } catch {
      // Unreadable storage costs one read per thread.
    }
    return logs;
  },
  save: (key, saved) => {
    try {
      const value = JSON.stringify(saved);
      try {
        localStorage.setItem(SAVED_PREFIX + key, value);
      } catch {
        trimSavedAskLogs(localStorage, Math.floor(savedKeys(localStorage).length / 2));
        localStorage.setItem(SAVED_PREFIX + key, value);
      }
    } catch {
      // Blocked storage: the next load reads the thread again.
    }
  },
  removeEnvironment: (environmentId) => {
    try {
      for (const key of savedKeys(localStorage)) {
        if (key.startsWith(`${SAVED_PREFIX}${environmentId}:`)) localStorage.removeItem(key);
      }
    } catch {
      // Blocked storage saved nothing.
    }
  },
};

/** Kept for the app session, outside React, so a remounted view reads no thread twice. */
export const threadAskCache = createThreadAskCache({
  read: readThreadAskLog,
  concurrency: READ_CONCURRENCY,
  retryAfterMs: RETRY_AFTER_MS,
  storage: localLogs,
});
onEnvironmentRemoved(threadAskCache.clearEnvironment);

/** The asks with an answer on its way out, by thread, each open until its conversation says not. */
export const useSendingAsksStore = create<Readonly<Record<string, ReadonlySet<string>>>>(
  () => ({}),
);

/** Every thread's open asks as last read, by sidebar key. */
export const useOpenAsks = (): OpenAsksByThread =>
  useSyncExternalStore(threadAskCache.subscribe, threadAskCache.snapshot, threadAskCache.snapshot);
/** What each thread's last read found beside its asks, by sidebar key. */
export const useThreadReads = (): ThreadReads =>
  useSyncExternalStore(threadAskCache.subscribe, threadAskCache.found, threadAskCache.found);
/**
 * What in its messages keeps a thread from being settled along with its parent, read now unless
 * that was done since its last run: an open ask, or "unknown" when the read fails. Always null
 * while no Space's threads are its inbox.
 */
export async function readAskHold(
  thread: EnvironmentThreadShell,
): Promise<"asks" | "unknown" | null> {
  if (threadsInboxSpaces(readForkSettings()).length === 0) return null;
  const key = sidebarThreadKey(thread);
  const fresh = threadAskCache.found().get(key)?.state === threadState(thread);
  try {
    const asks = fresh
      ? openAsks(threadAskCache.log(key) ?? [])
      : await threadAskCache.readNow(scopeThreadRef(thread.environmentId, thread.id));
    return asks.length > 0 ? "asks" : null;
  } catch {
    return "unknown";
  }
}

/** Whether the thread's last read left an ask open, listed or not. */
export const hasOpenAsks = (key: string): boolean =>
  openAsks(threadAskCache.log(key) ?? []).length > 0;

/** Whether useOpenAsks tells the thread's asks yet; after a load it doesn't at first. */
export function useAsksKnown(key: string | null): boolean {
  const known = () => key !== null && threadAskCache.knows(key);
  return useSyncExternalStore(threadAskCache.subscribe, known, known);
}
export const readOpenAsks = (): OpenAsksByThread => threadAskCache.snapshot();

/** The thread's open asks that have no answer on its way. */
export function readAsksToAnswer(key: string): readonly ThreadAsk[] {
  const sending = useSendingAsksStore.getState()[key];
  return (readOpenAsks().get(key) ?? []).filter((ask) => sending?.has(askVersion(ask)) !== true);
}

/** The same, also of a thread no list reads now, such as a snoozed one, as last read. */
export function readHeldAsks(key: string): readonly ThreadAsk[] {
  const sending = useSendingAsksStore.getState()[key];
  return openAsks(threadAskCache.log(key) ?? []).filter(
    (ask) => sending?.has(askVersion(ask)) !== true,
  );
}

const NO_OUTCOMES: ReadonlyMap<string, AskOutcome> = new Map();
const outcomesOf = sharedResult(askOutcomes);

/** What became of each ask the thread's conversation holds, by askVersion, as last read. */
export function useAskOutcomes(ref: ScopedThreadRef | null): ReadonlyMap<string, AskOutcome> {
  const key =
    ref === null ? null : sidebarThreadKey({ environmentId: ref.environmentId, id: ref.threadId });
  const read = () => (key === null ? null : threadAskCache.log(key));
  const log = useSyncExternalStore(threadAskCache.subscribe, read, read);
  return log === null ? NO_OUTCOMES : outcomesOf(log);
}

/** Keeps the asks of `threadKeys` (one a line) read while mounted, the open one's within seconds. */
export function useReadThreadAsks(threadKeys: string, openThreadKey: string | null): void {
  const registry = useContext(RegistryContext);
  const connected = useConnectedEnvironmentIds();
  const previousConnectedRef = useRef<ReadonlySet<EnvironmentId>>(new Set());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the threads' live shells, whose changes say which conversations to read again
  useEffect(() => {
    for (const environmentId of connected) {
      if (!previousConnectedRef.current.has(environmentId)) {
        threadAskCache.retryEnvironment(environmentId);
      }
    }
    previousConnectedRef.current = new Set(connected);
    const listed = new Set(threadKeys === "" ? [] : threadKeys.split("\n"));
    const requests = new Map<string, AskReadRequest>();
    // Quiet shells hold still through a run, so the live one says when it moved.
    const live = (ref: AskThreadRef) =>
      environmentThreadShells.threadShellAtom(scopeThreadRef(ref.environmentId, ref.threadId));
    const keyOf = (ref: AskThreadRef) =>
      sidebarThreadKey({ environmentId: ref.environmentId, id: ref.threadId });
    const note = (ref: AskThreadRef) => {
      const key = keyOf(ref);
      const shell = registry.get(live(ref));
      if (shell == null) requests.delete(key);
      else {
        requests.set(key, {
          environmentId: ref.environmentId,
          threadId: ref.threadId,
          state: threadState(shell),
          progress: shell.itemCount,
          progressEveryMs: key === openThreadKey ? OPEN_THREAD_EVERY_MS : OTHER_THREADS_EVERY_MS,
        });
      }
    };
    const readable = [...listed]
      .flatMap((key) => parseScopedThreadKey(key) ?? [])
      .filter((ref) => connected.includes(ref.environmentId))
      // The open thread's asks are the ones being looked at.
      .toSorted((a, b) => Number(keyOf(b) === openThreadKey) - Number(keyOf(a) === openThreadKey));
    for (const ref of readable) note(ref);
    threadAskCache.request([...requests.values()], listed);
    const stops = readable.map((ref) =>
      registry.subscribe(live(ref), () => {
        note(ref);
        threadAskCache.request([...requests.values()], listed);
      }),
    );
    return () => {
      for (const stop of stops) stop();
    };
  }, [connected, openThreadKey, registry, threadKeys]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops the reads and hides every ask once no Space's threads are its inbox
  useEffect(() => () => threadAskCache.request([], new Set()), []);
}
