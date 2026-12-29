import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

import type {
  SidebarFilterPreset,
  ThreadPlacement,
  ThreadPlacementOverrides,
} from "./forkSettings";
import { putBack } from "./undoDelete.logic";

export type SidebarHierarchyThread = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "id"
  | "projectId"
  | "title"
  | "latestUserAuthoredMessageAt"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "hasActionableProposedPlan"
  | "pendingSubagentRequest"
  | "latestRun"
  | "delegatedFrom"
  | "lineage"
  | "workflowRun"
  | "worktreePath"
> &
  Partial<
    Pick<
      EnvironmentThreadShell,
      | "pendingBackgroundTasks"
      | "createdAt"
      | "unsettledAt"
      | "activeOrderKey"
      | "group"
      | "pinnedAt"
    >
  > & {
    readonly source: { readonly createdBy: string };
  };

export function sidebarThreadKey(thread: Pick<SidebarHierarchyThread, "environmentId" | "id">) {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

/** A title a bot opened for the user: it starts with 👉. */
function isPointedAtUser(thread: Pick<SidebarHierarchyThread, "title">): boolean {
  return thread.title.trim().startsWith("👉");
}

/** An approval, question, plan or subagent request is waiting on the user. */
export function isWaitingOnUser(thread: SidebarHierarchyThread): boolean {
  return (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.hasActionableProposedPlan ||
    thread.pendingSubagentRequest != null
  );
}

/** A bot started it and the user never wrote in it. */
function isBotOpened(thread: SidebarHierarchyThread): boolean {
  return thread.source.createdBy !== "user" && thread.latestUserAuthoredMessageAt == null;
}

const SCHEDULED_JOBS_TITLE = /·\s*scheduled jobs\b/i;

/** A desk's scheduled-jobs thread (`<desk> · scheduled jobs`). */
function isScheduledJobsThread(thread: Pick<SidebarHierarchyThread, "title">): boolean {
  return SCHEDULED_JOBS_TITLE.test(thread.title);
}

/**
 * Lanes known to have a launcher: same-environment `t3_thread_launch` lanes whose first message
 * names the thread that launched them (`LauncherEdges` from `launchedLanes.ts` qualifies). The
 * shells carry nothing else that marks a lane launched into the project root as a lane.
 */
export type LaunchedLaneKeys = Pick<ReadonlySet<string>, "has">;

/**
 * Work a bot runs out of the user's sight: a delegated or subagent lane, a workflow step, an
 * agent's worktree, a lane another thread launched, or a desk's scheduled-jobs thread
 * (`Chief · scheduled jobs`).
 */
function isBackgroundLane(
  thread: SidebarHierarchyThread,
  launchedLanes?: LaunchedLaneKeys,
): boolean {
  return (
    thread.delegatedFrom != null ||
    thread.lineage.parentThreadId != null ||
    thread.lineage.relationshipToParent === "subagent" ||
    thread.workflowRun != null ||
    thread.worktreePath != null ||
    isScheduledJobsThread(thread) ||
    launchedLanes?.has(sidebarThreadKey(thread)) === true
  );
}

/**
 * A bot's background lane the user never wrote in, which nests under the thread that spawned it.
 * A 👉 title stays in the list. A per-thread placement override (right-click: Move to main
 * sidebar / Nest under parent) beats the lane rule.
 */
export function isBackgroundBotThread(
  thread: SidebarHierarchyThread,
  placementOverrides?: ThreadPlacementOverrides,
  launchedLanes?: LaunchedLaneKeys,
): boolean {
  if (thread.group != null) return false;
  const override = placementOverrides?.[sidebarThreadKey(thread)];
  if (override !== undefined) return override === "background";
  return isBotOpened(thread) && !isPointedAtUser(thread) && isBackgroundLane(thread, launchedLanes);
}

/**
 * Inbox mode's rule for the sidebar's Threads: a thread a bot started that the user never wrote in
 * or pinned leaves it for Running, whoever launched it and wherever it runs, unless its title
 * starts with 👉. The placement override (right-click: Move to main sidebar / Move to Running)
 * beats the rule.
 */
export function isInboxLane(
  thread: SidebarHierarchyThread,
  placementOverrides?: ThreadPlacementOverrides,
): boolean {
  if (thread.pinnedAt != null) return false;
  const override = placementOverrides?.[sidebarThreadKey(thread)];
  if (override !== undefined) return override === "background";
  return isBotOpened(thread) && !isPointedAtUser(thread);
}

/** Something above the thread is known to have started it: its lineage, a delegation or a launch. */
function hasOwner(thread: SidebarHierarchyThread, launchedLanes?: LaunchedLaneKeys): boolean {
  const { parentThreadId, relationshipToParent } = thread.lineage;
  // A fork the user made is work of their own.
  if (parentThreadId != null) {
    return relationshipToParent !== "fork" || thread.source.createdBy !== "user";
  }
  return thread.delegatedFrom != null || launchedLanes?.has(sidebarThreadKey(thread)) === true;
}

/**
 * Workstreams' rule for the sidebar's Threads: a thread that another one started nests under it,
 * even once the user wrote in it, and an agent's thread nothing is known to have started leaves
 * the list. A pin, a 👉 title and Move to main sidebar keep its own row.
 */
export function isWorkstreamLane(
  thread: SidebarHierarchyThread,
  placementOverrides?: ThreadPlacementOverrides,
  launchedLanes?: LaunchedLaneKeys,
): boolean {
  if (thread.pinnedAt != null || thread.group != null) return false;
  const override = placementOverrides?.[sidebarThreadKey(thread)];
  if (override !== undefined) return override === "background";
  return !isPointedAtUser(thread) && (isBotOpened(thread) || hasOwner(thread, launchedLanes));
}

/** Something waits on the user, the title points at them (👉) or the last run failed. */
function needsAttention(thread: SidebarHierarchyThread): boolean {
  return (
    isWaitingOnUser(thread) || isPointedAtUser(thread) || thread.latestRun?.status === "failed"
  );
}

/** Where the thread lands without an override, by Inbox mode's rule when `inboxMode`. */
function autoThreadPlacement(
  thread: SidebarHierarchyThread,
  launchedLanes: LaunchedLaneKeys | undefined,
  inboxMode: boolean,
): ThreadPlacement {
  const background = inboxMode
    ? isInboxLane(thread)
    : isBackgroundBotThread(thread, undefined, launchedLanes);
  return background ? "background" : "main";
}

/**
 * The overrides after the user moves `thread` to `target`. A move back to where the automatic
 * rule already puts the thread drops its entry, so the map holds only real exceptions.
 */
export function toggleThreadPlacementOverride(
  overrides: ThreadPlacementOverrides,
  thread: SidebarHierarchyThread,
  target: ThreadPlacement,
  launchedLanes?: LaunchedLaneKeys,
  inboxMode = false,
): ThreadPlacementOverrides {
  return withPlacementOverride(
    overrides,
    thread,
    target,
    autoThreadPlacement(thread, launchedLanes, inboxMode),
  );
}

/** toggleThreadPlacementOverride for a list whose own rule puts the thread at `automatic`. */
export function withPlacementOverride(
  overrides: ThreadPlacementOverrides,
  thread: SidebarHierarchyThread,
  target: ThreadPlacement,
  automatic: ThreadPlacement,
): ThreadPlacementOverrides {
  const key = sidebarThreadKey(thread);
  if (automatic === target) {
    if (!(key in overrides)) return overrides;
    const { [key]: _dropped, ...rest } = overrides;
    return rest;
  }
  return overrides[key] === target ? overrides : { ...overrides, [key]: target };
}

/**
 * Listed in the sidebar itself: everything but background lanes, so a report a bot opened on its
 * own (`Chief · inbox digest · Nov 26`) stays in view.
 */
export function isHumanThread(
  thread: SidebarHierarchyThread,
  placementOverrides?: ThreadPlacementOverrides,
  launchedLanes?: LaunchedLaneKeys,
): boolean {
  return !isBackgroundBotThread(thread, placementOverrides, launchedLanes);
}

/**
 * What needs the user: waiting on the user, opened for them (👉), its last run failed,
 * or a report a bot opened outside its lanes that the user has not answered or marked ✅ done.
 * A thread nested under its parent by hand is no longer such a report.
 */
export function threadNeedsMe(
  thread: SidebarHierarchyThread,
  placementOverrides?: ThreadPlacementOverrides,
  launchedLanes?: LaunchedLaneKeys,
): boolean {
  return (
    needsAttention(thread) ||
    (isBotOpened(thread) &&
      !isBackgroundLane(thread, launchedLanes) &&
      !thread.title.trim().startsWith("✅") &&
      placementOverrides?.[sidebarThreadKey(thread)] !== "background")
  );
}

const RUNNING_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

/**
 * The thread's run is still open: queued, starting, running or waiting on another thread, or
 * its turn ended but background work it waits on holds it (an awaited command, a subagent).
 * The shell reports that last state as a completed run, and the agent tools as `waiting`.
 * A run whose provider turn ended (`turnEnded`) stays open until the server settles it.
 */
export function isThreadRunning(thread: SidebarHierarchyThread): boolean {
  const run = thread.latestRun;
  if (run != null && RUNNING_RUN_STATUSES.has(run.status)) return true;
  return (
    run?.status !== "failed" && backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? [])
  );
}

