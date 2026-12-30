import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { TurnItemId, type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";

import { isThreadRunning, sidebarThreadKey } from "./sidebarHierarchy";
import { indexLineageThreads, lineageRootThread, type LauncherEdges } from "./sidebarLineage";

/**
 * Same-environment `t3_thread_launch` and `create_threads` lanes: an agent created them over MCP, and the server
 * records the launching thread only as the `senderThreadId` of their first message. The shells
 * the sidebar reads carry no parent for them, so the fork reads that message once per lane and
 * uses the sender as the lane's parent.
 */

export type LaunchedLaneThread = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "id"
  | "projectId"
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
  /** The lane's state when asked: a read that found no launch message tries again once it moves. */
  readonly state?: string;
  /** Whether its first run had started when asked (namesNoLauncher). */
  readonly started?: boolean;
}

/** A script over MCP started it: an agent's first message, sent from no thread. */
export const SENT_BY_SCRIPT = "script";

/** Who a lane's first message says launched it; null when that can't be told. */
export type LaneSender = ThreadId | typeof SENT_BY_SCRIPT | null;

/** Each looked-up lane's sender by the lane's key. */
export type LauncherSenders = ReadonlyMap<string, LaneSender>;

const namesNoParent = (thread: LaunchedLaneThread): boolean =>
  thread.lineage.parentThreadId === null &&
  thread.delegatedFrom == null &&
  thread.workflowRun == null &&
  thread.deletedAt == null;

/** A thread an agent launched over MCP in this environment with nothing naming its parent. */
export function isAgentLaunched(thread: LaunchedLaneThread): boolean {
  return (
    thread.source.createdBy === "agent" &&
    thread.source.creationSource === "mcp" &&
    namesNoParent(thread)
  );
}

/** One that belongs under its launcher: the user never grouped, pinned or wrote in it. */
export function isLaunchedLane(thread: LaunchedLaneThread): boolean {
  return (
    isAgentLaunched(thread) &&
    thread.group == null &&
    thread.pinnedAt == null &&
    thread.latestUserAuthoredMessageAt == null
  );
}

/**
 * An id the server makes itself, which only a scheduled task's threads get: whoever else starts a
 * thread names it. The server names their first message after the task and the time, so
 * launchMessageItemId can't find it.
 */
export const isScheduledThreadId = (id: ThreadId): boolean => id.startsWith("thread:project:");

/** A thread a scheduled task opened, whether an agent or the user set the task up. */
export const isScheduleOpened = (thread: LaunchedLaneThread): boolean =>
  isScheduledThreadId(thread.id) && namesNoParent(thread);

const CREATED_THREAD = "thread:mcp:";

/**
 * The item of a launched thread's first message, which the server names after the message
 * (`turn-item:message:<message id, URI-encoded>`). `t3_thread_launch` gives the thread and that
 * message the same id; `create_threads` gives thread `thread:mcp:X` message `message:mcp:X`.
 */
export function launchMessageItemId(threadId: ThreadId): TurnItemId {
  const messageId = threadId.startsWith(CREATED_THREAD)
    ? `message:mcp:${threadId.slice(CREATED_THREAD.length)}`
    : threadId;
  return TurnItemId.make(`turn-item:message:${encodeURIComponent(messageId)}`);
}

/**
 * Whether a lane with no launch message will never get one. The server writes that message with the
 * lane's first run, so a run without it started some other way: a schedule, or a later message to a
 * thread created without a prompt. Before any run, it may still land.
 */
export const namesNoLauncher = (ref: LaunchedLaneRef): boolean => ref.started === true;

/**
 * The launcher a lane's first item names: an agent's message sent from a thread in the same
 * environment, or a script that sent it from no thread. A message from a linked environment, or one
 * naming the lane itself, names none.
 */
export function senderFromFirstItem(
  threadId: ThreadId,
  item: OrchestrationV2TurnItem | null,
): LaneSender {
  if (item === null || item.type !== "user_message") return null;
  if (item.createdBy !== "agent" || item.linkedSender !== undefined) return null;
  const sender = item.senderThreadId;
  if (sender !== undefined) return sender === threadId ? null : sender;
  return item.scheduledTaskId === undefined ? SENT_BY_SCRIPT : null;
}

const refKey = (environmentId: EnvironmentId, threadId: ThreadId) =>
  sidebarThreadKey({ environmentId, id: threadId });

/**
 * The launcher edges the lineage graph walks: each launched lane's launcher in its own
 * environment, when this client has that thread and it is not deleted. A thread that doesn't
 * qualify gets none. Lanes that launch each other in a loop get none either, so none of them
 * groups under another.
 */
export function resolveLauncherEdges<T extends LaunchedLaneThread>(
  threads: readonly T[],
  senders: LauncherSenders,
  qualifies: (thread: T) => boolean = isLaunchedLane,
): LauncherEdges {
  const edges = new Map<string, string>();
  if (senders.size === 0) return edges;
  const byKey = new Map(threads.map((thread) => [sidebarThreadKey(thread), thread]));
  for (const [key, sender] of senders) {
    if (sender === null || sender === SENT_BY_SCRIPT) continue;
    const thread = byKey.get(key);
    if (thread === undefined || !qualifies(thread)) continue;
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

/**
 * The launchers still to look up for `waiting` threads: each one's root thread as far as the
 * answers so far reach, when that root is itself a launched lane not answered yet. That root's
 * Space isn't known until then, wherever the sidebar shows the thread.
 */
export function launcherLookupTargets<T extends LaunchedLaneThread>(
  waiting: readonly T[],
  threads: readonly T[],
  senders: LauncherSenders,
): readonly LaunchedLaneRef[] {
  const index = indexLineageThreads(threads);
  const edges = resolveLauncherEdges(threads, senders);
  const targets = new Map<string, LaunchedLaneRef>();
  for (const thread of waiting) {
    const root = lineageRootThread(thread, index, edges);
    const key = sidebarThreadKey(root);
    if (isLaunchedLane(root) && !isScheduleOpened(root) && !senders.has(key)) {
      targets.set(key, { environmentId: root.environmentId, threadId: root.id });
    }
  }
  return [...targets.values()];
}

/**
 * Whether a lane's work may be its launcher's still. Once the user wrote in it, it is theirs too,
 * and only a run that goes on can be for the launcher.
 */
export const mayWorkForLauncher = (thread: EnvironmentThreadShell): boolean =>
  thread.latestUserAuthoredMessageAt == null || isThreadRunning(thread);

/**
 * The launchers still to look up only to tell whose work goes on: those of the lanes that stand on
 * their own (launcherLookupTargets has the rest).
 */
export const workLookupTargets = <T extends EnvironmentThreadShell>(
  threads: readonly T[],
  senders: LauncherSenders,
): readonly LaunchedLaneRef[] =>
  threads
    .filter(
      (thread) =>
        isAgentLaunched(thread) &&
        mayWorkForLauncher(thread) &&
        !isLaunchedLane(thread) &&
        !isScheduleOpened(thread) &&
        !senders.has(sidebarThreadKey(thread)),
    )
    .map((thread) => ({ environmentId: thread.environmentId, threadId: thread.id }));
