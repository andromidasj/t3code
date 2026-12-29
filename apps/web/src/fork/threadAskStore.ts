import { RegistryContext } from "@effect/atom-react";
import { parseScopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useContext, useEffect, useRef, useSyncExternalStore } from "react";
import { create } from "zustand";

import { useConnectedEnvironmentIds } from "~/state/environments";
import { environmentThreadShells } from "~/state/threads";

import { onEnvironmentRemoved } from "./environmentRemoved";
import { sharedResult } from "./sharedResult";
import { sidebarThreadKey } from "./sidebarHierarchy";
import {
  createThreadAskCache,
  type AskLogStorage,
  type AskReadRequest,
  type AskThreadRef,
  type OpenAsksByThread,
  type SavedAskLog,
} from "./threadAskCache";
import { readThreadAskLog } from "./threadAskReads";
import { askVersion } from "./threadAsks.logic";

const READ_CONCURRENCY = 2;
const RETRY_AFTER_MS = 5 * 60_000;
const OPEN_THREAD_EVERY_MS = 3_000;
const OTHER_THREADS_EVERY_MS = 60_000;

// The version drops logs an older build parsed by other rules.
const SAVED_PREFIX = "t3code:fork:asks:1:";
const MAX_SAVED = 500;

const isSavedLog = (value: unknown): value is SavedAskLog => {
  if (typeof value !== "object" || value === null) return false;
  const { log, state, progress } = value as Partial<Record<keyof SavedAskLog, unknown>>;
  return Array.isArray(log) && typeof state === "string" && typeof progress === "number";
};

const savedKeys = (storage: Storage) =>
  Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(
    (key): key is string => key?.startsWith(SAVED_PREFIX) === true,
  );

const forgetSaved = (storage: Storage, prefix = SAVED_PREFIX) => {
  for (const key of savedKeys(storage)) {
    if (key.startsWith(prefix)) storage.removeItem(key);
  }
};

/** What the last reads found, so a reload knows the open asks before it reads anything again. */
const localLogs: AskLogStorage = {
  load: () => {
    const logs = new Map<string, SavedAskLog>();
    try {
      const keys = savedKeys(localStorage);
      if (keys.length > MAX_SAVED) {
        forgetSaved(localStorage);
        return logs;
      }
      for (const key of keys) {
        const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
        if (isSavedLog(value)) logs.set(key.slice(SAVED_PREFIX.length), value);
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
        forgetSaved(localStorage);
        localStorage.setItem(SAVED_PREFIX + key, value);
      }
    } catch {
      // Blocked storage: the next load reads the thread again.
    }
  },
  removeEnvironment: (environmentId) => {
    try {
      forgetSaved(localStorage, `${SAVED_PREFIX}${environmentId}:`);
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

/**
 * Answers on their way out, by thread: their asks step aside until the conversation shows the
 * message, and come back if it never does.
 */
export const useSendingAsksStore = create<Readonly<Record<string, ReadonlySet<string>>>>(
  () => ({}),
);

const withoutSending = sharedResult(
  (
    open: OpenAsksByThread,
    sending: Readonly<Record<string, ReadonlySet<string>>>,
  ): OpenAsksByThread => {
    if (Object.keys(sending).length === 0) return open;
    return new Map(
      [...open].flatMap(([key, asks]) => {
        const left = asks.filter((ask) => sending[key]?.has(askVersion(ask)) !== true);
        return left.length === 0 ? [] : [[key, left] as const];
      }),
    );
  },
);

/** Every thread's asks still to answer, as last read, by sidebar key. */
export function useOpenAsks(): OpenAsksByThread {
  const open = useSyncExternalStore(
    threadAskCache.subscribe,
    threadAskCache.snapshot,
    threadAskCache.snapshot,
  );
  return withoutSending(open, useSendingAsksStore());
}

export const readOpenAsks = (): OpenAsksByThread =>
  withoutSending(threadAskCache.snapshot(), useSendingAsksStore.getState());

const threadState = (shell: EnvironmentThreadShell) =>
  JSON.stringify([
    shell.latestRun?.runId ?? null,
    shell.latestRun?.status ?? null,
    shell.latestRun?.completedAt ?? null,
    shell.latestUserMessageAt,
  ]);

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
}
