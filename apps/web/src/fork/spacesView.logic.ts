import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";

import { resolveThreadLastVisitedAt } from "~/components/Sidebar.logic";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";

import type { ThreadPlacementOverrides } from "./forkSettings";
import { inboxThreadRequest } from "./inbox.logic";
import { isLiveThread } from "./liveThreads.logic";
import { mergeWork, waitsForItsWork, type OutsideWork } from "./outsideWork.logic";
import {
  isHumanThread,
  isInboxLane,
  isThreadRunning,
  isWaitingOnUser,
  sidebarThreadKey,
  threadNeedsMe,
  threadsInboxPlacements,
} from "./sidebarHierarchy";
import { hasSpentMark } from "./spentUserActions";
import {
  indexLineageThreads,
  isForkListedLineage,
  lineageAncestorKeys,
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
import { threadState, type ThreadReads } from "./threadAskCache";
import type { ThreadAsk } from "./threadAsks.logic";
import { threadNeed, type ThreadNeed, type ThreadNeeds } from "./threadsInbox.logic";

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
  readonly groupByRefKey: ReadonlyMap<string, G>;
}

/** `environmentId:projectId` of every open project in the Space, as boardForSpace matches them. */
export function spaceProjectKeys(
  projects: Pick<SpaceProjectIndex<SpacesGroup>, "spaceByRefKey">,
  spaceId: string,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const [key, owner] of projects.spaceByRefKey) if (owner === spaceId) keys.add(key);
  return keys;
}

