import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";

import { resolveThreadLastVisitedAt } from "~/components/Sidebar.logic";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";

import { isLiveThread } from "./liveThreads.logic";
import { leavesNothingToDo, mergeWork, type OutsideWork } from "./outsideWork.logic";
import { isInboxLane, isThreadRunning, sidebarThreadKey } from "./sidebarHierarchy";
import {
  indexLineageThreads,
  isForkListedLineage,
  lineageProjectKey,
  lineageProjectKeys,
  lineageRootThread,
  type LauncherEdges,
  type LineageIndex,
} from "./sidebarLineage";
import {
  resolveSpaces,
  spaceIdForProject,
  type ResolvedSpaces,
  type SidebarSpace,
  type SidebarSpacesState,
} from "./spaces.logic";
import type { ThreadRuns } from "./spaceWorkflows.logic";
import { sharedResult } from "./sharedResult";
import { threadState, type ThreadReads } from "./threadAskCache";
import type { ThreadAsk } from "./threadAsks.logic";
import { threadNeed, type ThreadNeed, type ThreadNeeds } from "./threadsInbox.logic";
import {
  defaultCheckBy,
  markedWaits,
  pullRequestWaits,
  threadWaits,
  withoutWatches,
  type ThreadWaits,
} from "./threadWaits.logic";

export type SpacesThread = EnvironmentThreadShell;
export type SpacesGroup = Pick<
  SidebarProjectSnapshot,
  "projectKey" | "displayName" | "archived" | "memberProjectRefs"
>;

const refKey = (ref: Pick<ScopedProjectRef, "environmentId" | "projectId">) =>
  `${ref.environmentId}:${ref.projectId}`;

export interface SpaceProjectIndex<G extends SpacesGroup> {
  /** Open project groups by Space, in the project menu's order. */
  readonly groupsBySpace: ReadonlyMap<string, ReadonlyArray<G>>;
  readonly spaceByRefKey: ReadonlyMap<string, string>;
  /** The same for archived projects, which leave the pickers but keep their threads. */
  readonly archivedSpaceByRefKey: ReadonlyMap<string, string>;
}

function indexSpaceProjects<G extends SpacesGroup>(
  resolved: ResolvedSpaces,
  groups: ReadonlyArray<G>,
): SpaceProjectIndex<G> {
  const groupsBySpace = new Map<string, G[]>(resolved.spaces.map((space) => [space.id, []]));
  const spaceByRefKey = new Map<string, string>();
  const archivedSpaceByRefKey = new Map<string, string>();
  for (const group of groups) {
    const spaceId = spaceIdForProject(resolved, group.projectKey);
    if (!group.archived) groupsBySpace.get(spaceId)!.push(group);
    const byRefKey = group.archived ? archivedSpaceByRefKey : spaceByRefKey;
    for (const ref of group.memberProjectRefs) byRefKey.set(refKey(ref), spaceId);
  }
  return { groupsBySpace, spaceByRefKey, archivedSpaceByRefKey };
}

/**
 * The Spaces that list a thread: its own project's first, then those of the threads it was
 * delegated or spawned from, so a coding lane stays with the bot that started it.
 */
function threadSpaceIds<T extends SpacesThread>(
  thread: T,
  lineage: LineageIndex<T>,
  spaceByRefKey: ReadonlyMap<string, string>,
  launchers: LauncherEdges | undefined,
): ReadonlyArray<string> {
  const ids: string[] = [];
  for (const projectKey of lineageProjectKeys(thread, lineage, launchers)) {
    const spaceId = spaceByRefKey.get(projectKey);
    if (spaceId !== undefined && !ids.includes(spaceId)) ids.push(spaceId);
  }
  return ids;
}

export interface SpaceStats {
  readonly projectCount: number;
  readonly needsCount: number;
}

export interface SpacesView<G extends SpacesGroup> {
  readonly resolved: ResolvedSpaces;
  /** The Space the sidebar shows this render: the active one, or the one a new route opened in. */
  readonly shownSpace: SidebarSpace;
  /** Set when the route just opened a thread the shown Space does not list. */
  readonly routeSpaceId: string | null;
  /** The open thread or draft has a project in some Space. */
  readonly routeOwnerKnown: boolean;
  readonly projects: SpaceProjectIndex<G>;
  readonly stats: ReadonlyMap<string, SpaceStats>;
  /** The Spaces each loaded thread lists in. */
  readonly spaceIdsByThreadKey: ReadonlyMap<string, ReadonlyArray<string>>;
  /** What needs the user in the shown Space. */
  readonly inbox: SpaceThreadsInbox;
}

