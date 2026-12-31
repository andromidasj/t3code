import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import { sidebarThreadKey } from "./sidebarHierarchy";
import {
  compactAskLog,
  openAsks,
  openWaits,
  worksFor,
  type AskLogEntry,
  type OpenWait,
  type ThreadAsk,
} from "./threadAsks.logic";

export interface AskThreadRef {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

export interface AskReadRequest extends AskThreadRef {
  /** Moves when a message lands for good: a run started or ended, or the user wrote. */
  readonly state: string;
  /** Moves with everything a run adds, a message in the middle of it included. */
  readonly progress: number;
  /** How long a read may trail `progress`. */
  readonly progressEveryMs: number;
}

/** What an AskReadRequest and a ThreadRead have as the thread's `state`. */
export const threadState = (
  shell: Pick<EnvironmentThreadShell, "latestRun" | "latestUserMessageAt">,
) =>
  JSON.stringify([
    shell.latestRun?.runId ?? null,
    shell.latestRun?.status ?? null,
    shell.latestRun?.completedAt ?? null,
    shell.latestUserMessageAt,
  ]);

/** Reads the thread's messages into a log, joining `known` where it can. */
export type AskLogReader = (
  ref: AskThreadRef,
  known: readonly AskLogEntry[] | null,
) => Promise<readonly AskLogEntry[]>;

/** A thread's log as kept between app loads, with the thread state it was read at. */
export interface SavedAskLog {
  readonly log: readonly AskLogEntry[];
  readonly state: string;
  readonly progress: number;
}

export interface AskLogStorage {
  readonly load: () => ReadonlyMap<string, SavedAskLog>;
  readonly save: (key: string, saved: SavedAskLog) => void;
  readonly removeEnvironment: (environmentId: EnvironmentId) => void;
}

/** What the last read of a thread that didn't fail found, beside its asks. */
export interface ThreadRead {
  /** The request's `state` it was read at. */
  readonly state: string;
  readonly worksFor: string | null;
  readonly waits: readonly OpenWait[];
}

const readOf = (state: string, log: readonly AskLogEntry[]): ThreadRead => ({
  state,
  worksFor: worksFor(log),
  waits: openWaits(log),
});

export type ThreadReads = ReadonlyMap<string, ThreadRead>;

export type OpenAsksByThread = ReadonlyMap<string, readonly ThreadAsk[]>;

export interface ThreadAskCache {
  /** Listed threads with an open ask, by sidebar key; a new map only when one changes. */
  readonly snapshot: () => OpenAsksByThread;
  /** Every thread read, listed or not; a new map only when one changes. */
  readonly found: () => ThreadReads;
  /**
   * Whether the snapshot has told a listed thread's asks since this load: they were read, or were
   * saved and nothing moved since.
   */
  readonly knows: (key: string) => boolean;
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * Reads the threads that moved since their last read, a few at a time. The snapshot holds only
   * `listed`, which may name threads that can't be read now: their last known asks stay.
   */
  readonly request: (requests: readonly AskReadRequest[], listed: ReadonlySet<string>) => void;
  /**
   * The thread's open asks, from a read that starts now. Rejects when it fails, and the last
   * known asks stay.
   */
  readonly readNow: (ref: AskThreadRef) => Promise<readonly ThreadAsk[]>;
  /** The messages that did something to the thread's asks, and the newest others. */
  readonly log: (key: string) => readonly AskLogEntry[] | null;
  /** Drops failure cooldowns for `environmentId`, so a reconnect retries right away. */
  readonly retryEnvironment: (environmentId: EnvironmentId) => void;
  /** Forgets everything read from an environment the user removed, reads still running included. */
  readonly clearEnvironment: (environmentId: EnvironmentId) => void;
}

/** A failed read waits this many of its thread's intervals, unless the thread moves first. */
const FAILED_EVERY = 10;

interface ReadState {
  readonly state: string;
  readonly progress: number;
  readonly at: number;
  readonly failed: boolean;
}

/**
 * Every thread's open asks as last read from its messages. A thread row carries no message text,
 * so each thread that moves is read again; a failed read keeps what the last one found.
 */
export function createThreadAskCache(options: {
  readonly read: AskLogReader;
  readonly concurrency: number;
  readonly retryAfterMs: number;
  readonly storage?: AskLogStorage;
  readonly now?: () => number;
}): ThreadAskCache {
  const now = options.now ?? Date.now;
  const saved = options.storage?.load() ?? new Map<string, SavedAskLog>();
  const logs = new Map([...saved].map(([key, { log }]) => [key, log]));
  const reads = new Map<string, ReadState>(
    [...saved].map(([key, { state, progress }]) => [
      key,
      { state, progress, at: 0, failed: false },
    ]),
  );
  const known = new Set<string>();
  const wanted = new Map<string, AskReadRequest>();
  const active = new Set<string>();
  const running = new Map<string, Promise<unknown>>();
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  // None until a request says which threads are listed.
  let scope: ReadonlySet<string> = new Set();
  const openInScope = (): OpenAsksByThread =>
    new Map(
      [...logs].flatMap(([key, log]) => {
        const asks = scope.has(key) ? openAsks(log) : [];
        return asks.length === 0 ? [] : [[key, asks] as const];
      }),
    );
  let open = openInScope();
  let found: ThreadReads = new Map(
    [...saved].map(([key, { log, state }]) => [key, readOf(state, log)]),
  );
  const emit = () => {
    for (const listener of listeners) listener();
  };

  let cleared = 0;
  const store = (key: string, read: readonly AskLogEntry[]) => {
    const log = compactAskLog(read);
    if (JSON.stringify(logs.get(key)) === JSON.stringify(log)) return;
    logs.set(key, log);
    if (!scope.has(key)) return;
    const asks = openAsks(log);
    if (JSON.stringify(open.get(key) ?? []) !== JSON.stringify(asks)) {
      const next = new Map(open);
      if (asks.length === 0) next.delete(key);
      else next.set(key, asks);
      open = next;
    }
    emit();
  };

  // One read per thread at a time, so an older answer can't land over a newer one.
  const read = (key: string, ref: AskThreadRef): Promise<readonly AskLogEntry[]> => {
    const before = cleared;
    const next = (running.get(key) ?? Promise.resolve()).then(async () => {
      const log = await options.read(ref, logs.get(key) ?? null);
      if (before !== cleared) throw new Error("The thread's asks were cleared.");
      store(key, log);
      return log;
    });
    const settled = next.catch(() => undefined);
    running.set(key, settled);
    void settled.then(() => {
      if (running.get(key) === settled) running.delete(key);
    });
    return next;
  };

  const dueAt = (key: string, request: AskReadRequest): number | null => {
    const last = reads.get(key);
    if (last === undefined) return 0;
    if (last.state !== request.state) return 0;
    if (last.failed) {
      return last.at + Math.min(options.retryAfterMs, request.progressEveryMs * FAILED_EVERY);
    }
    // Taking back a queued answer moves nothing a row carries.
    const queued =
      logs.get(key)?.some((entry) => entry.queued === true && entry.events !== undefined) === true;
    return last.progress === request.progress && !queued ? null : last.at + request.progressEveryMs;
  };

  const pump = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    let nextDue = Number.POSITIVE_INFINITY;
    for (const [key, request] of wanted) {
      if (active.has(key)) continue;
      const due = dueAt(key, request);
      if (due === null) continue;
      if (due > now()) {
        nextDue = Math.min(nextDue, due);
        continue;
      }
      if (active.size >= options.concurrency) return;
      active.add(key);
      const { state, progress } = request;
      const finish = (failed: boolean) => {
        active.delete(key);
        reads.set(key, { state, progress, at: now(), failed });
        if (!failed) {
          const log = logs.get(key) ?? [];
          options.storage?.save(key, { log, state, progress });
          const now = readOf(state, log);
          const moved = JSON.stringify(found.get(key)) !== JSON.stringify(now);
          if (moved) found = new Map(found).set(key, now);
          if (moved || !known.has(key)) {
            known.add(key);
            emit();
          }
        }
        pump();
      };
      void read(key, request).then(
        () => finish(false),
        () => finish(true),
      );
    }
    if (nextDue !== Number.POSITIVE_INFINITY) {
      timer = setTimeout(pump, Math.max(0, nextDue - now()));
    }
  };

