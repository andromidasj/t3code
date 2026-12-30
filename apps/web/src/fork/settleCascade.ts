import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { readThreadShells } from "~/state/entities";

import { readForkSettings, type ForkSettings, type ThreadPlacementOverrides } from "./forkSettings";
import { isBackgroundBotThread, sidebarThreadKey } from "./sidebarHierarchy";
import {
  indexLineageThreads,
  isDelegatedTaskThread,
  isForkListedLineage,
  lineageAncestorKeys,
  type LauncherEdges,
} from "./sidebarLineage";
import { threadsInboxSpaces } from "./threadsInboxMode";
import { launchersThatRead } from "./threadsReadByUser.logic";
import { readForkLauncherEdges } from "./useLaunchedLanes";

/**
 * A lane that nests under its parent and follows it when the parent settles: a bot's lane or a
 * `delegate_task` task the user never wrote in, did not pin and did not move to the main list.
 */
function followsParent(
  thread: EnvironmentThreadShell,
  placementOverrides: ThreadPlacementOverrides,
  launcherEdges: LauncherEdges | undefined,
): boolean {
  if (thread.group != null || thread.pinnedAt != null || thread.deletedAt !== null) return false;
  if (!isForkListedLineage(thread)) return false;
  if (thread.latestUserAuthoredMessageAt != null) return false;
  if (isBackgroundBotThread(thread, placementOverrides, launcherEdges)) return true;
  return isDelegatedTaskThread(thread) && placementOverrides[sidebarThreadKey(thread)] !== "main";
}

interface FollowsParentOptions {
  readonly placementOverrides: ThreadPlacementOverrides;
  readonly now: string;
  /** Same-environment launched lanes' launchers, which make a root-workspace lane a lane. */
  readonly launcherEdges?: LauncherEdges;
}

/** The lane still follows its parent when the parent settles; see `followsParent`. */
export function followsSettledParent(
  thread: EnvironmentThreadShell,
  options: FollowsParentOptions,
): boolean {
  return (
    !effectiveSnoozed(thread, { now: options.now }) &&
    followsParent(thread, options.placementOverrides, options.launcherEdges)
  );
}

/**
 * The background lanes under `rootKey`, at any depth, that are not settled or archived yet.
 * The walk passes only through background lanes, so a child the user kept (pinned, snoozed, wrote
 * in or moved to the main list) keeps its own lanes too.
 */
export function backgroundDescendants<T extends EnvironmentThreadShell>(
  rootKey: string,
  threads: readonly T[],
  options: FollowsParentOptions,
): T[] {
  const index = indexLineageThreads(threads);
  const follows = (thread: T) => followsSettledParent(thread, options);
  return threads.filter((thread) => {
    if (thread.settledOverride === "settled" || thread.archivedAt !== null) return false;
    if (!follows(thread)) return false;
    const ancestors = lineageAncestorKeys(thread, index, options.launcherEdges);
    const rootAt = ancestors.indexOf(rootKey);
    return rootAt >= 0 && ancestors.slice(0, rootAt).every((key) => follows(index.get(key)!));
  });
}

/** The launchers whose settling takes their lanes along, as the user's Spaces work. */
export const settlingLauncherEdges = (
  edges: LauncherEdges,
  threads: readonly EnvironmentThreadShell[],
  settings: ForkSettings,
): LauncherEdges =>
  threadsInboxSpaces(settings).length > 0 ? launchersThatRead(edges, threads) : edges;

/** What settling `target` settles along with it; none while nesting is off. */
export function readSettleCascade(target: ScopedThreadRef): readonly EnvironmentThreadShell[] {
  const settings = readForkSettings();
  const { sidebarHierarchyEnabled, threadPlacementOverrides } = settings;
  if (!sidebarHierarchyEnabled) return [];
  const threads = readThreadShells();
  return backgroundDescendants(scopedThreadKey(target), threads, {
    placementOverrides: threadPlacementOverrides,
    launcherEdges: settlingLauncherEdges(readForkLauncherEdges(threads), threads, settings),
    now: new Date().toISOString(),
  });
}

/**
 * For each lane of `rootKey`'s cascade, the lanes between it and the root. A marked lane waits on
 * them: if one of them stops following, the lanes under it stay put too.
 */
export function cascadeVia(
  rootKey: string,
  lanes: readonly EnvironmentThreadShell[],
  threads: readonly EnvironmentThreadShell[],
  launcherEdges?: LauncherEdges,
): ReadonlyMap<string, readonly string[]> {
  const index = indexLineageThreads(threads);
  return new Map(
    lanes.map((lane) => {
      const ancestors = lineageAncestorKeys(lane, index, launcherEdges);
      const rootAt = ancestors.indexOf(rootKey);
      return [sidebarThreadKey(lane), rootAt < 0 ? [] : ancestors.slice(0, rootAt).toReversed()];
    }),
  );
}

export function readSettleCascadeVia(
  root: ScopedThreadRef,
  lanes: readonly EnvironmentThreadShell[],
): ReadonlyMap<string, readonly string[]> {
  const threads = readThreadShells();
  return cascadeVia(scopedThreadKey(root), lanes, threads, readForkLauncherEdges(threads));
}