export interface SpaceThreadsInbox {
  /** Threads this Space lists for their archived project, as no open one places them. */
  readonly archivedProjectKeys: ReadonlySet<string>;
  /** Every thread that needs the user, whatever its Space. */
  readonly needs: ThreadNeeds;
  /** Lanes this Space's list otherwise leaves out, that need the user or are open. */
  readonly laneKeys: ReadonlySet<string>;
  /** Threads that wait for work of theirs that goes on by itself. */
  readonly waitingKeys: ReadonlySet<string>;
  /** What the threads with nothing else to do wait for outside the app. */
  readonly waits: ReadonlyMap<string, ThreadWaits>;
  /** Bots' threads that list as the user's own: no other thread reads them (threadsReadByUser). */
  readonly readByUser: ReadonlySet<string>;
}

/** What tells which threads wait for their work. */
export interface OutsideWorkSources {
  readonly runs: ReadonlyMap<string, ThreadRuns>;
  readonly reads: ThreadReads;
  readonly connected: readonly EnvironmentId[];
}

// An equal answer is the earlier one, so rows whose wait didn't change stay as they are.
const sharedWaits = sharedResult((waits: ReadonlyMap<string, ThreadWaits>) => waits);

/**
 * The threads the user has nothing to do in. `ownWork`: they wait for their workflow runs, or the
 * lanes they launched while those work on a message of theirs. `waits`: for someone or something
 * outside the app. One whose asks may have changed since they were read stays listed; so does one
 * whose machine is away, but for a wait, which goes on all the same.
 */
function waitingThreads<T extends SpacesThread>(
  { runs, reads, connected }: OutsideWorkSources,
  lineage: LineageIndex<T>,
  launchers: LauncherEdges | undefined,
  needs: ThreadNeeds,
  lastVisitedAt: (key: string, thread: T) => string | undefined,
  now: string,
): { readonly ownWork: ReadonlySet<string>; readonly waits: ReadonlyMap<string, ThreadWaits> } {
  const asks = (key: string) => {
    const kind = needs.get(key)?.kind;
    return kind === "approval" || kind === "input" || kind === "ask";
  };
  const askingRuns = new Set<string>();
  for (const [key, { workflowRun }] of lineage) {
    if (workflowRun != null && asks(key)) askingRuns.add(workflowRun.runId);
  }
  const works = new Map<string, OutsideWork[]>();
  const add = (key: string, work: OutsideWork) => works.set(key, [...(works.get(key) ?? []), work]);
  for (const [key, work] of runs) {
    const waiting = work.waiting || [...work.runIds].some((id) => askingRuns.has(id));
    add(key, { ...work, waiting });
  }
  const lanes = new Map<string, T[]>();
  for (const [laneKey, launcherKey] of launchers ?? []) {
    const lane = lineage.get(laneKey);
    const launcher = lineage.get(launcherKey);
    if (lane === undefined || launcher === undefined) continue;
    const moving = isThreadRunning(withoutWatches(lane));
    // At work for anyone else, it no longer tells how the launcher's own task ended.
    const taken = moving && reads.get(laneKey)?.worksFor !== launcher.id;
    // Once the user wrote in it, it is theirs too, and only the launcher's own message holds that.
    if (lane.latestUserAuthoredMessageAt != null && (!moving || taken)) continue;
    lanes.set(launcherKey, [...(lanes.get(launcherKey) ?? []), lane]);
    add(launcherKey, {
      moving,
      waiting: taken || asks(laneKey),
      endedAt: moving ? 0 : Date.parse(lane.latestRun?.completedAt ?? "") || 0,
    });
  }
  const ownWork = new Set<string>();
  const waits = new Map<string, ThreadWaits>();
  for (const [key, thread] of lineage) {
    const read = reads.get(key);
    if (needs.has(key) || read?.state !== threadState(thread)) continue;
    const work = mergeWork(works.get(key) ?? []);
    if (!leavesNothingToDo(thread, lastVisitedAt(key, thread), work, now)) continue;
    if (work.moving) {
      if (connected.includes(thread.environmentId)) ownWork.add(key);
      continue;
    }
    if (thread.remoteWorking === true || isThreadRunning(withoutWatches(thread))) continue;
    const repliedAt = Date.parse(thread.latestRun?.completedAt ?? "");
    // The pull requests its lanes watch too; one that both watch is one wait.
    const watched = [thread, ...(lanes.get(key) ?? [])]
      .toReversed()
      .flatMap((watcher) => pullRequestWaits(watcher, repliedAt));
    const found = threadWaits(
      [
        ...markedWaits(read.waits),
        ...new Map(watched.map((wait) => [wait.id, wait])).values(),
        ...(runs.get(key)?.waits ?? []).map((wait) => ({
          ...wait,
          checkBy: defaultCheckBy(wait.since),
        })),
      ],
      now,
    );
    if (found !== null) waits.set(key, found);
  }
  return { ownWork, waits: sharedWaits(waits) };
}