export interface SidebarPartitionLists<T> {
  readonly pinnedThreads: readonly T[];
  readonly activeThreads: readonly T[];
  readonly workingThreads: readonly T[];
  readonly snoozedThreads: readonly T[];
  readonly settledThreads: readonly T[];
  /** What the sidebar's search covers. */
  readonly searchableThreads?: readonly T[];
}

/** What keeps a background child in sight under its parent. */
export type ActiveChildStatus = "approval" | "input" | "failed" | "working";

/** A parent's background children that are not settled or snoozed. */
export interface NestedChildThreads<T> {
  readonly parentKey: string;
  /** The parent itself, which its key cannot be split back into safely. */
  readonly parentRef: ScopedThreadRef;
  /** Under a row of the list (a dimmed one when the parent is hidden), or a grid tile. */
  readonly placement: "row" | "tile";
  /** Running, waiting on the user or failed: approvals first, then input, failures, running. */
  readonly threads: readonly T[];
  /** Done and waiting to be settled, behind the "N finished" toggle; newest first. */
  readonly finished: readonly T[];
  /** The most urgent active child's status, which the parent's toggle shows; null when none. */
  readonly status: ActiveChildStatus | null;
}

/**
 * A parent the list does not show (settled, snoozed, out of scope or archived) with a background
 * child running, waiting on the user or failed (snoozed: waiting or failed): a dimmed row in the
 * active list that holds its children.
 */
