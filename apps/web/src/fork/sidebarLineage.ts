import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  isListedThreadLineage,
  isProviderNativeSubagentThread,
} from "@t3tools/contracts/orchestrationV2";

export type LineageThread = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "projectId" | "lineage" | "delegatedFrom"
>;

export type ListingThread = Pick<EnvironmentThreadShell, "lineage"> & {
  readonly source: Pick<EnvironmentThreadShell["source"], "creationSource">;
};

/**
 * A task an agent started with T3's `delegate_task` tool. The server gives it subagent lineage
 * under the delegating thread and drops `delegatedFrom`, so upstream shows it only inside its
 * parent. A provider-native subagent (a provider's own Agent or Explore tool) has the same
 * lineage but `creationSource: "provider"`; side chats and workflow steps carry their own flags.
 */
export function isDelegatedTaskThread(thread: ListingThread): boolean {
  const { lineage } = thread;
  return (
    lineage.relationshipToParent === "subagent" &&
    lineage.parentThreadId !== null &&
    lineage.sideChat !== true &&
    lineage.workflowStep !== true &&
    !isProviderNativeSubagentThread({ lineage, creationSource: thread.source.creationSource })
  );
}

/** Threads the fork's sidebar can list: upstream's, plus `delegate_task` lanes. */
export function isForkListedLineage(thread: ListingThread): boolean {
  return isListedThreadLineage(thread.lineage) || isDelegatedTaskThread(thread);
}

const threadKeyOf = (environmentId: EnvironmentId, threadId: ThreadId) =>
  scopedThreadKey(scopeThreadRef(environmentId, threadId));

/** The `environmentId:projectId` key the sidebar's project scope uses. */
export function lineageProjectKey(thread: Pick<LineageThread, "environmentId" | "projectId">) {
  return `${thread.environmentId}:${thread.projectId}`;
}

export type LineageIndex<T extends LineageThread> = ReadonlyMap<string, T>;

/**
 * Parents the shells do not carry: a lane's key to its launcher's key, in the same environment
 * (see `launchedLanes.ts`). Used only for a thread whose lineage and `delegatedFrom` name none.
 */
export type LauncherEdges = ReadonlyMap<string, string>;

const NO_EDGES: LauncherEdges = new Map();

export function indexLineageThreads<T extends LineageThread>(
  threads: readonly T[],
): LineageIndex<T> {
  return new Map(threads.map((thread) => [threadKeyOf(thread.environmentId, thread.id), thread]));
}

/**
 * The threads one step up: the linked environment's thread that delegated this one, and the
 * parent in its own environment. A parent this client has not loaded falls back to the root.
 * A thread with neither steps up to its launcher, when `launchers` knows it.
 */
function parentKeys(
  thread: LineageThread,
  index: LineageIndex<LineageThread>,
  launchers: LauncherEdges,
): string[] {
  const keys: string[] = [];
  if (thread.delegatedFrom == null && thread.lineage.parentThreadId === null) {
    const ownKey = threadKeyOf(thread.environmentId, thread.id);
    const launcherKey = launchers.get(ownKey);
    if (launcherKey !== undefined && launcherKey !== ownKey) keys.push(launcherKey);
    return keys;
  }
  if (thread.delegatedFrom != null) {
    keys.push(threadKeyOf(thread.delegatedFrom.environmentId, thread.delegatedFrom.threadId));
  }
  const { parentThreadId, rootThreadId } = thread.lineage;
  if (parentThreadId !== null) {
    const parentKey = threadKeyOf(thread.environmentId, parentThreadId);
    keys.push(parentKey);
    if (!index.has(parentKey) && rootThreadId !== thread.id && rootThreadId !== parentThreadId) {
      keys.push(threadKeyOf(thread.environmentId, rootThreadId));
    }
  }
  return keys;
}

/**
 * The project keys of a thread and every ancestor this client knows, across environments.
 * Cycles and missing parents end the walk.
 */
export function lineageProjectKeys<T extends LineageThread>(
  thread: T,
  index: LineageIndex<T>,
  launchers: LauncherEdges = NO_EDGES,
): ReadonlySet<string> {
  const projectKeys = new Set<string>([lineageProjectKey(thread)]);
  const visited = new Set<string>([threadKeyOf(thread.environmentId, thread.id)]);
  const queue = parentKeys(thread, index, launchers);
  while (queue.length > 0) {
    const key = queue.shift()!;
    if (visited.has(key)) continue;
    visited.add(key);
    const ancestor = index.get(key);
    if (ancestor === undefined) continue;
    projectKeys.add(lineageProjectKey(ancestor));
    queue.push(...parentKeys(ancestor, index, launchers));
  }
  return projectKeys;
}

/**
 * The thread at the top of its lineage this client knows: up through delegations, parents and
 * launchers, the first known one at each step. Cycles and missing parents end the walk.
 */
export function lineageRootThread<T extends LineageThread>(
  thread: T,
  index: LineageIndex<T>,
  launchers: LauncherEdges = NO_EDGES,
): T {
  const visited = new Set<string>([threadKeyOf(thread.environmentId, thread.id)]);
  let root = thread;
  for (;;) {
    const parent = parentKeys(root, index, launchers)
      .filter((key) => !visited.has(key))
      .map((key) => index.get(key))
      .find((candidate) => candidate !== undefined);
    if (parent === undefined) return root;
    visited.add(threadKeyOf(parent.environmentId, parent.id));
    root = parent;
  }
}

/** The keys of every ancestor this client knows, nearest first. Cycles end the walk. */
export function lineageAncestorKeys<T extends LineageThread>(
  thread: T,
  index: LineageIndex<T>,
  launchers: LauncherEdges = NO_EDGES,
): string[] {
  const ancestors: string[] = [];
  const visited = new Set<string>([threadKeyOf(thread.environmentId, thread.id)]);
  const queue = parentKeys(thread, index, launchers);
  while (queue.length > 0) {
    const key = queue.shift()!;
    if (visited.has(key)) continue;
    visited.add(key);
    const ancestor = index.get(key);
    if (ancestor === undefined) continue;
    ancestors.push(key);
    queue.push(...parentKeys(ancestor, index, launchers));
  }
  return ancestors;
}

/**
 * The thread keys a project scope lists: threads in a scoped project, and threads delegated or
 * spawned from one (a coding lane on another environment, its subagents). Null for no scope.
 */
export function resolveLineageScopedThreadKeys<T extends LineageThread>(
  threads: readonly T[],
  scopedProjectKeys: ReadonlySet<string> | null,
  launchers: LauncherEdges = NO_EDGES,
): ReadonlySet<string> | null {
  if (scopedProjectKeys === null) return null;
  const index = indexLineageThreads(threads);
  const inScope = new Set<string>();
  for (const thread of threads) {
    if (scopedProjectKeys.has(lineageProjectKey(thread))) {
      inScope.add(threadKeyOf(thread.environmentId, thread.id));
      continue;
    }
    for (const projectKey of lineageProjectKeys(thread, index, launchers)) {
      if (scopedProjectKeys.has(projectKey)) {
        inScope.add(threadKeyOf(thread.environmentId, thread.id));
        break;
      }
    }
  }
  return inScope;
}
