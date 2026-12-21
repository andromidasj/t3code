import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  TurnItemId,
  type EnvironmentId,
  type OrchestrationV2TurnItem,
  type ThreadId,
} from "@t3tools/contracts";

import type { ThreadPlacementOverrides } from "./forkSettings";
import { isBackgroundBotThread, sidebarThreadKey } from "./sidebarHierarchy";
import type { LauncherEdges } from "./sidebarLineage";

/**
 * Same-environment `t3_thread_launch` lanes: an agent created them over MCP, and the server
 * records the launching thread only as the `senderThreadId` of their first message. The shells
 * the sidebar reads carry no parent for them, so the fork reads that message once per lane and
 * uses the sender as the lane's parent.
 */

export type LaunchedLaneThread = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "id"
  | "lineage"
  | "delegatedFrom"
  | "workflowRun"
  | "deletedAt"
  | "pinnedAt"
  | "latestUserAuthoredMessageAt"
> & {
  readonly group?: EnvironmentThreadShell["group"];
  readonly source: Pick<EnvironmentThreadShell["source"], "createdBy" | "creationSource">;
};

export interface LaunchedLaneRef {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** The lane's state when asked (its item count): a read that found no first item tries again once it moves. */
  readonly state?: string;
}

/** Each looked-up lane's launcher by the lane's key; null when its first message names none. */
export type LauncherSenders = ReadonlyMap<string, ThreadId | null>;

/**
 * A thread an agent launched over MCP in this environment with nothing naming its parent, that
 * the user never pinned or wrote in.
 */
export function isLaunchedLane(thread: LaunchedLaneThread): boolean {
  return (
    thread.source.createdBy === "agent" &&
    thread.source.creationSource === "mcp" &&
    thread.group == null &&
    thread.lineage.parentThreadId === null &&
    thread.delegatedFrom == null &&
    thread.workflowRun == null &&
    thread.deletedAt == null &&
    thread.pinnedAt == null &&
    thread.latestUserAuthoredMessageAt == null
  );
}

/**
 * A launched lane that would nest once its launcher is known: live (not archived, settled or
 * snoozed) and a background lane under the fork's usual rules, counting it as launched. A lane
 * launched into the project root has nothing else that makes it one.
 */
export function isLaunchedLaneCandidate<T extends EnvironmentThreadShell>(
  thread: T,
  isLive: (thread: T) => boolean,
  placementOverrides?: ThreadPlacementOverrides,
): boolean {
  return (
    isLaunchedLane(thread) &&
    isLive(thread) &&
    isBackgroundBotThread(thread, placementOverrides, new Set([sidebarThreadKey(thread)]))
  );
}

/**
 * The item of a launched thread's first message. `t3_thread_launch` gives the thread and that
 * message the same id, and the server derives a message's item id from it
 * (`turn-item:message:<message id, URI-encoded>`).
 */
export function launchMessageItemId(threadId: ThreadId): TurnItemId {
  return TurnItemId.make(`turn-item:message:${encodeURIComponent(threadId)}`);
}

/**
 * The launcher a lane's first item names: an agent's message sent from a thread in the same
 * environment. A message from a linked environment, or one naming the lane itself, names none.
 */
export function senderFromFirstItem(
  threadId: ThreadId,
  item: OrchestrationV2TurnItem | null,
): ThreadId | null {
  if (item === null || item.type !== "user_message") return null;
  if (item.createdBy !== "agent" || item.linkedSender !== undefined) return null;
  const sender = item.senderThreadId;
  return sender === undefined || sender === threadId ? null : sender;
}

const refKey = (environmentId: EnvironmentId, threadId: ThreadId) =>
  sidebarThreadKey({ environmentId, id: threadId });

/**
 * The lanes to look up: each candidate not looked up yet, and up its chain of launchers, each
 * launcher that is itself a launched lane, so a lane can reach a shown ancestor past a hidden
 * one. A pending or unknown launcher ends the chain; a cycle ends it too.
 */
export function launcherLookupTargets<T extends LaunchedLaneThread>(
  candidates: readonly T[],
  threads: readonly T[],
  senders: LauncherSenders,
): readonly LaunchedLaneRef[] {
  const byKey = new Map(threads.map((thread) => [sidebarThreadKey(thread), thread]));
  const targets = new Map<string, LaunchedLaneRef>();
  const visited = new Set<string>();
  for (const candidate of candidates) {
    let thread: T | undefined = candidate;
    while (thread !== undefined) {
      const key = sidebarThreadKey(thread);
      if (visited.has(key) || !isLaunchedLane(thread)) break;
      visited.add(key);
      if (!senders.has(key)) {
        targets.set(key, { environmentId: thread.environmentId, threadId: thread.id });
        break;
      }
      const sender = senders.get(key);
      thread = sender == null ? undefined : byKey.get(refKey(thread.environmentId, sender));
    }
  }
  return [...targets.values()];
}

/**
 * The launcher edges the lineage graph walks: each launched lane's launcher in its own
 * environment, when this client has that thread and it is not deleted. A lane the user since
 * pinned or wrote in, or one with a parent of its own, gets none. Lanes that launch each other
 * in a loop get none either, so none of them groups under another.
 */
export function resolveLauncherEdges<T extends LaunchedLaneThread>(
  threads: readonly T[],
  senders: LauncherSenders,
): LauncherEdges {
  const edges = new Map<string, string>();
  if (senders.size === 0) return edges;
  const byKey = new Map(threads.map((thread) => [sidebarThreadKey(thread), thread]));
  for (const [key, sender] of senders) {
    if (sender === null) continue;
    const thread = byKey.get(key);
    if (thread === undefined || !isLaunchedLane(thread)) continue;
    const launcherKey = refKey(thread.environmentId, sender);
    if (launcherKey === key) continue;
    const launcher = byKey.get(launcherKey);
    if (launcher === undefined || launcher.deletedAt != null) continue;
    edges.set(key, launcherKey);
  }
  for (const start of edges.keys()) {
    const path: string[] = [];
    let key: string | undefined = start;
    while (key !== undefined && !path.includes(key)) {
      path.push(key);
      key = edges.get(key);
    }
    if (key === undefined) continue;
    for (const member of path.slice(path.indexOf(key))) edges.delete(member);
  }
  return edges;
}
