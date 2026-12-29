import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveListedAncestorThreadRef } from "@t3tools/client-runtime/state/threads";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuItem, ContextMenuSource, LocalApi } from "@t3tools/contracts/ipc";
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
import { useStableCallback } from "~/hooks/useStableCallback";
import { readLocalApi } from "~/localApi";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { useQuietThreadShells } from "~/state/entities";
import { useThreadSelectionStore } from "~/threadSelectionStore";
import { useUiStateStore } from "~/uiStateStore";

import { isLiveThread } from "./liveThreads.logic";
import {
  addForkSpace,
  readForkSettings,
  updateForkSettings,
  useForkSettings,
} from "./forkSettings";
import { useInboxUiStore } from "./inboxUiStore";
import {
  followSidebarPlace,
  isInboxMode,
  readActiveSpaceViewKey,
  readLastSidebarView,
  readSidebarViewRoute,
  recordSidebarPlace,
  routeOpensThread,
} from "./inboxView";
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
  setGridThread,
  type SidebarSpace,
  type SidebarSpacesState,
} from "./spaces.logic";
import type { LauncherEdges } from "./sidebarLineage";
import { buildSpacesView, type SpacesView } from "./spacesView.logic";
import { resolveLauncherEdges } from "./launchedLanes";
import { useForkLauncherSenders, useUnresolvedLaneKeys } from "./useLaunchedLanes";
import {
  withThreadPlacementItem,
  type ThreadPlacementMenuInput,
  type ThreadPlacementMenuId,
} from "./threadPlacementMenu";
import { type SidePanelMenuId, withSidePanelItem } from "./sidePanelLanes";
import { toastDeleted } from "./toastDeleted";

export type SpacesThread = EnvironmentThreadShell;
export type SpacesGroup = SidebarProjectSnapshot;
export type ForkSpacesView = SpacesView<SpacesThread, SpacesGroup>;

const GRID_MENU_ID = "fork-space-grid";
const PROJECT_FILTER_MENU_ID = "filter-by-project";

/** The thread menu's Pin to top grid entry, which the fork handles itself. */
export function isSpaceGridMenuId(value: string): value is typeof GRID_MENU_ID {
  return value === GRID_MENU_ID;
}

// The route each sidebar last followed. Keyed by the reveal AppSidebarLayout owns, so a Settings
// remount does not read as a new route and pull the sidebar back to the open thread's Space.
const followedRouteKeys = new WeakMap<SidebarRouteReveal, string>();
// Target of an in-flight Space switch navigation, so the old route doesn't snap back before commit.
const pendingRouteKeys = new WeakMap<SidebarRouteReveal, string>();
// A thread opened from outside the sidebar on purpose, which the shown Space keeps beside it.
const keptRouteKeys = new Set<string>();

/**
 * Opens `ref` next without the sidebar following it into its own Space: an Inbox ask shows
 * over the thread its answers go to, which may be another Space's, in the Space that lists it.
 */
export function keepSpaceForRoute(ref: ScopedThreadRef): void {
  keptRouteKeys.clear();
  keptRouteKeys.add(scopedThreadKey(ref));
}

