import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import type { LaunchedLaneRef } from "./launchedLanes";
import { sidebarThreadKey } from "./sidebarHierarchy";

/**
 * Reads a lane's launcher: the thread id, null when its first message names none, or undefined
 * when that message isn't there yet.
 */
export type LauncherReader<Answer = ThreadId> = (
  ref: LaunchedLaneRef,
) => Promise<Answer | null | undefined>;

export interface LauncherCache<Answer = ThreadId> {
  /** Every answer so far, by lane key. A new map only when an answer arrives. */
  readonly snapshot: () => ReadonlyMap<string, Answer | null>;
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
  readonly request: (refs: readonly LaunchedLaneRef[], read: LauncherReader<Answer>) => void;
  /** Takes answers read elsewhere, all at once, so their lanes are never read here. */
  readonly learn: (answers: ReadonlyMap<string, Answer | null>) => void;
  /** Drops failure cooldowns and missing marks for `environmentId` so a reconnect retries right away. */
  readonly clearFailuresForEnvironment: (environmentId: EnvironmentId) => void;
}

/**
 * A lane's launcher never changes, so each answer, a miss included, is kept for the app session
 * and the lane is never read again. A first message not there yet is no answer.
 */
export function createLauncherCache<Answer = ThreadId>(options: {
  readonly concurrency: number;
  readonly retryAfterMs: number;
  readonly now?: () => number;
  readonly initialSenders?: ReadonlyMap<string, Answer | null>;
  readonly onAnswer?: (key: string, sender: Answer | null) => void;
  readonly onLearned?: (answers: ReadonlyMap<string, Answer | null>) => void;
}): LauncherCache<Answer> {
  const now = options.now ?? Date.now;
  let senders: ReadonlyMap<string, Answer | null> = new Map(options.initialSenders);
  let unanswered: ReadonlySet<string> = new Set();
  const queued: Array<{ key: string; ref: LaunchedLaneRef; read: LauncherReader<Answer> }> = [];
  const pending = new Set<string>();
  const failedAt = new Map<string, number>();
  const missingAt = new Map<string, string>();
  const listeners = new Set<() => void>();
  let inFlight = 0;

  const notify = () => {
    for (const listener of listeners) listener();
  };
  const settle = (key: string, sender: Answer | null) => {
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
    learn: (answers) => {
      const news = new Map([...answers].filter(([key]) => !senders.has(key)));
      if (news.size === 0) return;
      senders = new Map([...senders, ...news]);
      unanswered = new Set([...unanswered].filter((lane) => !news.has(lane)));
      options.onLearned?.(news);
      notify();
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