export interface HiddenParentRow<T> {
  readonly key: string;
  readonly parent: T;
  /** The active row it sits above, by its children's newest activity; null: after the last. */
  readonly beforeKey: string | null;
}

export interface SidebarHierarchyView<T> {
  /** False when the hierarchy is off and the sidebar is upstream's. */
  readonly enabled: boolean;
  /** Background children nested under a parent, which have no row; search still finds them. */
  readonly hiddenThreads: readonly T[];
  /** Background children by the parent they nest under. */
  readonly nestedByParentKey: ReadonlyMap<string, NestedChildThreads<T>>;
  /** Dimmed rows for hidden parents, in list order. */
  readonly hiddenParents: readonly HiddenParentRow<T>[];
  /**
   * Tasks delegated from a listed thread, which upstream lists nowhere and the fork nests under
   * their parent. Their placement cannot be overridden.
   */
  readonly unlistedChildKeys: ReadonlySet<string>;
}

const NO_KEYS: ReadonlySet<string> = new Set();
const NO_NESTED: ReadonlyMap<string, never> = new Map<string, never>();

export function disabledSidebarHierarchy<T>(): SidebarHierarchyView<T> {
  return {
    enabled: false,
    hiddenThreads: [],
    nestedByParentKey: NO_NESTED,
    hiddenParents: [],
    unlistedChildKeys: NO_KEYS,
  };
}

// Saved project views.

/** A click that adds or removes a project in the project menu instead of picking only it. */
export function isProjectScopeMultiSelectClick(event: {
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
}): boolean {
  return event.shiftKey || event.metaKey || event.ctrlKey;
}

export function sameProjectKeys(
  left: ReadonlyArray<string>,
  right: ReadonlyArray<string>,
): boolean {
  const a = new Set(left);
  const b = new Set(right);
  return a.size === b.size && [...a].every((key) => b.has(key));
}

export function findSidebarFilterPreset(
  presets: ReadonlyArray<SidebarFilterPreset>,
  projectKeys: ReadonlyArray<string>,
): SidebarFilterPreset | null {
  if (projectKeys.length === 0) return null;
  return presets.find((preset) => sameProjectKeys(preset.projectKeys, projectKeys)) ?? null;
}

/** Saves the scope as a view; a set already saved is renamed instead of saved twice. */
export function addSidebarFilterPreset(
  presets: ReadonlyArray<SidebarFilterPreset>,
  input: { readonly name: string; readonly projectKeys: ReadonlyArray<string> },
  makeId: () => string,
): ReadonlyArray<SidebarFilterPreset> {
  const name = input.name.trim();
  const projectKeys = [...new Set(input.projectKeys)];
  if (name === "" || projectKeys.length === 0) return presets;
  const existing = findSidebarFilterPreset(presets, projectKeys);
  if (existing !== null) return renameSidebarFilterPreset(presets, existing.id, name);
  return [...presets, { id: makeId(), name, projectKeys }];
}

export function removeSidebarFilterPreset(
  presets: ReadonlyArray<SidebarFilterPreset>,
  id: string,
): ReadonlyArray<SidebarFilterPreset> {
  return presets.filter((preset) => preset.id !== id);
}

/** Undoes removing `id` from `before`; a view saved since for the same projects gives way to it. */
export function restoreSidebarFilterPreset(
  presets: ReadonlyArray<SidebarFilterPreset>,
  before: ReadonlyArray<SidebarFilterPreset>,
  id: string,
): ReadonlyArray<SidebarFilterPreset> {
  const preset = before.find((entry) => entry.id === id);
  if (preset === undefined || presets.some((entry) => entry.id === id)) return presets;
  const others = presets.filter((entry) => !sameProjectKeys(entry.projectKeys, preset.projectKeys));
  return putBack(others, before, preset);
}

export function renameSidebarFilterPreset(
  presets: ReadonlyArray<SidebarFilterPreset>,
  id: string,
  name: string,
): ReadonlyArray<SidebarFilterPreset> {
  const trimmed = name.trim();
  if (trimmed === "") return presets;
  return presets.map((preset) => (preset.id === id ? { ...preset, name: trimmed } : preset));
}

/** Clicking a view's chip: the view's projects, or every project when it is already on. */
export function toggledPresetScope(
  preset: SidebarFilterPreset,
  projectKeys: ReadonlyArray<string>,
): ReadonlyArray<string> {
  return sameProjectKeys(preset.projectKeys, projectKeys) ? [] : preset.projectKeys;
}
