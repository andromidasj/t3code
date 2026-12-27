import {
  resolveThreadWorkingStartedAt,
  threadRuntimeIsActive,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { isBlockedUnseen, type BlockedThreadRules } from "./blockedThread.logic";
import { boardProjectKey, resolveBoardUrgency } from "./board.logic";
import { isBackgroundBotThread, isThreadRunning, sidebarThreadKey } from "./sidebarHierarchy";
import { indexLineageThreads, lineageAncestorKeys, type LauncherEdges } from "./sidebarLineage";

export const activityStates = [
  "needs",
  "running",
  "waiting",
  "failed",
  "stopped",
  "finished",
] as const;
type ActivityState = (typeof activityStates)[number];

function timestamp(value: string | null | undefined) {
  const ms = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : null;
}

function activity(thread: EnvironmentThreadShell, since: number, rules: BlockedThreadRules) {
  const run = thread.latestRun;
  const active = threadRuntimeIsActive(thread.runtime) || isThreadRunning(thread);
  const needs = resolveBoardUrgency(thread) !== null || isBlockedUnseen(thread, rules);
  const completed = timestamp(run?.completedAt);
  if (!active && !needs && (completed === null || completed < since)) return null;

  let state: ActivityState;
  if (needs) state = "needs";
  else if (active) {
    state =
      thread.blockedOnThreadWait ||
      thread.runtime?.status === "waiting" ||
      run?.status === "waiting" ||
      run?.status === "queued" ||
      run?.status === "completed"
        ? "waiting"
        : "running";
  } else if (run?.status === "completed") state = "finished";
  else if (run?.status === "failed") state = "failed";
  else state = "stopped";

  // A pending decision can outlive its run. The shell has no history of state changes.
  const activeStart = active ? resolveThreadWorkingStartedAt(thread) : null;
  const start = timestamp(activeStart ?? (active || completed !== null ? run?.startedAt : null));
  return {
    thread,
    key: sidebarThreadKey(thread),
    state,
    start,
    end: activeStart === null ? completed : null,
    last:
      timestamp(thread.pendingUserInputAt) ??
      completed ??
      start ??
      timestamp(thread.updatedAt) ??
      0,
  };
}

export type ActivityRow = NonNullable<ReturnType<typeof activity>>;

function byActivity(a: ActivityRow, b: ActivityRow) {
  return activityStates.indexOf(a.state) - activityStates.indexOf(b.state) || b.last - a.last;
}

function isWorker(thread: EnvironmentThreadShell, launchers: LauncherEdges) {
  return (
    thread.delegatedFrom != null ||
    thread.lineage.relationshipToParent === "subagent" ||
    launchers.has(sidebarThreadKey(thread)) ||
    isBackgroundBotThread(thread)
  );
}

export function homeThreadGroups(
  threads: readonly EnvironmentThreadShell[],
  connectedIds: readonly EnvironmentId[],
  since: number,
  launchers: LauncherEdges,
  rules: BlockedThreadRules,
) {
  const connected = new Set(connectedIds);
  const index = indexLineageThreads(
    threads.filter(
      (thread) =>
        connected.has(thread.environmentId) &&
        thread.deletedAt === null &&
        thread.archivedAt === null &&
        !thread.lineage.sideChat &&
        !thread.lineage.workflowStep,
    ),
  );
  const groups = new Map<string, ActivityRow[]>();
  for (const thread of index.values()) {
    const row = activity(thread, since, rules);
    if (!row) continue;
    const ancestors = isWorker(thread, launchers)
      ? lineageAncestorKeys(thread, index, launchers)
      : [];
    const key =
      ancestors.find((id) => !isWorker(index.get(id)!, launchers)) ?? ancestors.at(-1) ?? row.key;
    const rows = groups.get(key) ?? [];
    rows.push(row);
    groups.set(key, rows);
  }
  return Array.from(groups, ([key, rows]) => {
    const parent = index.get(key)!;
    rows.sort(byActivity);
    return {
      key,
      parent,
      project: boardProjectKey(parent.environmentId, parent.projectId),
      grouped: rows.length > 1 || rows[0]!.key !== key,
      rows,
    };
  }).sort((a, b) => byActivity(a.rows[0]!, b.rows[0]!));
}
