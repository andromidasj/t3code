import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveListedAncestorThreadRef } from "@t3tools/client-runtime/state/threads";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import type { LocalApi } from "@t3tools/contracts/ipc";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";

import {
  completeSidebarRouteReveal,
  type SidebarRouteReveal,
} from "~/components/sidebar/routeReveal";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { useNowMinute } from "~/hooks/useNowMinute";
import { readLocalApi } from "~/localApi";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { useQuietThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { useThreadSelectionStore } from "~/threadSelectionStore";
import { useUiStateStore } from "~/uiStateStore";

import {
  addForkSpace,
  readForkSettings,
  updateForkSettings,
  useForkSettings,
} from "./forkSettings";
import { readSpaceLastThreads, writeSpaceLastThreads } from "./spaceLastThreads";
import {
  deleteSpace,
  pruneSpaceLastThreads,
  rememberSpaceThread,
  resolveSpaceNewThreadProjectRef,
  resolveSpaceReturnThread,
  resolveSpaces,
  restoreSpace,
  setActiveSpace,
  type SidebarSpace,
  type SidebarSpacesState,
} from "./spaces.logic";
import type { LauncherEdges } from "./sidebarLineage";
import { buildSpacesView, type SpacesView } from "./spacesView.logic";
import {
  sharedWorkLaunchers,
  useForkLauncherSenders,
  useUnresolvedLaneKeys,
} from "./useLaunchedLanes";
import { useOpenAsks, useThreadReads } from "./threadAskStore";
import { toastDeleted } from "./toastDeleted";
import { useThreadRuns } from "./useSpaceWorkflows";
import { useThreadsReadByUser } from "./useThreadsReadByUser";

export type SpacesThread = EnvironmentThreadShell;
export type SpacesGroup = SidebarProjectSnapshot;
export type ForkSpacesView = SpacesView<SpacesGroup>;

const PROJECT_FILTER_MENU_ID = "filter-by-project";

// The route each sidebar last followed. Keyed by the reveal AppSidebarLayout owns, so a Settings
// remount does not read as a new route and pull the sidebar back to the open thread's Space.
const followedRouteKeys = new WeakMap<SidebarRouteReveal, string>();
// Target of an in-flight Space switch navigation, so the old route doesn't snap back before commit.
const pendingRouteKeys = new WeakMap<SidebarRouteReveal, string>();
export interface ForkSidebarSpaces {
  /** The shown Space's project keys, for the sidebar's project scope. */
  readonly scopeKeys: ReadonlyArray<string>;
  readonly view: ForkSpacesView;
  readonly routeThreadKey: string | null;
  readonly state: SidebarSpacesState;
  readonly save: (next: SidebarSpacesState) => void;
  readonly switchTo: (id: string) => void;
  /** Where a swiped pager last rested, its chat maybe still to open; null when no swipe is on. */
  readonly restingId: string | null;
  /** A swipe brings `id` into view: the page shows it, and nothing else changes yet. */
  readonly peek: (id: string) => void;
  /** The pager rests on `id`; true when that Space is still to be opened (openResting). */
  readonly rest: (id: string) => boolean;
  /**
   * Switches to `id`, the Space the pager rests on, its chat included. While the app is busy that
   * rest may not have rendered yet, and `restingId` is still the Space before it.
   */
  readonly openResting: (id: string) => void;
  readonly addSpace: () => void;
  /** Deletes a Space, with a toast that offers Undo. */
  readonly deleteSpace: (space: SidebarSpace) => void;
  readonly editorOpen: boolean;
  readonly setEditorOpen: (open: boolean) => void;
  /** The thread menu without its project filter: the Space is that. */
  readonly threadMenu: (api: LocalApi) => Pick<LocalApi["contextMenu"], "show">;
  /** Starts the toolbar's new thread in the Space's projects; false leaves it to upstream. */
  readonly newThread: (input: {
    readonly event: ReactMouseEvent | undefined;
    readonly viewed: Pick<ScopedProjectRef, "environmentId" | "projectId"> | null | undefined;
    readonly onProjectRef: (ref: ScopedProjectRef) => void;
    readonly onGroup: (group: SpacesGroup) => void;
  }) => boolean;
}

/** The sidebar the Space tint paints behind, whose page a switch slides in. */
export const SPACE_FRAME_ATTRIBUTE = "data-fork-space-frame";
const spaceFrame = () =>
  document.querySelector(`[${SPACE_FRAME_ATTRIBUTE}]`)?.parentElement ?? null;

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Slides the Space's header and list in from the side it came from after commit. */
function playSpaceSlide(frame: HTMLElement | null, direction: -1 | 1): void {
  if (frame === null || prefersReducedMotion()) return;
  for (const element of frame.querySelectorAll<HTMLElement>("[data-fork-space-slide]")) {
    for (const animation of element.getAnimations()) animation.cancel();
    element.style.transition = "";
    element.style.transform = "";
    element.animate(
      [
        { transform: `translateX(${direction * 22}px)`, opacity: 0.45 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
  }
}

export function useSidebarSpaces(input: {
  readonly groups: ReadonlyArray<SpacesGroup>;
  /** Same-environment launched lanes' launchers, whose Spaces list them too. */
  readonly launcherEdges: LauncherEdges;
  readonly routeThreadRef: ScopedThreadRef | null;
  readonly routeDraftProject: Pick<ScopedProjectRef, "environmentId" | "projectId"> | null;
  readonly routeReveal: SidebarRouteReveal;
}): ForkSidebarSpaces {
  const gt = useGT();
  const navigate = useNavigate();
  const router = useRouter();
  const settings = useForkSettings();
  const threads = useQuietThreadShells();
  const launcherSenders = useForkLauncherSenders();
  // `YYYY-MM-DDTHH:mm` in UTC; badges only need snooze wakes to the minute.
  const nowMinute = useNowMinute();
  const localLastVisitedAt = useUiStateStore((store) => store.threadLastVisitedAtById);
  const clearSelection = useThreadSelectionStore((store) => store.clearSelection);
  const [editorOpen, setEditorOpen] = useState(false);
  // A swipe's page, ahead of the stored Space: what it shows, and where the pager last rested.
  // It is over once another Space is stored or another thread opens, whoever did that.
  const [storedSwipe, setSwipe] = useState<{
    readonly from: string;
    readonly route: string | null;
    readonly href: string;
    readonly shown: string;
    readonly resting: string;
  } | null>(null);
  const pendingSlideRef = useRef<{ readonly targetId: string; readonly direction: -1 | 1 } | null>(
    null,
  );
  const { routeReveal } = input;
  const unresolvedLanes = useUnresolvedLaneKeys(threads, `${nowMinute}:00.000Z`);
  const state: SidebarSpacesState = {
    spaces: settings.spaces,
    defaultSpaceId: settings.defaultSpaceId,
    activeSpaceId: settings.activeSpaceId,
  };
  const storedSpaceId = resolveSpaces(state).activeSpace.id;
  const routeThreadKey =
    input.routeThreadRef === null
      ? null
      : scopedThreadKey(resolveListedAncestorThreadRef(input.routeThreadRef, threads));
  const swipe =
    storedSwipe?.from === storedSpaceId && storedSwipe.route === routeThreadKey
      ? storedSwipe
      : null;
  if (storedSwipe !== null && swipe === null) setSwipe(null);
  const asks = useOpenAsks();
  const readByUser = useThreadsReadByUser(threads);
  const runs = useThreadRuns();
  const reads = useThreadReads();
  const connected = useConnectedEnvironmentIds();
  const view = buildSpacesView({
    state: withShownSpace(state, swipe?.shown),
    groups: input.groups,
    threads,
    routeThreadKey,
    routeChanged:
      routeThreadKey !== null &&
      followedRouteKeys.get(routeReveal) !== routeThreadKey &&
      pendingRouteKeys.get(routeReveal) !== routeThreadKey,
    routeDraftProject: input.routeDraftProject,
    launcherEdges: input.launcherEdges,
    workLaunchers: sharedWorkLaunchers(threads, launcherSenders),
    unresolvedLanes,
    now: `${nowMinute}:00.000Z`,
    localLastVisitedAt,
    asks,
    readByUser,
    outsideWork: { runs, reads, connected },
  });
  const { shownSpace, routeSpaceId, routeOwnerKnown } = view;
  const shownSpaceId = shownSpace.id;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows a route that opened a thread in another Space into this Mac's stored Space, once per route
  useEffect(() => {
    if (routeThreadKey === null) return;
    // A thread whose project has not loaded yet is followed once it has.
    if (!routeOwnerKnown) return;
    if (pendingRouteKeys.get(routeReveal) === routeThreadKey) {
      pendingRouteKeys.delete(routeReveal);
      followedRouteKeys.set(routeReveal, routeThreadKey);
      return;
    }
    if (followedRouteKeys.get(routeReveal) !== routeThreadKey) {
      pendingRouteKeys.delete(routeReveal);
    }
    followedRouteKeys.set(routeReveal, routeThreadKey);
    if (routeSpaceId !== null) {
      const next = setActiveSpace(readSpacesState(), routeSpaceId);
      updateForkSettings({
        spaces: next.spaces,
        defaultSpaceId: next.defaultSpaceId,
        activeSpaceId: next.activeSpaceId,
      });
    }
  }, [routeOwnerKnown, routeReveal, routeSpaceId, routeThreadKey]);

  const swiping = swipe !== null;
  const routeInShownSpace =
    routeThreadKey !== null &&
    (view.spaceIdsByThreadKey.get(routeThreadKey) ?? []).includes(shownSpaceId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records the open thread as the shown Space's last one, which a later switch back to that Space reopens
  useEffect(() => {
    if (!routeInShownSpace || routeThreadKey === null || swiping) return;
    const last = readSpaceLastThreads();
    writeSpaceLastThreads(rememberSpaceThread(last, shownSpaceId, routeThreadKey), last);
  }, [routeInShownSpace, routeThreadKey, shownSpaceId, swiping]);

  const spaceIdsKey = view.resolved.spaces.map((space) => space.id).join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- forgets the last thread of a deleted Space
  useEffect(() => {
    const last = readSpaceLastThreads();
    writeSpaceLastThreads(pruneSpaceLastThreads(last, spaceIdsKey.split("\n")), last);
  }, [spaceIdsKey]);

  const save = (next: SidebarSpacesState) =>
    updateForkSettings({
      spaces: next.spaces,
      defaultSpaceId: next.defaultSpaceId,
      activeSpaceId: next.activeSpaceId,
    });
  // The stored Space, or the one the route just moved to, which is stored next.
  const activeSpaceId = routeSpaceId ?? storedSpaceId;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates the freshly committed Space DOM and resets scroll after a Space switch
  useLayoutEffect(() => {
    const pending = pendingSlideRef.current;
    if (pending === null || pending.targetId !== shownSpaceId) return;
    pendingSlideRef.current = null;
    const frame = spaceFrame();
    frame?.querySelector("[data-slot=scroll-area-viewport]")?.scrollTo({ top: 0 });
    playSpaceSlide(frame, pending.direction);
  }, [shownSpaceId]);

  const switchTo = (id: string, swiped = false) => {
    setSwipe(null);
    const { spaces } = view.resolved;
    const from = spaces.findIndex((space) => space.id === activeSpaceId);
    const to = spaces.findIndex((space) => space.id === id);
    if (to < 0 || to === from) return;
    const returnKey = resolveSpaceReturnThread({
      last: readSpaceLastThreads(),
      spaceId: id,
      currentThreadKey: routeThreadKey,
      spaceIdsByThreadKey: view.spaceIdsByThreadKey,
      // A settled one left open comes back too.
      isLive: (key) =>
        threads.some(
          (thread) =>
            thread.deletedAt === null &&
            thread.archivedAt === null &&
            scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) === key,
        ),
    });
    const returnRef = returnKey === null ? null : parseScopedThreadKey(returnKey);
    // The open chat stays unless the Space has a thread to return to, and the sidebar must not
    // snap back to the Space of the chat it leaves before the async navigation commits.
    completeSidebarRouteReveal(routeReveal);
    if (routeThreadKey !== null) followedRouteKeys.set(routeReveal, routeThreadKey);
    if (returnRef !== null && returnKey !== null) pendingRouteKeys.set(routeReveal, returnKey);
    else pendingRouteKeys.delete(routeReveal);
    clearSelection();
    // A swipe already brought the page in.
    pendingSlideRef.current =
      swiped || id === shownSpaceId ? null : { targetId: id, direction: to > from ? 1 : -1 };
    save(setActiveSpace(state, id));
    if (returnRef === null) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: returnRef.environmentId, threadId: returnRef.threadId },
    });
  };
  const setSwiped = (shown: string, resting: string) =>
    setSwipe({
      from: activeSpaceId,
      route: routeThreadKey,
      href: swipe?.href ?? router.state.location.href,
      shown,
      resting,
    });
  const peek = (id: string) => setSwiped(id, swipe?.resting ?? activeSpaceId);
  const rest = (id: string) => {
    if (id === activeSpaceId) setSwipe(null);
    else setSwiped(id, id);
    return id !== activeSpaceId;
  };
  const addSpace = () => {
    completeSidebarRouteReveal(routeReveal);
    if (routeThreadKey !== null) followedRouteKeys.set(routeReveal, routeThreadKey);
    clearSelection();
    // Skip the slide when immediately opening the editor so its popover anchors cleanly to •••.
    pendingSlideRef.current = null;
    addForkSpace(gt`New Space`);
    setEditorOpen(true);
  };
  const removeSpace = (space: SidebarSpace) => {
    const lastThreads = readSpaceLastThreads();
    save(deleteSpace(state, space.id));
    toastDeleted({
      title: gt`Deleted the ${{ space: space.name }} Space`,
      undoLabel: gt`Undo`,
      undo: () => {
        // Deleting the shown Space recorded its open thread as the default Space's last one, so
        // that goes back too, unless a thread was opened there since.
        const last = readSpaceLastThreads();
        const undone = Object.entries(lastThreads).filter(
          ([spaceId]) => spaceId === space.id || last[spaceId] === routeThreadKey,
        );
        writeSpaceLastThreads({ ...last, ...Object.fromEntries(undone) }, last);
        save(restoreSpace(readSpacesState(), state, space.id));
      },
    });
  };
  return {
    scopeKeys: (view.projects.groupsBySpace.get(shownSpaceId) ?? []).map(
      (group) => group.projectKey,
    ),
    view,
    routeThreadKey,
    state,
    save,
    switchTo: (id) => switchTo(id),
    restingId: swipe?.resting ?? null,
    peek,
    rest,
    openResting: (id) => {
      if (swipe === null) return;
      if (swipe.href === router.state.location.href) return switchTo(id, true);
      // A new thread or page opened meanwhile: the Space changes under it, and it stays.
      setSwipe(null);
      save(setActiveSpace(state, id));
    },
    addSpace,
    deleteSpace: removeSpace,
    editorOpen,
    setEditorOpen,
    threadMenu: (api) => ({
      show: (items, position, source, options) =>
        api.contextMenu.show(
          items.filter((item) => item.id !== PROJECT_FILTER_MENU_ID),
          position,
          source,
          options,
        ),
    }),
    newThread: ({ event, viewed, onProjectRef, onGroup }) => {
      if (event?.shiftKey) return false;
      const groups = view.projects.groupsBySpace.get(shownSpaceId) ?? [];
      const ref = resolveSpaceNewThreadProjectRef(groups, viewed);
      if (ref !== null) {
        onProjectRef(ref);
        return true;
      }
      const api = readLocalApi();
      if (groups.length < 2 || !api) return false;
      const bounds = event?.currentTarget.getBoundingClientRect();
      void (async () => {
        let clicked: string | null;
        try {
          clicked = await api.contextMenu.show(
            [
              {
                id: "header",
                label: gt`New thread in ${{ space: shownSpace.name }}`,
                header: true,
              },
              ...groups.map((group) => ({ id: group.projectKey, label: group.displayName })),
            ],
            bounds === undefined ? undefined : { x: bounds.left, y: bounds.bottom + 4 },
            event === undefined ? "keyboard" : contextMenuSourceOf(event),
          );
        } catch {
          return;
        }
        const group = groups.find((candidate) => candidate.projectKey === clicked);
        if (group !== undefined) onGroup(group);
      })();
      return true;
    },
  };
}

const withShownSpace = (
  state: SidebarSpacesState,
  shownId: string | undefined,
): SidebarSpacesState => (shownId === undefined ? state : { ...state, activeSpaceId: shownId });

function readSpacesState(): SidebarSpacesState {
  const { spaces, defaultSpaceId, activeSpaceId } = readForkSettings();
  return { spaces, defaultSpaceId, activeSpaceId };
}