  return {
    snapshot: () => open,
    found: () => found,
    knows: (key) => scope.has(key) && known.has(key),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    request: (requests, listed) => {
      // The list is the whole of what is wanted: a thread since settled is not read again.
      wanted.clear();
      for (const request of requests) {
        const { environmentId, threadId } = request;
        wanted.set(sidebarThreadKey({ environmentId, id: threadId }), request);
      }
      const still = [...wanted].filter(
        ([key, asked]) => !known.has(key) && dueAt(key, asked) === null,
      );
      for (const [key] of still) known.add(key);
      const relisted = scope.size !== listed.size || [...listed].some((key) => !scope.has(key));
      if (relisted) {
        scope = listed;
        open = openInScope();
      }
      if (relisted || still.length > 0) emit();
      pump();
    },
    readNow: async (ref) => {
      const key = sidebarThreadKey({ environmentId: ref.environmentId, id: ref.threadId });
      const log = await read(key, ref);
      // Kept at the state of the last ordinary read, so the thread is still read again when due.
      const { state, progress } = reads.get(key) ?? { state: "", progress: 0 };
      options.storage?.save(key, { log: logs.get(key) ?? [], state, progress });
      return openAsks(log);
    },
    log: (key) => logs.get(key) ?? null,
    retryEnvironment: (environmentId) => {
      for (const [key, state] of reads) {
        if (state.failed && key.startsWith(`${environmentId}:`)) reads.delete(key);
      }
      pump();
    },
    clearEnvironment: (environmentId) => {
      cleared += 1;
      for (const keyed of [logs, reads, wanted, known]) {
        for (const key of keyed.keys()) {
          if (key.startsWith(`${environmentId}:`)) keyed.delete(key);
        }
      }
      options.storage?.removeEnvironment(environmentId);
      found = new Map([...found].filter(([key]) => logs.has(key)));
      open = openInScope();
      emit();
    },
  };
}
