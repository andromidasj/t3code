import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadReferenceRef } from "@t3tools/client-runtime/thread-origin";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadReference,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";

import { sidebarThreadKey } from "./sidebarHierarchy";
import type { LauncherEdges } from "./sidebarLineage";

/**
 * Who started a thread, for Workstreams: the thread above it, on this machine or a linked one.
 * What the thread itself records decides (its lineage, then the delegation it came from, then the
 * agent its first message names). A reply, a pin or a title never does.
 */

export type OwnedThread = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "lineage" | "delegatedFrom" | "deletedAt"
> & {
  readonly source: Pick<EnvironmentThreadShell["source"], "createdBy" | "creationSource">;
};

/** The thread an agent launched a lane from. Its title is as it was then, for a client without it. */
export interface LaneOwner {
  readonly key: string;
  readonly title: string | null;
}

/** Each looked-up lane's owner by the lane's key; null when nothing names one. */
export type LaneOwners = ReadonlyMap<string, LaneOwner | null>;

const refKey = (environmentId: EnvironmentId, threadId: ThreadId) =>
  sidebarThreadKey({ environmentId, id: threadId });

/** The owner a thread's own record or first message refers to; null when that is the lane itself. */
function referencedOwner(
  lane: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
  reference: OrchestrationV2ThreadReference,
): LaneOwner | null {
  const ref = threadReferenceRef(reference, lane.environmentId);
  const key = refKey(ref.environmentId, ref.threadId);
  return key === refKey(lane.environmentId, lane.threadId)
    ? null
    : { key, title: reference.title?.trim() || null };
}

/** The owner a lane's first message names: the agent that sent it, here or on a linked machine. */
export function ownerFromFirstItem(
  lane: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
  item: OrchestrationV2TurnItem | null,
): LaneOwner | null {
  if (item === null || item.type !== "user_message" || item.createdBy !== "agent") return null;
  const reference =
    item.linkedSender ??
    (item.senderThreadId === undefined ? null : { threadId: item.senderThreadId });
  return reference === null ? null : referencedOwner(lane, reference);
}

/** The owner the lane's own record names, which the shells leave out. */
export const ownerFromLaunch = (
  lane: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
  launchedFrom: OrchestrationV2ThreadReference | null | undefined,
): LaneOwner | null => (launchedFrom == null ? null : referencedOwner(lane, launchedFrom));

/** A fork the user made is an effort of its own, not work under the thread it came from. */
const isUserFork = (thread: OwnedThread) =>
  thread.lineage.relationshipToParent === "fork" && thread.source.createdBy === "user";

/** Whether only its first message or its full record can say who started the thread. */
export function needsOwnerLookup(thread: OwnedThread): boolean {
  return (
    thread.source.createdBy === "agent" &&
    thread.source.creationSource === "mcp" &&
    thread.lineage.parentThreadId === null &&
    thread.delegatedFrom == null &&
    thread.deletedAt == null
  );
}

/** What stands above a thread. */
export type ThreadOwnership =
  /** Nothing does: the user started it, or an agent did and nothing says which. */
  | { readonly kind: "none" }
  /** `owner` is a thread this client holds. */
  | { readonly kind: "owned"; readonly owner: string }
  /** It names an owner this client doesn't hold: deleted, or on a machine not linked here. */
  | { readonly kind: "missing"; readonly title: string | null }
  /** Its owner hasn't been read yet. */
  | { readonly kind: "unread" };

const NONE: ThreadOwnership = { kind: "none" };

function ownershipOf<T extends OwnedThread>(
  thread: T,
  held: ReadonlyMap<string, T>,
  owners: LaneOwners,
): ThreadOwnership {
  const { environmentId, lineage, delegatedFrom } = thread;
  const above = (keys: ReadonlyArray<string>, title: string | null): ThreadOwnership => {
    const owner = keys.find((key) => held.has(key));
    return owner === undefined ? { kind: "missing", title } : { kind: "owned", owner };
  };
  if (lineage.parentThreadId !== null && !isUserFork(thread)) {
    const inLineage = above(
      [lineage.parentThreadId, lineage.rootThreadId]
        .filter((id) => id !== thread.id)
        .map((id) => refKey(environmentId, id)),
      null,
    );
    if (inLineage.kind === "owned" || delegatedFrom == null) return inLineage;
  }
  if (delegatedFrom != null) {
    return above(
      [refKey(delegatedFrom.environmentId, delegatedFrom.threadId)],
      delegatedFrom.title?.trim() || null,
    );
  }
  if (!needsOwnerLookup(thread)) return NONE;
  const owner = owners.get(sidebarThreadKey(thread));
  if (owner === undefined) return { kind: "unread" };
  return owner === null ? NONE : above([owner.key], owner.title);
}

