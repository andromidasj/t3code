import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import type { ThreadPlacementOverrides } from "./forkSettings";
import { isThreadRunning, isWaitingOnUser, sidebarThreadKey } from "./sidebarHierarchy";

/**
 * A background lane that was still running when its parent settled. It settles on its own once
 * its run completes cleanly. Kept in this Mac's localStorage so it survives a restart; the client
 * applies it, so a lane that finishes while the app is closed settles the next time it opens.
 */
export interface SettleWhenDoneMark {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** The thread whose settle marked it; unsettling that thread cancels the mark. */
  readonly parentKey: string;
}

export type SettleWhenDoneMarks = Readonly<Record<string, SettleWhenDoneMark>>;

const SETTLE_WHEN_DONE_STORAGE_KEY = "t3code:fork:settle-when-done:v1";

type MarksStorage = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): MarksStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

const NO_MARKS: SettleWhenDoneMarks = {};

function parseMarks(raw: string | null): SettleWhenDoneMarks {
  if (raw === null) return NO_MARKS;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return NO_MARKS;
  }
  if (typeof parsed !== "object" || parsed === null) return NO_MARKS;
  const marks: Record<string, SettleWhenDoneMark> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== "object" || value === null) continue;
    const { environmentId, threadId, parentKey } = value as Record<string, unknown>;
    if (
      typeof environmentId !== "string" ||
      typeof threadId !== "string" ||
      typeof parentKey !== "string"
    ) {
      continue;
    }
    const ref = scopeThreadRef(EnvironmentId.make(environmentId), ThreadId.make(threadId));
    if (scopedThreadKey(ref) !== key) continue;
    marks[key] = { environmentId: ref.environmentId, threadId: ref.threadId, parentKey };
  }
  return marks;
}

