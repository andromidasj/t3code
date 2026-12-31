import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useSyncExternalStore } from "react";

import { followsSettledParent } from "./settleCascade";
import { isThreadRunning, isWaitingOnUser } from "./sidebarHierarchy";
import type { LauncherEdges } from "./sidebarLineage";

/**
 * A background lane that was still running when its parent settled. It settles on its own once
 * its run completes cleanly. Kept in this Mac's localStorage so it survives a restart; the client
 * applies it, so a lane that finishes while the app is closed settles the next time it opens.
 */
export interface SettleWhenDoneMark {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /**
   * The threads this mark depends on: the one the user settled, then the lanes between it and
   * this one. Unsettling any of them, or a lane among them leaving its parent, cancels the mark.
   */
  readonly ownerKeys: readonly string[];
}

export type SettleWhenDoneMarks = Readonly<Record<string, SettleWhenDoneMark>>;

const SETTLE_WHEN_DONE_STORAGE_KEY = "t3code:fork:settle-when-done:v1";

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
    const { environmentId, threadId, ownerKeys } = value as Record<string, unknown>;
    if (
      typeof environmentId !== "string" ||
      typeof threadId !== "string" ||
      !Array.isArray(ownerKeys) ||
      !ownerKeys.every((owner) => typeof owner === "string")
    ) {
      continue;
    }
    const ref = scopeThreadRef(EnvironmentId.make(environmentId), ThreadId.make(threadId));
    if (scopedThreadKey(ref) !== key) continue;
    marks[key] = { environmentId: ref.environmentId, threadId: ref.threadId, ownerKeys };
  }
  return marks;
}