/**
 * Every loaded thread's ownership. Threads that own each other in a loop own nothing there, so
 * each of them stands on its own and none disappears under another.
 */
export function resolveOwnership<T extends OwnedThread>(
  threads: ReadonlyArray<T>,
  owners: LaneOwners,
): ReadonlyMap<string, ThreadOwnership> {
  const held = new Map(
    threads.flatMap((thread) =>
      thread.deletedAt == null ? [[sidebarThreadKey(thread), thread] as const] : [],
    ),
  );
  const ownership = new Map<string, ThreadOwnership>();
  for (const [key, thread] of held) ownership.set(key, ownershipOf(thread, held, owners));
  const settled = new Set<string>();
  for (const start of held.keys()) {
    const path = new Map<string, number>();
    let key: string | null = start;
    while (key !== null && !settled.has(key) && !path.has(key)) {
      path.set(key, path.size);
      const next: ThreadOwnership = ownership.get(key)!;
      key = next.kind === "owned" ? next.owner : null;
    }
    const loopStart = key === null ? undefined : path.get(key);
    for (const [member, at] of path) {
      settled.add(member);
      if (loopStart !== undefined && at >= loopStart) ownership.set(member, NONE);
    }
  }
  return ownership;
}

/** The thread at the top of `key`'s ownership; itself when nothing stands above it. */
export function topOwner(key: string, ownership: ReadonlyMap<string, ThreadOwnership>): string {
  let top = key;
  for (;;) {
    const above = ownership.get(top);
    if (above?.kind !== "owned") return top;
    top = above.owner;
  }
}

/** The nearest thread above `key` that `lists`: not a provider's own subagent, which is no place to go. */
export function listedAbove(
  key: string,
  ownership: ReadonlyMap<string, ThreadOwnership>,
  lists: (key: string) => boolean,
): string | null {
  for (let above = ownership.get(key); above?.kind === "owned";) {
    if (lists(above.owner)) return above.owner;
    above = ownership.get(above.owner);
  }
  return null;
}

/**
 * The looked-up owners as the edges the sidebar's lineage walks: only for the threads whose shells
 * name no parent, which is where it reads them.
 */
export function ownerEdges<T extends OwnedThread>(
  threads: ReadonlyArray<T>,
  ownership: ReadonlyMap<string, ThreadOwnership>,
): LauncherEdges {
  const edges = new Map<string, string>();
  for (const thread of threads) {
    if (!needsOwnerLookup(thread)) continue;
    const key = sidebarThreadKey(thread);
    const above = ownership.get(key);
    if (above?.kind === "owned") edges.set(key, above.owner);
  }
  return edges;
}

/**
 * The lanes whose owner to read next: the top of each wanted thread while that top is unread, in
 * the order the threads come, each once. Reading one can bring another above it.
 */
export function ownersToRead<T extends OwnedThread>(
  wanted: ReadonlyArray<T>,
  threads: ReadonlyMap<string, T>,
  ownership: ReadonlyMap<string, ThreadOwnership>,
  limit: number,
  /** Leaves out the lanes no read would answer now, so they never take another's turn. */
  canRead: (lane: T) => boolean = () => true,
): ReadonlyArray<T> {
  const targets = new Map<string, T>();
  for (const thread of wanted) {
    if (targets.size >= limit) break;
    const top = topOwner(sidebarThreadKey(thread), ownership);
    const lane = threads.get(top);
    if (lane === undefined || ownership.get(top)?.kind !== "unread") continue;
    if (canRead(lane)) targets.set(top, lane);
  }
  return [...targets.values()];
}
