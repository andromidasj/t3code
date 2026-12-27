import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { isBlockedUnseen, type BlockedThreadRules } from "./blockedThread.logic";
import { isLiveThread } from "./liveThreads.logic";
import type { ThreadPlacementOverrides } from "./forkSettings";
import { isBackgroundBotThread, isWaitingOnUser, sidebarThreadKey } from "./sidebarHierarchy";
import {
  indexLineageThreads,
  lineageAncestorKeys,
  type LauncherEdges,
  type LineageIndex,
} from "./sidebarLineage";

export type ActionNeededThread = EnvironmentThreadShell;
export type ActionNeededKind = "approval" | "input";

export interface ActionNeededRow<T extends ActionNeededThread> {
  readonly key: string;
  readonly thread: T;
  readonly kind: ActionNeededKind;
  /** The thread it came from (nearest one that is not itself a background lane); null if none. */
  readonly parent: T | null;
  /** Set when the thread lives in another Space: the Space a click switches to. */
  readonly spaceId: string | null;
}

/**
 * An approval (a subagent's included), else input: a question, plan or other request, or a run its
 * provider blocked (isBlockedUnseen).
 */
export function actionNeededKind(
  thread: ActionNeededThread,
  rules: BlockedThreadRules,
): ActionNeededKind | null {
  if (!isWaitingOnUser(thread)) return isBlockedUnseen(thread, rules) ? "input" : null;
  return thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval"
    ? "approval"
    : "input";
}

function updatedMs(thread: ActionNeededThread): number {
  const ms = Date.parse(thread.updatedAt);
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

/**
 * Background and delegated threads waiting on the user that the sidebar does not show right
 * now: under a collapsed parent, a closed tile drawer or another Space. Approvals
 * first, then questions and plans, newest first in each. The open thread is never listed.
 */
export function buildActionNeeded<T extends ActionNeededThread>(input: {
  readonly threads: readonly T[];
  /** Tasks delegated from a listed thread, which upstream lists nowhere. */
  readonly unlistedChildKeys: ReadonlySet<string>;
  /** Thread rows, nested children and grid tiles the sidebar shows right now. */
  readonly visibleKeys: ReadonlySet<string>;
  readonly routeThreadKey: string | null;
  readonly now: string;
  readonly localLastVisitedAt: BlockedThreadRules["localLastVisitedAt"];
  readonly placementOverrides?: ThreadPlacementOverrides;
  /** Same-environment launched lanes' launchers. */
  readonly launcherEdges?: LauncherEdges;
  /** Null when Spaces are off. */
  readonly spaces: {
    readonly shownSpaceId: string;
    readonly spaceIdsByThreadKey: ReadonlyMap<string, ReadonlyArray<string>>;
  } | null;
}): ReadonlyArray<ActionNeededRow<T>> {
  const isBackground = (thread: T) =>
    input.unlistedChildKeys.has(sidebarThreadKey(thread)) ||
    isBackgroundBotThread(thread, input.placementOverrides, input.launcherEdges);
  let index: LineageIndex<T> | null = null;
  const rows: Array<ActionNeededRow<T>> = [];
  for (const thread of input.threads) {
    const key = sidebarThreadKey(thread);
    if (key === input.routeThreadKey || input.visibleKeys.has(key)) continue;
    const kind = actionNeededKind(thread, input);
    if (
      kind === null ||
      thread.deletedAt !== null ||
      !isLiveThread(thread, input.now) ||
      !isBackground(thread)
    ) {
      continue;
    }
    const lineage = (index ??= indexLineageThreads(input.threads));
    const ancestors = lineageAncestorKeys(thread, lineage, input.launcherEdges);
    const parentKey =
      ancestors.find((ancestor) => !isBackground(lineage.get(ancestor)!)) ?? ancestors[0] ?? null;
    const parent = parentKey === null ? null : (lineage.get(parentKey) ?? null);
    rows.push({
      key,
      thread,
      kind,
      parent,
      spaceId: input.spaces === null ? null : otherSpaceId(key, parentKey, input.spaces),
    });
  }
  return rows.toSorted(
    (a, b) =>
      (a.kind === b.kind ? 0 : a.kind === "approval" ? -1 : 1) ||
      updatedMs(b.thread) - updatedMs(a.thread) ||
      a.key.localeCompare(b.key),
  );
}

/**
 * Null when the shown Space lists the thread; else the Space to switch to: its parent's, so the
 * child shows under it, or else the thread's own.
 */
function otherSpaceId(
  key: string,
  parentKey: string | null,
  spaces: {
    readonly shownSpaceId: string;
    readonly spaceIdsByThreadKey: ReadonlyMap<string, ReadonlyArray<string>>;
  },
): string | null {
  const own = spaces.spaceIdsByThreadKey.get(key) ?? [];
  if (own.length === 0 || own.includes(spaces.shownSpaceId)) return null;
  const parents = parentKey === null ? [] : (spaces.spaceIdsByThreadKey.get(parentKey) ?? []);
  return parents.find((id) => own.includes(id)) ?? own[0]!;
}