function readRaw(storage: MarksStorage | null): string | null {
  try {
    return storage?.getItem(SETTLE_WHEN_DONE_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

export function readSettleWhenDoneMarks(
  storage: MarksStorage | null = defaultStorage(),
): SettleWhenDoneMarks {
  return parseMarks(readRaw(storage));
}

const listeners = new Set<() => void>();

function writeMarks(next: SettleWhenDoneMarks, storage: MarksStorage | null) {
  try {
    storage?.setItem(SETTLE_WHEN_DONE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Blocked or full storage: the marks live only until the app closes.
  }
  for (const listener of listeners) listener();
}

export function markSettleWhenDone(
  lanes: ReadonlyArray<Pick<EnvironmentThreadShell, "environmentId" | "id">>,
  parentKey: string,
  storage: MarksStorage | null = defaultStorage(),
): void {
  if (lanes.length === 0) return;
  const next: Record<string, SettleWhenDoneMark> = { ...readSettleWhenDoneMarks(storage) };
  for (const lane of lanes) {
    next[sidebarThreadKey(lane)] = {
      environmentId: lane.environmentId,
      threadId: lane.id,
      parentKey,
    };
  }
  writeMarks(next, storage);
}

function keepMarks(
  keep: (key: string, mark: SettleWhenDoneMark) => boolean,
  storage: MarksStorage | null,
) {
  const marks = readSettleWhenDoneMarks(storage);
  const kept = Object.entries(marks).filter(([key, mark]) => keep(key, mark));
  if (kept.length === Object.keys(marks).length) return;
  writeMarks(Object.fromEntries(kept), storage);
}

/** Drops the marks on `keys`. */
export function clearSettleWhenDone(
  keys: Iterable<string>,
  storage: MarksStorage | null = defaultStorage(),
): void {
  const cleared = new Set(keys);
  keepMarks((key) => !cleared.has(key), storage);
}

/** The user unsettled `threadKey`: drop its mark and the marks its settle made. */
export function clearSettleWhenDoneFor(
  threadKey: string,
  storage: MarksStorage | null = defaultStorage(),
): void {
  keepMarks((key, mark) => key !== threadKey && mark.parentKey !== threadKey, storage);
}

let cachedRaw: string | null | undefined;
let cachedMarks: SettleWhenDoneMarks = NO_MARKS;

// useSyncExternalStore needs the same object back until the stored text changes.
function getSnapshot(): SettleWhenDoneMarks {
  const raw = readRaw(defaultStorage());
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedMarks = parseMarks(raw);
  }
  return cachedMarks;
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  // Another window of the app writing the same key.
  const onStorage = (event: StorageEvent) => {
    if (event.key === SETTLE_WHEN_DONE_STORAGE_KEY) onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useSettleWhenDoneMarks(): SettleWhenDoneMarks {
  return useSyncExternalStore(subscribe, getSnapshot, () => NO_MARKS);
}

/** A lane the cascade leaves running and marks, rather than asking the server to settle it. */
export function settlesWhenDone(thread: EnvironmentThreadShell): boolean {
  return isThreadRunning(thread) && !isWaitingOnUser(thread);
}

export type SettleWhenDoneVerdict = "wait" | "settle" | "clear";

/**
 * What to do with a marked lane now. "settle" once its run completed and nothing holds or waits
 * on the user; "clear" (leave it open) when it needs the user, its run ended any other way, or
 * the user took it over: wrote in it, pinned it (to a Space grid too), snoozed it or moved it to
 * the main list. A lane this client cannot see yet waits.
 */
export function settleWhenDoneVerdict(
  thread: EnvironmentThreadShell | undefined,
  context: {
    readonly placementOverrides: ThreadPlacementOverrides;
    readonly keptKeys: ReadonlySet<string>;
    readonly now: string;
  },
): SettleWhenDoneVerdict {
  if (thread === undefined) return "wait";
  const key = sidebarThreadKey(thread);
  if (
    thread.deletedAt !== null ||
    thread.archivedAt !== null ||
    thread.settledOverride === "settled" ||
    thread.pinnedAt != null ||
    thread.latestUserAuthoredMessageAt != null ||
    context.placementOverrides[key] === "main" ||
    context.keptKeys.has(key) ||
    effectiveSnoozed(thread, { now: context.now }) ||
    isWaitingOnUser(thread)
  ) {
    return "clear";
  }
  if (thread.latestRun == null || isThreadRunning(thread)) return "wait";
  return thread.latestRun.status === "completed" ? "settle" : "clear";
}

type SettleResult = { readonly _tag: string };

/**
 * Applies the marks to the latest shells: settles each marked lane that finished cleanly, one settle
 * per lane at a time, and drops the marks that no longer apply. A refused settle is retried only after the
 * lane's shell changes. On app start this settles lanes that finished while the app was closed.
 */
export function createSettleWhenDoneRunner(storage: () => MarksStorage | null = defaultStorage) {
  const settling = new Set<string>();
  const failedAt = new Map<string, string>();
  return (input: {
    readonly marks: SettleWhenDoneMarks;
    readonly threads: readonly EnvironmentThreadShell[];
    readonly placementOverrides: ThreadPlacementOverrides;
    readonly keptKeys: ReadonlySet<string>;
    readonly now: string;
    readonly settle: (ref: ScopedThreadRef) => Promise<SettleResult>;
  }): Promise<void> => {
    const byKey = new Map(input.threads.map((thread) => [sidebarThreadKey(thread), thread]));
    const cleared: string[] = [];
    const settles: Promise<void>[] = [];
    for (const [key, mark] of Object.entries(input.marks)) {
      const thread = byKey.get(key);
      const verdict = settleWhenDoneVerdict(thread, input);
      if (verdict === "clear") cleared.push(key);
      if (thread === undefined || verdict !== "settle") continue;
      if (settling.has(key) || failedAt.get(key) === thread.updatedAt) continue;
      settling.add(key);
      const failed = () => {
        failedAt.set(key, thread.updatedAt);
      };
      settles.push(
        input
          .settle(scopeThreadRef(mark.environmentId, mark.threadId))
          .then((result) => {
            if (result._tag !== "Success") {
              failed();
              return;
            }
            failedAt.delete(key);
            clearSettleWhenDone([key], storage());
          }, failed)
          .then(() => {
            settling.delete(key);
          }),
      );
    }
    if (cleared.length > 0) clearSettleWhenDone(cleared, storage());
    return Promise.all(settles).then(() => {});
  };
}