export interface ForkSidebarSpaces {
  readonly enabled: boolean;
  /** The shown Space's project keys, for the sidebar's project scope; null when Spaces are off. */
  readonly scopeKeys: ReadonlyArray<string> | null;
  /** The shown Space's grid, which the list leaves out. */
  readonly gridThreadKeys: ReadonlySet<string>;
  readonly view: ForkSpacesView | null;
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
  /**
   * Shows `spaceId` and opens `ref` there, without the Space's last thread taking over and
   * without the route pulling the sidebar to another Space that also lists the thread.
   */
  readonly openThreadInSpace: (ref: ScopedThreadRef, spaceId: string) => void;
  readonly addSpace: () => void;
  /** Deletes a Space, with a toast that offers Undo. */
  readonly deleteSpace: (space: SidebarSpace) => void;
  readonly toggleGrid: (threadKey: string) => void;
  readonly editorOpen: boolean;
  readonly setEditorOpen: (open: boolean) => void;
  /**
   * The thread menu, with Move to main sidebar / Nest under parent and Pin to top grid added and
   * the project filter left out when Spaces are on, and Open in side panel first when
   * `sidePanel` offers it (a background lane a panel can show).
   */
  readonly threadMenu: (
    api: LocalApi,
    threadKey: string,
  ) => {
    readonly show: <T extends string>(
      items: readonly ContextMenuItem<T>[],
      position: { x: number; y: number },
      source: ContextMenuSource,
      placement: ThreadPlacementMenuInput,
      sidePanel?: boolean,
      options?: { minWidth: number },
    ) => Promise<T | typeof GRID_MENU_ID | ThreadPlacementMenuId | SidePanelMenuId | null>;
  };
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

/** Slides the Space's header, grid and list in from the side it came from after commit. */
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
  readonly launcherEdges?: LauncherEdges;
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
  const enabled = settings.spacesEnabled;
  const unresolvedLanes = useUnresolvedLaneKeys(
    enabled ? threads : NO_THREADS,
    `${nowMinute}:00.000Z`,
  );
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
  const routeKept =
    input.routeThreadRef !== null && keptRouteKeys.has(scopedThreadKey(input.routeThreadRef));
  // Inbox mode has no Pinned Grid: its threads list as any other, and its pins wait for it.
  const gridOn = !isInboxMode(settings);
  const view = enabled
    ? buildSpacesView({
        state: withShownSpace(gridOn ? state : withoutGrids(state), swipe?.shown),
        groups: input.groups,
        threads,
        routeThreadKey,
        routeChanged:
          routeThreadKey !== null &&
          followedRouteKeys.get(routeReveal) !== routeThreadKey &&
          pendingRouteKeys.get(routeReveal) !== routeThreadKey &&
          !routeKept,
        routeDraftProject: input.routeDraftProject,
        ...(input.launcherEdges ? { launcherEdges: input.launcherEdges } : {}),
        requestLaunchers: resolveLauncherEdges(threads, launcherSenders),
        unresolvedLanes,
        now: `${nowMinute}:00.000Z`,
        localLastVisitedAt,
        placementOverrides: settings.threadPlacementOverrides,
        inboxMode: isInboxMode(settings),
      })
    : null;
  const routeSpaceId = view?.routeSpaceId ?? null;
  const routeOwnerKnown = view?.routeOwnerKnown ?? false;
  const routeInGrid =
    routeThreadKey !== null && (view?.gridThreadKeys.has(routeThreadKey) ?? false);