function readRaw(): string | null {
  try {
    return localStorage.getItem(SETTLE_WHEN_DONE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function readSettleWhenDoneMarks(): SettleWhenDoneMarks {
  return parseMarks(readRaw());
}

const listeners = new Set<() => void>();

function writeMarks(next: SettleWhenDoneMarks) {
  try {
    localStorage.setItem(SETTLE_WHEN_DONE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Blocked or full storage: the marks live only until the app closes.
  }
  for (const listener of listeners) listener();
}

/** The thread the user settled, which a mark follows from. */
const rootOwnerOf = (mark: SettleWhenDoneMark) => mark.ownerKeys[0];

export function rootOwnerKeys(marks: SettleWhenDoneMarks): string[] {
  return [...new Set(Object.values(marks).flatMap((mark) => rootOwnerOf(mark) ?? []))];
}

// Roots seen settled since they were marked: right after a settle the shell may still show the
// thread open. Marks from before this start were made on a settle that had landed.
const settledRoots = new Set(rootOwnerKeys(readSettleWhenDoneMarks()));

/** Another client unsettled `rootKey`, whose own unsettle can't reach the marks kept here. */
export function observeSettledRoot(
  rootKey: string,
  { settledOverride }: Pick<EnvironmentThreadShell, "settledOverride">,
): void {
  if (settledOverride === "settled") settledRoots.add(rootKey);
  // Only the user's own unsettle sets "active"; new activity in the thread clears it instead.
  else if (settledOverride === "active" && settledRoots.delete(rootKey)) {
    clearSettleWhenDoneFor(rootKey);
  }
}

export function markSettleWhenDone(
  lanes: ReadonlyArray<Pick<EnvironmentThreadShell, "environmentId" | "id">>,
  ownerKeys: (lane: Pick<EnvironmentThreadShell, "environmentId" | "id">) => readonly string[],
): void {
  if (lanes.length === 0) return;
  const next: Record<string, SettleWhenDoneMark> = { ...readSettleWhenDoneMarks() };
  const observed = rootOwnerKeys(next);
  for (const lane of lanes) {
    const ref = scopeThreadRef(lane.environmentId, lane.id);
    const mark = { ...ref, ownerKeys: ownerKeys(lane) };
    const root = rootOwnerOf(mark);
    if (root !== undefined && !observed.includes(root)) settledRoots.delete(root);
    next[scopedThreadKey(ref)] = mark;
  }
  writeMarks(next);
}

function keepMarks(keep: (key: string, mark: SettleWhenDoneMark) => boolean) {
  const marks = readSettleWhenDoneMarks();
  const kept = Object.entries(marks).filter(([key, mark]) => keep(key, mark));
  if (kept.length === Object.keys(marks).length) return;
  writeMarks(Object.fromEntries(kept));
}

/** Drops the marks on `keys`. */
export function clearSettleWhenDone(keys: Iterable<string>): void {
  const cleared = new Set(keys);
  keepMarks((key) => !cleared.has(key));
}

/** `threadKey` was unsettled or left its parent: drop its mark and the marks that depend on it. */
export function clearSettleWhenDoneFor(threadKey: string): void {
  keepMarks((key, mark) => key !== threadKey && !mark.ownerKeys.includes(threadKey));
}

let cachedRaw: string | null | undefined;
let cachedMarks: SettleWhenDoneMarks = NO_MARKS;

// useSyncExternalStore needs the same object back until the stored text changes.
function getSnapshot(): SettleWhenDoneMarks {
  const raw = readRaw();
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

/** Its run completed and nothing holds it or waits on the user. */
export function finishedCleanly(thread: EnvironmentThreadShell): boolean {
  return (
    thread.latestRun?.status === "completed" && !isThreadRunning(thread) && !isWaitingOnUser(thread)
  );
}

/**
 * The lanes marks depend on between the thread the user settled and the marked lane. The marks
 * under one of them are dropped once it stops following its parent, even after it settled.
 */
export function intermediateOwnerKeys(marks: SettleWhenDoneMarks): string[] {
  return [...new Set(Object.values(marks).flatMap((mark) => mark.ownerKeys.slice(1)))];
}

export type SettleWhenDoneVerdict = "wait" | "settle" | "clear";

export interface SettleWhenDoneContext {
  readonly now: string;
  readonly launcherEdges?: LauncherEdges;
}

/**
 * What to do with a marked lane now. "settle" once it finished cleanly; "clear" (leave it open)
 * when it needs the user, its run ended any other way, it settled some other way, or the user
 * took it over so it no longer follows its parent (wrote in it, pinned it or snoozed it). A lane
 * this client cannot see yet waits.
 */
export function settleWhenDoneVerdict(
  thread: EnvironmentThreadShell | null,
  context: SettleWhenDoneContext,
): SettleWhenDoneVerdict {
  if (thread === null) return "wait";
  if (
    thread.archivedAt !== null ||
    thread.settledOverride === "settled" ||
    !followsSettledParent(thread, context) ||
    isWaitingOnUser(thread)
  ) {
    return "clear";
  }
  if (thread.latestRun == null || isThreadRunning(thread)) return "wait";
  return thread.latestRun.status === "completed" ? "settle" : "clear";
}

type SettleResult = { readonly _tag: string };

/**
 * Applies one mark to the lane's latest shell: settles the lane once it finished cleanly, one
 * settle at a time, or drops the mark once it no longer applies, with the marks under the lane
 * unless it settled. A refused settle is retried
 * only after the shell changes. On app start this settles lanes that finished while it was closed.
 */
export function createSettleWhenDoneRunner() {
  const settling = new Set<string>();
  const failedAt = new Map<string, string>();
  return (input: {
    readonly key: string;
    readonly mark: SettleWhenDoneMark;
    readonly thread: EnvironmentThreadShell | null;
    readonly context: SettleWhenDoneContext;
    readonly settle: (ref: ScopedThreadRef, ownerKeys: readonly string[]) => Promise<SettleResult>;
  }): Promise<void> => {
    const { key, mark, thread } = input;
    // While its settle is in flight the shell may show it settled before the server agrees.
    if (settling.has(key)) return Promise.resolve();
    const verdict = settleWhenDoneVerdict(thread, input.context);
    if (verdict === "clear") {
      if (thread?.settledOverride === "settled") clearSettleWhenDone([key]);
      else clearSettleWhenDoneFor(key);
    }
    if (thread === null || verdict !== "settle") return Promise.resolve();
    if (failedAt.get(key) === thread.updatedAt) return Promise.resolve();
    settling.add(key);
    const failed = () => {
      failedAt.set(key, thread.updatedAt);
    };
    return input
      .settle(scopeThreadRef(mark.environmentId, mark.threadId), mark.ownerKeys)
      .then((result) => {
        if (result._tag !== "Success") {
          failed();
          return;
        }
        failedAt.delete(key);
        clearSettleWhenDone([key]);
      }, failed)
      .then(() => {
        settling.delete(key);
      });
  };
}
