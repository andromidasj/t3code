import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import type { LaunchedLaneRef, LauncherSenders } from "./launchedLanes";
import { sidebarThreadKey } from "./sidebarHierarchy";

/**
 * Reads a lane's launcher: the thread id, null when its first message names none, or undefined
 * when that message isn't there yet.
 */
export type LauncherReader = (ref: LaunchedLaneRef) => Promise<ThreadId | null | undefined>;

export interface LauncherCache {
  /** Every answer so far, by lane key. A new map only when an answer arrives. */
  readonly snapshot: () => LauncherSenders;
  /**
   * The lanes whose last finished read gave no answer: it failed, or their first message wasn't
   * there yet. A new set only when it changes; reading one of them again leaves it here.
   */
  readonly unanswered: () => ReadonlySet<string>;
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * Queues the lanes not answered, queued or in flight yet, at most `concurrency` reads at a
   * time. A lane whose read failed waits `retryAfterMs` before another try; one whose first
   * message wasn't there yet waits for its `state` to move.
   */
  readonly request: (refs: readonly LaunchedLaneRef[], read: LauncherReader) => void;
  /** Drops failure cooldowns and missing marks for `environmentId` so a reconnect retries right away. */
  readonly clearFailuresForEnvironment: (environmentId: EnvironmentId) => void;
}

/**
 * A lane's launcher never changes, so each answer, a miss included, is kept for the app session
 * and the lane is never read again. A first message not there yet is no answer.
 */
export function createLauncherCache(options: {
  readonly concurrency: number;
  readonly retryAfterMs: number;
  readonly now?: () => number;
  readonly initialSenders?: LauncherSenders;
  readonly onAnswer?: (key: string, sender: ThreadId | null) => void;
}): LauncherCache {
  const now = options.now ?? Date.now;
  let senders: ReadonlyMap<string, ThreadId | null> = new Map(options.initialSenders);
  let unanswered: ReadonlySet<string> = new Set();
  const queued: Array<{ key: string; ref: LaunchedLaneRef; read: LauncherReader }> = [];
  const pending = new Set<string>();
  const failedAt = new Map<string, number>();
  const missingAt = new Map<string, string>();
  const listeners = new Set<() => void>();
  let inFlight = 0;

  const notify = () => {
    for (const listener of listeners) listener();
  };
  const settle = (key: string, sender: ThreadId | null) => {
    senders = new Map(senders).set(key, sender);
    if (unanswered.has(key)) unanswered = new Set([...unanswered].filter((lane) => lane !== key));
    options.onAnswer?.(key, sender);
    notify();
  };
  const settleUnanswered = (key: string) => {
    if (unanswered.has(key)) return;
    unanswered = new Set(unanswered).add(key);
    notify();
  };
  const pump = () => {
    while (inFlight < options.concurrency && queued.length > 0) {
      const { key, ref, read } = queued.shift()!;
      inFlight += 1;
      void read(ref).then(
        (sender) => {
          inFlight -= 1;
          pending.delete(key);
          failedAt.delete(key);
          if (sender === undefined) {
            missingAt.set(key, ref.state ?? "");
            settleUnanswered(key);
          } else settle(key, sender);
          pump();
        },
        () => {
          inFlight -= 1;
          pending.delete(key);
          failedAt.set(key, now());
          settleUnanswered(key);
          pump();
        },
      );
    }
  };

  return {
    snapshot: () => senders,
    unanswered: () => unanswered,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    request: (refs, read) => {
      for (const ref of refs) {
        const key = sidebarThreadKey({ environmentId: ref.environmentId, id: ref.threadId });
        if (senders.has(key) || pending.has(key)) continue;
        if (missingAt.get(key) === (ref.state ?? "")) continue;
        missingAt.delete(key);
        const failed = failedAt.get(key);
        if (failed !== undefined && now() - failed < options.retryAfterMs) continue;
        pending.add(key);
        queued.push({ key, ref, read });
      }
      pump();
    },
    clearFailuresForEnvironment: (environmentId) => {
      const prefix = `${environmentId}:`;
      for (const key of failedAt.keys()) {
        if (key.startsWith(prefix)) failedAt.delete(key);
      }
      for (const key of missingAt.keys()) {
        if (key.startsWith(prefix)) missingAt.delete(key);
      }
    },
  };
}