const NOTHING_WAITS = { ownWork: new Set<string>(), waits: new Map<string, ThreadWaits>() };

const NO_ASKS: readonly ThreadAsk[] = [];

export function buildSpacesView<T extends SpacesThread, G extends SpacesGroup>(input: {
  readonly state: SidebarSpacesState;
  readonly groups: ReadonlyArray<G>;
  readonly threads: ReadonlyArray<T>;
  readonly routeThreadKey: string | null;
  /** True on the render a route opens a thread; a Space switch never sets it. */
  readonly routeChanged: boolean;
  /** The open draft's project, for a route with no thread yet. */
  readonly routeDraftProject: Pick<ScopedProjectRef, "environmentId" | "projectId"> | null;
  readonly now: string;
  readonly localLastVisitedAt: Readonly<Record<string, string>>;
  /** Same-environment launched lanes' launchers, whose Spaces list them and what they ask. */
  readonly launcherEdges?: LauncherEdges;
  /** Every launched thread's launcher, to tell whose work goes on; else `launcherEdges`. */
  readonly workLaunchers?: LauncherEdges;
  /** Launched lanes whose launcher is being looked up, whose requests no Space lists meanwhile. */
  readonly unresolvedLanes?: ReadonlySet<string>;
  /** The threads' open asks. */
  readonly asks?: ReadonlyMap<string, readonly ThreadAsk[]>;
  readonly readByUser?: ReadonlySet<string>;
  readonly outsideWork?: OutsideWorkSources;
}): SpacesView<G> {
  const resolved = resolveSpaces(input.state);
  const projects = indexSpaceProjects(resolved, input.groups);
  const lineage = indexLineageThreads(input.threads);
  const readByUser = input.readByUser ?? new Set<string>();
  const spaceIdsByThreadKey = new Map<string, ReadonlyArray<string>>();
  const shownByWork = new Set<string>();
  const placedByArchived = new Set<string>();
  for (const [key, thread] of lineage) {
    const idsBy = (launchers: LauncherEdges | undefined) =>
      threadSpaceIds(thread, lineage, projects.spaceByRefKey, launchers);
    const own = idsBy(input.launcherEdges);
    // A lane the user grouped, pinned or wrote in has no launcher here. When its own project is in
    // no Space, the Space of the thread it works for is the one that can show its asks.
    const byWork =
      own.length === 0 && (isInboxLane(thread) || input.asks?.has(key) === true)
        ? idsBy(input.workLaunchers)
        : [];
    const placed = [...own, ...byWork];
    if (byWork.length > 0) shownByWork.add(key);
    if (placed.length === 0) {
      const { archivedSpaceByRefKey } = projects;
      placed.push(...threadSpaceIds(thread, lineage, archivedSpaceByRefKey, input.launcherEdges));
      placedByArchived.add(key);
    }
    spaceIdsByThreadKey.set(key, placed);
  }

  const routeOwners =
    input.routeThreadKey === null
      ? []
      : (spaceIdsByThreadKey.get(input.routeThreadKey) ??
        (input.routeDraftProject === null
          ? []
          : [projects.spaceByRefKey.get(refKey(input.routeDraftProject))].filter(
              (id): id is string => id !== undefined,
            )));
  const routeSpaceId =
    input.routeChanged && routeOwners.length > 0 && !routeOwners.includes(resolved.activeSpace.id)
      ? routeOwners[0]!
      : null;
  const shownSpace =
    resolved.spaces.find((space) => space.id === routeSpaceId) ?? resolved.activeSpace;

  const lastVisitedAt = (key: string, thread: T) =>
    resolveThreadLastVisitedAt(thread.lastVisitedAt, input.localLastVisitedAt[key]);
  const needs = new Map<string, ThreadNeed>();
  const laneKeys = new Set<string>();
  const needsBySpace = new Map<string, number>();
  for (const [key, thread] of lineage) {
    // Its parent's row and panel show what a side chat waits for.
    if (thread.lineage.sideChat === true) continue;
    const lane = !isForkListedLineage(thread) || isInboxLane(thread, readByUser);
    const need = threadNeed({
      thread,
      asks: input.asks?.get(key) ?? NO_ASKS,
      lastVisitedAt: lastVisitedAt(key, thread),
      lane,
      readByUser: readByUser.has(key),
      now: input.now,
    });
    const openLane = lane && key === input.routeThreadKey && isLiveThread(thread, input.now);
    if (need === null && !openLane) continue;
    if (need !== null) needs.set(key, need);
    const ofRoot = lane || need?.kind === "approval" || need?.kind === "input";
    const own = spaceIdsByThreadKey.get(key) ?? [];
    let spaceIds = own;
    if (ofRoot) {
      const root = lineageRootThread(thread, lineage, input.launcherEdges);
      const rootSpace = projects.spaceByRefKey.get(lineageProjectKey(root));
      // A launched lane whose launcher is being looked up would show in its own project's Space
      // meanwhile. A root in no Space can't show its bot's lane, so the lane's own Space does.
      if (input.unresolvedLanes?.has(sidebarThreadKey(root)) === true) spaceIds = [];
      else if (rootSpace !== undefined) spaceIds = [rootSpace];
    }
    if ((lane || shownByWork.has(key)) && spaceIds.includes(shownSpace.id)) laneKeys.add(key);
    if (need === null) continue;
    for (const id of spaceIds) needsBySpace.set(id, (needsBySpace.get(id) ?? 0) + 1);
  }
  const stats = new Map<string, SpaceStats>(
    resolved.spaces.map((space) => [
      space.id,
      {
        projectCount: projects.groupsBySpace.get(space.id)?.length ?? 0,
        needsCount: needsBySpace.get(space.id) ?? 0,
      },
    ]),
  );

  const { ownWork, waits } =
    input.outsideWork === undefined
      ? NOTHING_WAITS
      : waitingThreads(
          input.outsideWork,
          lineage,
          input.workLaunchers ?? input.launcherEdges,
          needs,
          lastVisitedAt,
          input.now,
        );
  return {
    resolved,
    shownSpace,
    routeSpaceId,
    routeOwnerKnown: routeOwners.length > 0,
    projects,
    stats,
    spaceIdsByThreadKey,
    inbox: {
      archivedProjectKeys: new Set(
        [...placedByArchived].filter((key) =>
          spaceIdsByThreadKey.get(key)!.includes(shownSpace.id),
        ),
      ),
      needs,
      laneKeys,
      readByUser,
      waitingKeys: ownWork,
      waits,
    },
  };
}

/** The active Space's projects, for pages outside the sidebar that follow it. */
export interface SpaceScope {
  readonly space: SidebarSpace;
  /** `environmentId:projectId` of every project in the Space. */
  readonly projectKeys: ReadonlySet<string>;
  /** True for the default Space, which also holds projects no Space lists. */
  readonly isDefault: boolean;
}

/** Null with a single Space, where there is nothing to narrow. */
export function resolveSpaceScope<G extends SpacesGroup>(
  state: SidebarSpacesState,
  groups: ReadonlyArray<G>,
): SpaceScope | null {
  const resolved = resolveSpaces(state);
  if (resolved.spaces.length < 2) return null;
  const space = resolved.activeSpace;
  const { spaceByRefKey } = indexSpaceProjects(resolved, groups);
  return {
    space,
    projectKeys: new Set([...spaceByRefKey].flatMap(([key, id]) => (id === space.id ? [key] : []))),
    isDefault: space.id === resolved.defaultSpace.id,
  };
}