  const followRoute = useStableCallback((spaceId: string) => {
    const from = readActiveSpaceViewKey();
    const next = setActiveSpace(readSpacesState(), spaceId);
    updateForkSettings({
      spaces: next.spaces,
      defaultSpaceId: next.defaultSpaceId,
      activeSpaceId: next.activeSpaceId,
    });
    if (input.routeThreadRef !== null) followSidebarPlace(router, from, input.routeThreadRef);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows a route that opened a thread in another Space into this Mac's stored Space, once per route, and settles the reveal of a thread the grid shows
  useEffect(() => {
    if (!enabled || routeThreadKey === null) return;
    if (routeInGrid) completeSidebarRouteReveal(routeReveal);
    // A thread whose project has not loaded yet is followed once it has.
    if (!routeOwnerKnown) return;
    if (pendingRouteKeys.get(routeReveal) === routeThreadKey || routeKept) {
      pendingRouteKeys.delete(routeReveal);
      followedRouteKeys.set(routeReveal, routeThreadKey);
      keptRouteKeys.clear();
      return;
    }
    if (followedRouteKeys.get(routeReveal) !== routeThreadKey) {
      pendingRouteKeys.delete(routeReveal);
    }
    followedRouteKeys.set(routeReveal, routeThreadKey);
    if (routeSpaceId !== null) followRoute(routeSpaceId);
  }, [
    enabled,
    followRoute,
    routeInGrid,
    routeKept,
    routeOwnerKnown,
    routeReveal,
    routeSpaceId,
    routeThreadKey,
  ]);

  const shownSpaceIdForRoute = view?.shownSpace.id ?? null;
  const swiping = swipe !== null;
  const routeInShownSpace =
    routeThreadKey !== null &&
    shownSpaceIdForRoute !== null &&
    (view?.spaceIdsByThreadKey.get(routeThreadKey) ?? []).includes(shownSpaceIdForRoute);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records the open thread as the shown Space's last one, which a later switch back to that Space reopens
  useEffect(() => {
    if (!enabled || !routeInShownSpace || routeThreadKey === null || shownSpaceIdForRoute === null)
      return;
    if (swiping) return;
    // The switched-to Space's own thread is still opening over this one.
    const opening = pendingRouteKeys.get(routeReveal);
    if (opening !== undefined && opening !== routeThreadKey) return;
    const last = readSpaceLastThreads();
    writeSpaceLastThreads(rememberSpaceThread(last, shownSpaceIdForRoute, routeThreadKey), last);
  }, [enabled, routeInShownSpace, routeReveal, routeThreadKey, shownSpaceIdForRoute, swiping]);

  const spaceIdsKey = view?.resolved.spaces.map((space) => space.id).join("\n") ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- forgets the last thread of a deleted Space
  useEffect(() => {
    if (spaceIdsKey === null) return;
    const last = readSpaceLastThreads();
    writeSpaceLastThreads(pruneSpaceLastThreads(last, spaceIdsKey.split("\n")), last);
  }, [spaceIdsKey]);

  const save = (next: SidebarSpacesState) =>
    updateForkSettings({
      spaces: next.spaces,
      defaultSpaceId: next.defaultSpaceId,
      activeSpaceId: next.activeSpaceId,
    });
  const shownSpace = view?.shownSpace ?? null;
  const shownSpaceId = shownSpace?.id ?? null;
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

  /**
   * The thread Threads was left on in `id`, itself or a lane under it, while the Space still lists
   * it. Settled since or not: only a thread that is gone leaves the Space without its place.
   */
  const leftThread = (id: string): ScopedThreadRef | null => {
    const key = readSidebarViewRoute(id).thread ?? null;
    if (key === null || !view?.spaceIdsByThreadKey.get(key)?.includes(id)) return null;
    const thread = threads.find(
      (entry) => scopedThreadKey(scopeThreadRef(entry.environmentId, entry.id)) === key,
    );
    return thread === undefined || thread.deletedAt !== null || thread.archivedAt !== null
      ? null
      : parseScopedThreadKey(key);
  };
  const switchTo = (id: string, swiped = false) => {
    setSwipe(null);
    if (view === null || shownSpace === null) return;
    const { spaces } = view.resolved;
    const from = spaces.findIndex((space) => space.id === activeSpaceId);
    const to = spaces.findIndex((space) => space.id === id);
    if (to < 0 || to === from) return;
    // A Space left on its Inbox comes back there: its sidebar opens the place once it shows.
    const inboxMode = isInboxMode(settings);
    const inboxReturn = inboxMode && readLastSidebarView(id) === "inbox";
    const left = inboxMode && !inboxReturn ? leftThread(id) : null;
    const lastKey =
      inboxReturn || left !== null
        ? null
        : resolveSpaceReturnThread({
            last: readSpaceLastThreads(),
            spaceId: id,
            // In Inbox mode what shows may be on its way out (routeOpensThread).
            currentThreadKey: inboxMode ? null : routeThreadKey,
            spaceIdsByThreadKey: view.spaceIdsByThreadKey,
            isLive: (key) => {
              const thread = threads.find(
                (entry) => scopedThreadKey(scopeThreadRef(entry.environmentId, entry.id)) === key,
              );
              return (
                thread !== undefined &&
                thread.deletedAt === null &&
                isLiveThread(thread, new Date().toISOString())
              );
            },
          });
    const found = left ?? (lastKey === null ? null : parseScopedThreadKey(lastKey));
    const returnRef =
      found === null || (inboxMode && routeOpensThread(router, found)) ? null : found;
    // The open chat stays unless the Space has a thread to return to, and the sidebar must not
    // snap back to the Space of the chat it leaves before the async navigation commits.
    completeSidebarRouteReveal(routeReveal);
    if (routeThreadKey !== null) followedRouteKeys.set(routeReveal, routeThreadKey);
    if (returnRef === null) pendingRouteKeys.delete(routeReveal);
    else {
      pendingRouteKeys.set(
        routeReveal,
        scopedThreadKey(resolveListedAncestorThreadRef(returnRef, threads)),
      );
    }
    clearSelection();
    // A swipe already brought the page in.
    pendingSlideRef.current =
      swiped || id === shownSpaceId ? null : { targetId: id, direction: to > from ? 1 : -1 };
    const threadReturn = returnRef === null ? null : { threadKey: scopedThreadKey(returnRef) };
    // Before the Space shows, so a page that is still up opens nothing for it. This also ends what
    // an earlier switch was still opening.
    useInboxUiStore.setState({
      spaceReturn: inboxReturn ? { spaceId: id, waitingFor: null } : null,
      threadReturn,
    });
    save(setActiveSpace(state, id));
    if (inboxReturn) return;
    if (returnRef !== null) {
      // Settles once this or a later navigation lands.
      void navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: returnRef.environmentId, threadId: returnRef.threadId },
      }).finally(() =>
        useInboxUiStore.setState((current) =>
          current.threadReturn === threadReturn ? { threadReturn: null } : current,
        ),
      );
    } else {
      // The route stays, so no route change records it as the new Space's place.
      recordSidebarPlace(router);
    }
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
  const openThreadInSpace = (ref: ScopedThreadRef, id: string) => {
    setSwipe(null);
    if (view === null || shownSpace === null) return;
    const { spaces } = view.resolved;
    const from = spaces.indexOf(shownSpace);
    const to = spaces.findIndex((space) => space.id === id);
    if (to < 0) return;
    const key = scopedThreadKey(resolveListedAncestorThreadRef(ref, threads));
    completeSidebarRouteReveal(routeReveal);
    useInboxUiStore.setState({ spaceReturn: null, threadReturn: null });
    if (routeThreadKey !== null) followedRouteKeys.set(routeReveal, routeThreadKey);
    pendingRouteKeys.set(routeReveal, key);
    clearSelection();
    if (id !== shownSpace.id) {
      pendingSlideRef.current = { targetId: id, direction: to > from ? 1 : -1 };
      save(setActiveSpace(state, id));
    }
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    });
  };
  const addSpace = () => {
    if (view === null) return;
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
  const toggleGrid = (threadKey: string) => {
    if (shownSpace === null) return;
    save(
      setGridThread(
        state,
        shownSpace.id,
        threadKey,
        !shownSpace.gridThreadKeys.includes(threadKey),
      ),
    );
  };

  return {
    enabled,
    scopeKeys:
      view === null || shownSpace === null
        ? null
        : (view.projects.groupsBySpace.get(shownSpace.id) ?? []).map((group) => group.projectKey),
    gridThreadKeys: view?.gridThreadKeys ?? NO_KEYS,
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
    openThreadInSpace,
    addSpace,
    deleteSpace: removeSpace,
    toggleGrid,
    editorOpen: enabled && editorOpen,
    setEditorOpen,
    threadMenu: (api, threadKey) => ({
      show: (baseItems, position, source, placement, sidePanel = false, options) => {
        const items = withSidePanelItem(
          withThreadPlacementItem(baseItems, placement, {
            toMain: gt`Move to main sidebar`,
            toBackground: gt`Nest under parent`,
            toRunning: gt`Move to Running`,
          }),
          sidePanel,
          gt`Open in side panel`,
        );
        if (shownSpace === null) return api.contextMenu.show(items, position, source, options);
        const listed = items.filter((item) => item.id !== PROJECT_FILTER_MENU_ID);
        if (!gridOn) return api.contextMenu.show(listed, position, source, options);
        const inGrid = shownSpace.gridThreadKeys.includes(threadKey);
        return api.contextMenu.show<(typeof items)[number]["id"] | typeof GRID_MENU_ID>(
          [
            ...listed,
            {
              id: GRID_MENU_ID,
              label: inGrid ? gt`Remove from top grid` : gt`Pin to top grid`,
              icon: inGrid ? "pin-off" : "pin",
              separatorBefore: true,
            },
          ],
          position,
          source,
          options,
        );
      },
    }),
    newThread: ({ event, viewed, onProjectRef, onGroup }) => {
      if (view === null || shownSpace === null || event?.shiftKey) return false;
      const groups = view.projects.groupsBySpace.get(shownSpace.id) ?? [];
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

const NO_KEYS: ReadonlySet<string> = new Set();
const NO_THREADS: ReadonlyArray<SpacesThread> = [];

const withoutGrids = (state: SidebarSpacesState): SidebarSpacesState => ({
  ...state,
  spaces: state.spaces.map((space) =>
    space.gridThreadKeys.length === 0 ? space : { ...space, gridThreadKeys: [] },
  ),
});

const withShownSpace = (
  state: SidebarSpacesState,
  shownId: string | undefined,
): SidebarSpacesState => (shownId === undefined ? state : { ...state, activeSpaceId: shownId });

function readSpacesState(): SidebarSpacesState {
  const { spaces, defaultSpaceId, activeSpaceId } = readForkSettings();
  return { spaces, defaultSpaceId, activeSpaceId };
}