function indexSpaceProjects<G extends SpacesGroup>(
  resolved: ResolvedSpaces,
  groups: ReadonlyArray<G>,
): SpaceProjectIndex<G> {
  const groupsBySpace = new Map<string, G[]>(resolved.spaces.map((space) => [space.id, []]));
  const spaceByRefKey = new Map<string, string>();
  const groupByRefKey = new Map<string, G>();
  for (const group of groups) {
    if (group.archived) continue;
    const spaceId = spaceIdForProject(resolved, group.projectKey);
    groupsBySpace.get(spaceId)!.push(group);
    for (const ref of group.memberProjectRefs) {
      spaceByRefKey.set(refKey(ref), spaceId);
      groupByRefKey.set(refKey(ref), group);
    }
  }
  return { groupsBySpace, spaceByRefKey, groupByRefKey };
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

/**
 * The Space a thread's pending request belongs to: its root thread's project's, which a lane's
 * own project doesn't change. None while its root is a launched lane whose launcher is being looked
 * up (`unresolved`), which would put it in the lane's own project's Space meanwhile.
 */
function requestSpaceId<T extends SpacesThread>(
  thread: T,
  lineage: LineageIndex<T>,
  spaceByRefKey: ReadonlyMap<string, string>,
  launchers: LauncherEdges | undefined,
  unresolved: ReadonlySet<string> | undefined,
): string | undefined {
  const root = lineageRootThread(thread, lineage, launchers);
  if (unresolved?.has(sidebarThreadKey(root))) {
    return undefined;
  }
  return spaceByRefKey.get(lineageProjectKey(root));
}

export type SpaceTileStatus = "needs" | "working" | "idle";

export interface SpaceGridTile<T extends SpacesThread, G extends SpacesGroup> {
  readonly key: string;
  readonly thread: T;
  /** The thread's own project; null when it is archived or not loaded. */
  readonly group: G | null;
  readonly label: string;
  readonly defaultLabel: string;
  /** Rolls up the lanes delegated or spawned from it. */
  readonly status: SpaceTileStatus;
  readonly unread: boolean;
  readonly selected: boolean;
}

export interface SpaceStats {
  readonly projectCount: number;
  readonly needsCount: number;
  readonly unreadCount: number;
}

export interface SpacesView<T extends SpacesThread, G extends SpacesGroup> {
  readonly resolved: ResolvedSpaces;
  /** The Space the sidebar shows this render: the active one, or the one a new route opened in. */
  readonly shownSpace: SidebarSpace;
  /** Set when the route just opened a thread the shown Space does not list. */
  readonly routeSpaceId: string | null;
  /** The open thread or draft has a project in some Space. */
  readonly routeOwnerKnown: boolean;
  readonly projects: SpaceProjectIndex<G>;
  /** The shown Space's tiles, in pin order; under Needs me, only those waiting on the user. */
  readonly tiles: ReadonlyArray<SpaceGridTile<T, G>>;
  /** Every thread the shown Space's grid holds, which the list below leaves out. */
  readonly gridThreadKeys: ReadonlySet<string>;
  readonly stats: ReadonlyMap<string, SpaceStats>;
  /** The Spaces each loaded thread lists in. */
  readonly spaceIdsByThreadKey: ReadonlyMap<string, ReadonlyArray<string>>;
  /** What needs the user in the shown Space, when its threads are its inbox; else null. */
  readonly inbox: SpaceThreadsInbox | null;
}

export interface SpaceThreadsInbox {
  /** Every thread that needs the user, whatever its Space. */
  readonly needs: ThreadNeeds;
  /** Bots' lanes of this Space that need the user or are open, which its list otherwise leaves out. */
  readonly laneKeys: ReadonlySet<string>;
  /** Threads that wait for work of theirs that goes on by itself (waitsForItsWork). */
  readonly waitingKeys: ReadonlySet<string>;
}

/** What tells which threads wait for their work. */
export interface OutsideWorkSources {
  readonly runs: ReadonlyMap<string, ThreadRuns>;
  readonly reads: ThreadReads;
  readonly connected: readonly EnvironmentId[];
}

/**
 * The threads that wait for their work: their workflow runs, and the lanes they launched while
 * those work on a message of theirs. One whose machine is away, or whose asks may have changed
 * since they were read, stays listed.
 */
function threadsWaitingForWork<T extends SpacesThread>(
  { runs, reads, connected }: OutsideWorkSources,
  lineage: LineageIndex<T>,
  launchers: LauncherEdges | undefined,
  needs: ThreadNeeds,
  lastVisitedAt: (key: string, thread: T) => string | undefined,
  now: string,
): ReadonlySet<string> {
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
  for (const [laneKey, launcherKey] of launchers ?? []) {
    const lane = lineage.get(laneKey);
    const launcher = lineage.get(launcherKey);
    if (lane === undefined || launcher === undefined) continue;
    const moving = isThreadRunning(lane);
    // At work for anyone else, it no longer tells how the launcher's own task ended.
    const taken = moving && reads.get(laneKey)?.worksFor !== launcher.id;
    // Once the user wrote in it, it is theirs too, and only the launcher's own message holds that.
    if (lane.latestUserAuthoredMessageAt != null && (!moving || taken)) continue;
    add(launcherKey, {
      moving,
      waiting: taken || asks(laneKey),
      endedAt: moving ? 0 : Date.parse(lane.latestRun?.completedAt ?? "") || 0,
    });
  }
  const waiting = new Set<string>();
  for (const [key, work] of works) {
    const thread = lineage.get(key);
    if (
      thread !== undefined &&
      !needs.has(key) &&
      connected.includes(thread.environmentId) &&
      reads.get(key)?.state === threadState(thread) &&
      waitsForItsWork(thread, lastVisitedAt(key, thread), mergeWork(work), now)
    ) {
      waiting.add(key);
    }
  }
  return waiting;
}

const NO_ASKS: readonly ThreadAsk[] = [];

const TICKET_ID = /^[A-Z][A-Z0-9]+-\d+/u;

/** A short tile label from a thread title: a leading ticket id, else the title without its 👉. */
export function conciseThreadLabel(title: string): string {
  const cleaned = title.replace(/^\s*👉\s*/u, "").trim();
  return cleaned.match(TICKET_ID)?.[0] ?? cleaned;
}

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
  readonly placementOverrides?: ThreadPlacementOverrides;
  /** Inbox mode, where a bot's finished or failed lane is Running's, not the user's. */
  readonly inboxMode?: boolean;
  /** Same-environment launched lanes' launchers, as the sidebar nests them. */
  readonly launcherEdges?: LauncherEdges;
  /** The launchers a request's root follows, nested or not; else `launcherEdges`. */
  readonly requestLaunchers?: LauncherEdges;
  /** Every launched thread's launcher, to tell whose work goes on; else `requestLaunchers`. */
  readonly workLaunchers?: LauncherEdges;
  /** Launched lanes whose launcher is being looked up, whose requests no Space lists meanwhile. */
  readonly unresolvedLanes?: ReadonlySet<string>;
  /** The threads' open asks, for the Spaces whose threads are their inbox. */
  readonly asks?: ReadonlyMap<string, readonly ThreadAsk[]>;
  readonly outsideWork?: OutsideWorkSources;
}): SpacesView<T, G> {
  const resolved = resolveSpaces(input.state);
  const projects = indexSpaceProjects(resolved, input.groups);
  const lineage = indexLineageThreads(input.threads);
  const spaceIdsByThreadKey = new Map<string, ReadonlyArray<string>>();
  for (const [key, thread] of lineage) {
    spaceIdsByThreadKey.set(
      key,
      threadSpaceIds(thread, lineage, projects.spaceByRefKey, input.launcherEdges),
    );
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
  const isUnread = (thread: T) =>
    hasUnseenCompletion({
      ...thread,
      lastVisitedAt: lastVisitedAt(sidebarThreadKey(thread), thread),
    });
  const inboxSpaceIds = new Set(
    resolved.spaces.filter((space) => space.threadsInbox === true).map((space) => space.id),
  );
  const inboxNeeds = new Map<string, ThreadNeed>();
  const inboxLaneKeys = new Set<string>();
  const inboxCounts = new Map<string, number>();
  if (inboxSpaceIds.size > 0) {
    const launchers = input.requestLaunchers ?? input.launcherEdges;
    const placements = threadsInboxPlacements(input.placementOverrides);
    for (const [key, thread] of lineage) {
      // Its parent's row and panel show what a side chat waits for.
      if (thread.lineage.sideChat === true) continue;
      const lane = !isForkListedLineage(thread) || isInboxLane(thread, placements);
      const need = threadNeed({
        thread,
        asks: input.asks?.get(key) ?? NO_ASKS,
        lastVisitedAt: lastVisitedAt(key, thread),
        lane,
        now: input.now,
      });
      const openLane = lane && key === input.routeThreadKey && isLiveThread(thread, input.now);
      if (need === null && !openLane) continue;
      if (need !== null) inboxNeeds.set(key, need);
      const ofRoot = lane || need?.kind === "approval" || need?.kind === "input";
      const root = ofRoot
        ? requestSpaceId(thread, lineage, projects.spaceByRefKey, launchers, input.unresolvedLanes)
        : undefined;
      const resolving =
        ofRoot &&
        input.unresolvedLanes?.has(
          sidebarThreadKey(lineageRootThread(thread, lineage, launchers)),
        ) === true;
      const shownByRoot =
        root !== undefined && (need?.kind !== "ask" || inboxSpaceIds.has(root)) ? [root] : null;
      const own = spaceIdsByThreadKey.get(key) ?? [];
      // A root in no Space, or in one that doesn't read asks, can't show its bot's lane, so the
      // lane's own Space does.
      const spaceIds = !ofRoot
        ? own
        : resolving
          ? []
          : (shownByRoot ?? own.filter((id) => inboxSpaceIds.has(id)));
      if (lane && spaceIds.includes(shownSpace.id)) inboxLaneKeys.add(key);
      if (need === null) continue;
      for (const id of spaceIds) inboxCounts.set(id, (inboxCounts.get(id) ?? 0) + 1);
    }
  }
  const inboxShown = shownSpace.threadsInbox === true;
  const counts = new Map(resolved.spaces.map((space) => [space.id, { needs: 0, unread: 0 }]));
  const lanesNeedMe = new Set<string>();
  const lanesRunning = new Set<string>();
  for (const [key, thread] of lineage) {
    if (!isLiveThread(thread, input.now)) continue;
    const inboxLane = input.inboxMode === true && isInboxLane(thread, input.placementOverrides);
    // The sign-in a user wrote past ends only where threads are the inbox, whose count is above.
    const spentMark = hasSpentMark(thread);
    const needs = inboxLane
      ? isWaitingOnUser(thread)
      : threadNeedsMe(thread, input.placementOverrides, input.launcherEdges);
    const unread =
      !inboxLane &&
      isHumanThread(thread, input.placementOverrides, input.launcherEdges) &&
      isUnread(thread);
    // A request waits in its root thread's Space only, as its Needs you lists it.
    const requestSpace =
      spentMark || (needs && inboxThreadRequest(thread) !== null)
        ? requestSpaceId(
            thread,
            lineage,
            projects.spaceByRefKey,
            input.requestLaunchers ?? input.launcherEdges,
            input.unresolvedLanes,
          )
        : null;
    const spaceIds =
      requestSpace === null
        ? (spaceIdsByThreadKey.get(key) ?? [])
        : requestSpace === undefined
          ? []
          : [requestSpace];
    for (const spaceId of spaceIds) {
      const count = counts.get(spaceId)!;
      if (needs || spentMark) count.needs += 1;
      if (unread) count.unread += 1;
    }
    const running = isThreadRunning(thread);
    if (!needs && !running) continue;
    for (const ancestor of lineageAncestorKeys(thread, lineage, input.launcherEdges)) {
      if (needs) lanesNeedMe.add(ancestor);
      if (running) lanesRunning.add(ancestor);
    }
  }
  const stats = new Map<string, SpaceStats>(
    resolved.spaces.map((space) => {
      const count = counts.get(space.id)!;
      return [
        space.id,
        {
          projectCount: projects.groupsBySpace.get(space.id)?.length ?? 0,
          needsCount: inboxSpaceIds.has(space.id) ? (inboxCounts.get(space.id) ?? 0) : count.needs,
          unreadCount: count.unread,
        },
      ];
    }),
  );

  const gridThreads = shownSpace.gridThreadKeys.flatMap((key) => {
    const thread = lineage.get(key);
    return thread !== undefined &&
      thread.archivedAt === null &&
      (spaceIdsByThreadKey.get(key) ?? []).includes(shownSpace.id)
      ? [{ key, thread, group: projects.groupByRefKey.get(lineageProjectKey(thread)) ?? null }]
      : [];
  });
  const tilesPerGroup = new Map<string, number>();
  for (const { group } of gridThreads) {
    if (group !== null) {
      tilesPerGroup.set(group.projectKey, (tilesPerGroup.get(group.projectKey) ?? 0) + 1);
    }
  }
  const tiles = gridThreads.map(({ key, thread, group }): SpaceGridTile<T, G> => {
    const defaultLabel =
      group !== null && tilesPerGroup.get(group.projectKey) === 1
        ? group.displayName
        : conciseThreadLabel(thread.title);
    const need = inboxNeeds.get(key);
    const needs = inboxShown
      ? need !== undefined && need.kind !== "reply"
      : threadNeedsMe(thread, input.placementOverrides, input.launcherEdges) ||
        lanesNeedMe.has(key);
    const status: SpaceTileStatus = needs
      ? "needs"
      : isThreadRunning(thread) || lanesRunning.has(key)
        ? "working"
        : "idle";
    return {
      key,
      thread,
      group,
      label: shownSpace.gridLabels[key] ?? defaultLabel,
      defaultLabel,
      status,
      unread: isUnread(thread),
      selected: input.routeThreadKey === key,
    };
  });

  return {
    resolved,
    shownSpace,
    routeSpaceId,
    routeOwnerKnown: routeOwners.length > 0,
    projects,
    tiles,
    gridThreadKeys: new Set(gridThreads.map(({ key }) => key)),
    stats,
    spaceIdsByThreadKey,
    inbox: inboxShown
      ? {
          needs: inboxNeeds,
          laneKeys: inboxLaneKeys,
          waitingKeys:
            input.outsideWork === undefined
              ? new Set()
              : threadsWaitingForWork(
                  input.outsideWork,
                  lineage,
                  input.workLaunchers ?? input.requestLaunchers ?? input.launcherEdges,
                  inboxNeeds,
                  lastVisitedAt,
                  input.now,
                ),
        }
      : null,
  };
}

/** What the shown Space holds, for pages outside the sidebar that follow it. */
export interface SpaceScope {
  readonly space: SidebarSpace;
  /** Scoped keys of the loaded threads the Space lists, lanes included. */
  readonly threadKeys: ReadonlySet<string>;
  /** Scoped keys of the loaded threads whose root thread is the Space's, whose requests it lists. */
  readonly requestThreadKeys: ReadonlySet<string>;
  /** `environmentId:projectId` of every project in the Space. */
  readonly projectKeys: ReadonlySet<string>;
  /** True for the default Space, which also holds projects no Space lists. */
  readonly isDefault: boolean;
}

/**
 * The active Space's threads and projects, by the sidebar's own rule: a thread lists in its
 * project's Space and in those of the threads it was delegated, spawned or launched from. Null
 * with a single Space, where there is nothing to narrow.
 */
export function resolveSpaceScope<T extends SpacesThread, G extends SpacesGroup>(input: {
  readonly state: SidebarSpacesState;
  readonly groups: ReadonlyArray<G>;
  readonly threads: ReadonlyArray<T>;
  readonly launcherEdges?: LauncherEdges;
  /** The launchers a request's root follows, nested or not; else `launcherEdges`. */
  readonly requestLaunchers?: LauncherEdges;
  /** Launched lanes whose launcher is being looked up, whose requests no Space lists meanwhile. */
  readonly unresolvedLanes?: ReadonlySet<string>;
}): SpaceScope | null {
  const resolved = resolveSpaces(input.state);
  if (resolved.spaces.length < 2) return null;
  const space = resolved.activeSpace;
  const projects = indexSpaceProjects(resolved, input.groups);
  const lineage = indexLineageThreads(input.threads);
  const threadKeys = new Set<string>();
  const requestThreadKeys = new Set<string>();
  for (const [key, thread] of lineage) {
    if (
      threadSpaceIds(thread, lineage, projects.spaceByRefKey, input.launcherEdges).includes(
        space.id,
      )
    ) {
      threadKeys.add(key);
    }
    if (
      requestSpaceId(
        thread,
        lineage,
        projects.spaceByRefKey,
        input.requestLaunchers ?? input.launcherEdges,
        input.unresolvedLanes,
      ) === space.id
    ) {
      requestThreadKeys.add(key);
    }
  }
  return {
    space,
    threadKeys,
    requestThreadKeys,
    projectKeys: spaceProjectKeys(projects, space.id),
    isDefault: space.id === resolved.defaultSpace.id,
  };
}

/** The threads whose requests a Space lists (their root thread's Space), or all without a scope. */
export function filterSpaceRequestThreads<T extends SpacesThread>(
  scope: SpaceScope | null,
  threads: ReadonlyArray<T>,
): ReadonlyArray<T> {
  if (scope === null) return threads;
  return threads.filter((thread) =>
    scope.requestThreadKeys.has(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))),
  );
}

/** The threads a Space lists, or all of them without a scope. */
export function filterSpaceThreads<T extends SpacesThread>(
  scope: SpaceScope | null,
  threads: ReadonlyArray<T>,
): ReadonlyArray<T> {
  if (scope === null) return threads;
  return threads.filter((thread) =>
    scope.threadKeys.has(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))),
  );
}
