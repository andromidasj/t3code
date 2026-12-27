import { BOARD_DISCOVERING, deskFilterLabel } from "./boardDiscovery";
import { BoardItemAnswer } from "./BoardItemAnswer";
import { BoardHome, BoardHomeCustomize } from "./BoardHome";
import { homeScopeLabel, metricHistoryScope } from "./homeMetricsFile";
import { filterSpaceThreads } from "./spacesView.logic";
import { useSpaceScope } from "./useSpaceScope";
import { parseBoardFile, useBoardEnvironment } from "./boardSource";
import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { Navigate, useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  CircleAlertIcon,
  ExternalLinkIcon,
  FileTextIcon,
  HourglassIcon,
  MessageSquareIcon,
  PlugIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentProps,
  type ReactElement,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";

import { PanelLayoutControls } from "~/components/chat/PanelLayoutControls";
import { RelativeTime } from "~/components/RelativeTime";
import { RightPanelSheet } from "~/components/RightPanelSheet";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { SidebarInset } from "~/components/ui/sidebar";

import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { isElectron } from "~/env";
import { useRightPanelSheetLayout } from "~/hooks/useRightPanelSheetLayout";
import { useStableCallback } from "~/hooks/useStableCallback";
import { resolveShortcutCommand, shortcutLabelForCommand } from "~/keybindings";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { usePanelAnimationSettings, usePanelPresence } from "~/panelAnimations";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { primaryServerKeybindingsAtom } from "~/state/server";

import {
  boardForEnvironment,
  boardForSpace,
  boardViewSearch,
  boardDeskColors,
  boardItemDomain,
  boardItemView,
  boardDeskCounts,
  boardProjectKey,
  boardThreadKey,
  buildBoardModel,
  collectBoardToday,
  deskProjectKeys,
  findBoardItem,
  boardItemThreadRef,
  findDeskThreadRef,
  plainBoardText,
  type BoardItemRow,
  type BoardRow,
  type BoardSearch,
  type BoardThreadInput,
  type BoardThreadRef,
  type BoardView,
  deskLineageThreads,
} from "./board.logic";
import { isBlockedUnseen } from "./blockedThread.logic";
import { sidebarBoardRules } from "./runningThreads.logic";
import { useBlockedThreadRules } from "./useBlockedThreadRules";
import { readForkLauncherEdges } from "./useLaunchedLanes";
import { type BoardDataHandle } from "./boardData";
import { useAnsweredBoardData } from "./boardSentAnswers";
import { BoardScheduledJobsSection, useBoardScheduledJobs } from "./BoardScheduledJobsSection";
import { countFailedBoardJobs } from "./boardJobs";
import { BoardItemDetailPanel } from "./BoardItemDetailPanel";
import { BoardKeysHelp, clickBoardRowFull, findBoardRow, moveBoardRowFocus } from "./boardKeys";
import {
  boardItemSequence,
  boardItemStep,
  boardKeyFromEvent,
  boardKeyRegion,
} from "./boardKeys.logic";
import { useLeaveBoard } from "./boardNavigation";
import {
  BoardGroupHeader,
  BoardHeaderMenu,
  BoardItemFold,
  BoardItemListRow,
  BoardSection,
  BoardTagMenus,
  BoardThreadRow,
  BoardTodayRows,
  ROW_LIST_CLASS,
  boardGroupColor,
  boardGroupLabel,
  boardNeedsYouEmpty,
  needsYouLabel,
  useBoardGrouping,
  useBoardTagFilter,
  type ThreadOpener,
} from "./boardRows";
import {
  BOARD_CHAT_TAB,
  BOARD_DETAILS_TAB,
  BOARD_THREAD_TAB,
  boardOverlayOpen,
  boardPanelShortcutAction,
  boardYieldsKeyTo,
  shouldEscapeCloseBoardPanel,
  type BoardPanelSelection,
} from "./boardPanel.logic";
import {
  BoardRightPanel,
  BoardSideThread,
  IconAction,
  boardPanelHostRef,
  boardShortcutContext,
  useBoardPanelModel,
} from "./boardPanels";
import {
  closeBoardPanel,
  openBoardPanel,
  reopenBoardPanel,
  useBoardPanelStore,
} from "./boardPanelStore";
import { normalizeBoardUrl, useForkSettings } from "./forkSettings";
import { INBOX_PATH, useInboxMode } from "./inboxView";

/**
 * The Board page, Home included. In Inbox mode, which has neither, every way here lands on the
 * matching Inbox place: an item open in the panel, else the tab its view maps to (Home and the
 * rest on Needs you).
 */
export function BoardPage() {
  const search = useSearch({ from: "/_chat/board" });
  const inboxMode = useInboxMode();
  const panel = useBoardPanelStore();
  if (!inboxMode) return <BoardPageView />;
  if (panel.open && panel.selection?.kind === "item") {
    return <Navigate to={INBOX_PATH} search={{ inboxFind: panel.selection.key }} replace />;
  }
  const view = search.boardView;
  const running = view === "running" || view === "today" || view === "jobs";
  return <Navigate to={INBOX_PATH} search={running ? { inboxTab: "running" } : {}} replace />;
}

function BoardPageView() {
  const gt = useGT();
  const navigate = useNavigate();
  const leaveBoard = useLeaveBoard();
  const search = useSearch({ from: "/_chat/board" });
  const { boardUrl, boardFileProject } = useForkSettings();
  const board = useAnsweredBoardData();
  const webUrl = normalizeBoardUrl(boardUrl);
  const threads = useVisibleThreadShells();
  const blockedRules = useBlockedThreadRules(threads);
  const projects = useProjects();
  const { environments } = useEnvironments();
  const connectedIds = useConnectedEnvironmentIds();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const panel = useBoardPanelStore();
  const [savedGrouping, setGrouping] = useBoardGrouping();
  const [savedTagFilter, setTagFilter] = useBoardTagFilter();

  const scopeId = search.boardEnvironment;
  const [, saveEnvironment] = useBoardEnvironment();
  // The Board and Home follow the sidebar's active Space: its projects' threads and lanes, and
  // the desks whose projects it holds.
  const space = useSpaceScope(threads);
  const spaceThreads = filterSpaceThreads(space, threads);
  const data = boardForSpace(boardForEnvironment(board.data, scopeId), projects, space);
  const scopedThreads = scopeId
    ? spaceThreads.filter((thread) => thread.environmentId === scopeId)
    : spaceThreads;
  const scopedConnections = scopeId ? connectedIds.filter((id) => id === scopeId) : connectedIds;
  const deskColors = boardDeskColors(data);
  const deskCounts = boardDeskCounts(data, savedTagFilter);
  const deskThreads = new Map(
    (data?.desks ?? []).map((desk) => [
      desk.slug,
      findDeskThreadRef(desk, projects, scopedThreads),
    ]),
  );
  const filterDesk =
    search.boardDesk === undefined
      ? null
      : (data?.desks.find((desk) => desk.slug === search.boardDesk) ?? null);
  // A desk's threads include the lanes its threads delegated or launched in other projects.
  const listedThreads =
    filterDesk === null
      ? scopedThreads
      : deskLineageThreads(
          filterDesk,
          projects,
          scopedThreads,
          readForkLauncherEdges(scopedThreads),
        );

  const projectNames = new Map(
    projects.map((project) => [boardProjectKey(project.environmentId, project.id), project.title]),
  );
  const environmentLabels = new Map(
    environments.map((environment) => [environment.environmentId as string, environment.label]),
  );
  const showEnvironment = environments.length > 1;
  const model = buildBoardModel(listedThreads, projectNames, {
    ...sidebarBoardRules,
    blocked: (thread) => isBlockedUnseen(thread, blockedRules),
  });
  const jobs = useBoardScheduledJobs(
    scopedConnections,
    projectNames,
    filterDesk === null ? null : deskProjectKeys(filterDesk, projects),
  );
  const { tagFacets, tagFilter, grouping, items, itemGroups } = boardItemView(
    data,
    filterDesk?.slug ?? null,
    savedGrouping,
    savedTagFilter,
  );
  const today = collectBoardToday(data, filterDesk?.slug ?? null);
  // One count everywhere: live threads waiting on the user plus ready Board items.
  const needsMeCount = model.needsMe.length + items.ready.length;
  const primaryConnectedId = scopedConnections[0] ?? null;

  const view: BoardView =
    search.boardView === "web" && webUrl === null ? "all" : (search.boardView ?? "all");
  const useChatWidth = view !== "home";
  // Only the views that show Needs you have items to step through.
  const itemSequence =
    view === "home"
      ? items.ready.slice(0, Math.max(0, 3 - model.needsMe.length))
      : view === "all" || view === "needs-me"
        ? boardItemSequence(itemGroups, items)
        : [];

  // The panel: the selection, the environment its tabs live in, and its tabs.
  const selection = panel.selection;
  const selectedThreadKey =
    selection?.kind === "thread"
      ? boardThreadKey({
          environmentId: EnvironmentId.make(selection.environmentId),
          id: ThreadId.make(selection.threadId),
        })
      : null;
  const selectedItemKey = selection?.kind === "item" ? selection.key : null;
  const selectedItem = selectedItemKey === null ? null : findBoardItem(data, selectedItemKey);
  const selectedDeskThread =
    selectedItem === null ? null : (deskThreads.get(selectedItem.desk.slug) ?? null);
  const selectedItemThread =
    selectedItem === null ? null : boardItemThreadRef(selectedItem, projects, scopedThreads);
  const itemStep = boardItemStep(itemSequence, selectedItemKey);
  const listRef = useRef<HTMLDivElement>(null);
  const panelFrameRef = useRef<HTMLDivElement>(null);
  const hostEnvironmentFor = (target: BoardPanelSelection): string | null => {
    if (target.kind === "thread") return target.environmentId;
    if (target.kind === "item") {
      const found = findBoardItem(data, target.key);
      const deskThread = found === null ? null : (deskThreads.get(found.desk.slug) ?? null);
      if (deskThread !== null) return deskThread.environmentId;
    }
    return primaryConnectedId;
  };
  const hostRefFor = (target: BoardPanelSelection) => {
    const environmentId = hostEnvironmentFor(target);
    return environmentId === null ? null : boardPanelHostRef(environmentId, target);
  };
  const hostRef = selection === null ? null : hostRefFor(selection);
  const linksRef = hostRefFor(BOARD_LINKS_SELECTION);
  const mediaThreadFor = (
    deskSlug: string | null,
    fallbackEnvironmentId: EnvironmentId | null,
  ): ScopedThreadRef | null => {
    const deskRef = deskSlug === null ? null : (deskThreads.get(deskSlug) ?? null);
    if (deskRef !== null) {
      return {
        environmentId: EnvironmentId.make(deskRef.environmentId),
        threadId: ThreadId.make(deskRef.threadId),
      };
    }
    if (fallbackEnvironmentId === null) return null;
    const fallback = threads.find((thread) => thread.environmentId === fallbackEnvironmentId);
    return fallback === undefined
      ? null
      : { environmentId: fallback.environmentId, threadId: fallback.id };
  };
  // The Board has no thread panel of its own, so a file opens in the side panel of the thread
  // that owns it.
  const openFileIn = (found: BoardThreadRef | null | undefined) =>
    found == null
      ? null
      : (path: string, line: number | undefined) => {
          useRightPanelStore.getState().openFile(
            {
              environmentId: EnvironmentId.make(found.environmentId),
              threadId: ThreadId.make(found.threadId),
            },
            path,
            line,
          );
          openFullThread(found);
        };
  const panelModel = useBoardPanelModel(
    selection ?? BOARD_LINKS_SELECTION,
    hostRef,
    selectedDeskThread !== null,
  );
  // A Today selection whose pull request tabs were all closed has nothing left to show.
  const panelAvailable = selection !== null && panelModel.tabIds.length > 0;
  const panelOpen = panel.open && panelAvailable;
  const { active: panelAnimationsActive, durationMs } = usePanelAnimationSettings();
  const sheetLayout = useRightPanelSheetLayout();
  const presence = usePanelPresence(
    panelOpen,
    selection,
    panelAnimationsActive,
    "board",
    durationMs,
  );

  const updateSearch = (patch: Partial<BoardSearch>) =>
    void navigate({ to: "/board", search: (previous) => ({ ...previous, ...patch }) });

  const openFullThread = (ref: BoardThreadRef) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: {
        environmentId: EnvironmentId.make(ref.environmentId),
        threadId: ThreadId.make(ref.threadId),
      },
    });

  // A pick from the list starts on the selection's first tab.
  const openSelection = (target: BoardPanelSelection, tabId: string) => {
    const ref = hostRefFor(target);
    const revision =
      ref === null
        ? 0
        : (useRightPanelStore.getState().userActionRevisionByThreadKey[scopedThreadKey(ref)] ?? 0);
    openBoardPanel(target, { tabId, revision });
  };

  const openThread: ThreadOpener = useStableCallback((thread, full) => {
    if (full) {
      openFullThread({ environmentId: thread.environmentId, threadId: thread.id });
      return;
    }
    openSelection(
      { kind: "thread", environmentId: thread.environmentId, threadId: thread.id },
      BOARD_THREAD_TAB,
    );
  });

  const openItem = useStableCallback((key: string) =>
    openSelection({ kind: "item", key }, BOARD_DETAILS_TAB),
  );
  const openDeskOf = useStableCallback((key: string) => {
    const found = findBoardItem(data, key);
    const ref = found === null ? null : (deskThreads.get(found.desk.slug) ?? null);
    if (ref !== null) openFullThread(ref);
  });

  /** Opens the panel's thread, or its item's bot thread; false when it has none. */
  const openSelectionFull = () => {
    const thread = selection?.kind === "thread" ? selection : selectedDeskThread;
    if (thread !== null) openFullThread(thread);
    return thread !== null;
  };

  const togglePanel = () => {
    if (panelOpen) closeBoardPanel();
    else reopenBoardPanel();
  };

  // The row of what the panel showed, for focus to return to once Escape closed it.
  const selectedRow = () => {
    const list = listRef.current;
    const key = selectedItemKey ?? selectedThreadKey;
    return list === null || key === null ? null : findBoardRow(list, key);
  };
  const returnFocusToSelectedRow = () => {
    if (!listRef.current?.contains(document.activeElement)) selectedRow()?.focus();
  };

  // The arrows, from the list only so the details scroll: with an item open they step to the next
  // or previous item; otherwise they move focus down the list for Enter to open.
  const onBoardKey = (event: KeyboardEvent) => {
    const list = listRef.current;
    const target = event.target instanceof Element ? event.target : null;
    // Over the list, the panel's own frame can hold focus; its keys act on what the panel shows.
    const onFrame = panelFrameRef.current !== null && !!target?.contains(panelFrameRef.current);
    // Only from the list, the open item's details or nowhere; a PR guide or chat keeps its keys.
    const region = onFrame ? list : boardKeyRegion(document, target, list);
    if (region === null) return;
    const key = boardKeyFromEvent(event, target);
    if (list === null || key === null || key.type === "close") return;
    if (key.type === "open-full") {
      if (onFrame ? openSelectionFull() : clickBoardRowFull(event)) event.preventDefault();
      return;
    }
    if (region !== list) return;
    event.preventDefault();
    if (panelOpen && itemStep !== null) {
      const nextKey = key.step === 1 ? itemStep.nextKey : itemStep.previousKey;
      if (nextKey === null) return;
      flushSync(() => openItem(nextKey));
      if (!onFrame) findBoardRow(list, nextKey)?.focus();
      return;
    }
    if (!onFrame) moveBoardRowFocus(list, key.step);
  };

  const onPageKeyDown = (event: KeyboardEvent) => {
    if (isCommandPaletteOpen() || event.defaultPrevented) return;
    const command = resolveShortcutCommand(event, keybindings, {
      context: { ...boardShortcutContext(), rightPanelOpen: panelOpen },
    });
    const action = boardPanelShortcutAction(command, {
      open: panelOpen,
      canOpen: panelAvailable,
      tabIds: panelModel.tabIds,
      activeId: panelModel.activeTabId,
    });
    if (action === null) {
      // A key the user bound to a command keeps it (including a plain Escape binding).
      if (boardYieldsKeyTo(command, event)) return;
      if (
        panelOpen &&
        shouldEscapeCloseBoardPanel(
          event,
          event.target instanceof Element ? event.target : null,
          boardOverlayOpen(document),
        )
      ) {
        event.preventDefault();
        closeBoardPanel();
        returnFocusToSelectedRow();
        return;
      }
      onBoardKey(event);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (action.type === "toggle") togglePanel();
    else if (action.type === "activate") panelModel.activate(action.tabId);
    else if (panelModel.surfaces.some((surface) => surface.id === panelModel.activeTabId)) {
      panelModel.closeTab(panelModel.activeTabId ?? "");
    } else closeBoardPanel();
  };
  const onPanelKeyDown = useEffectEvent(onPageKeyDown);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the document right panel shortcuts and Escape while the Board is shown
  useEffect(() => {
    document.addEventListener("keydown", onPanelKeyDown);
    return () => document.removeEventListener("keydown", onPanelKeyDown);
  }, []);

  // A pull request link in Today opens in the panel's Today entry; show it there.
  const onLinksAction = useEffectEvent(() => {
    const state =
      linksRef === null
        ? null
        : selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, linksRef);
    if (state === null || state.activeSurfaceId === null) return;
    openBoardPanel(BOARD_LINKS_SELECTION);
  });
  const linksKey = linksRef === null ? null : scopedThreadKey(linksRef);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the right panel store so a pull request opened from Today shows in the Board's panel
  useEffect(() => {
    if (linksKey === null) return;
    return useRightPanelStore.subscribe((state, previous) => {
      if (
        state.userActionRevisionByThreadKey[linksKey] !==
        previous.userActionRevisionByThreadKey[linksKey]
      ) {
        onLinksAction();
      }
    });
  }, [linksKey]);

  const threadRow = (
    { thread, projectName }: BoardRow,
    state: ComponentProps<typeof BoardThreadRow>["state"],
  ) => {
    const key = boardThreadKey(thread);
    return (
      <BoardThreadRow
        key={key}
        thread={thread}
        projectName={projectName}
        environmentLabel={
          showEnvironment ? (environmentLabels.get(thread.environmentId) ?? null) : null
        }
        selected={panelOpen && key === selectedThreadKey}
        state={state}
        onOpen={openThread}
      />
    );
  };
  const activeItemKey = panelOpen ? selectedItemKey : null;
  const itemRow = (
    { key, desk, item }: BoardItemRow,
    look: Pick<ComponentProps<typeof BoardItemListRow>, "heading" | "brief" | "featured"> = {},
  ) => (
    <BoardItemListRow
      key={key}
      itemKey={key}
      item={item}
      deskName={desk.name}
      color={deskColors.get(desk.slug)}
      domainLabel={boardItemDomain(desk, item)?.label ?? null}
      showDesk={filterDesk === null}
      selected={key === activeItemKey}
      hasDeskThread={deskThreads.get(desk.slug) != null}
      onOpen={openItem}
      onOpenDesk={openDeskOf}
      {...look}
    />
  );

  const headedGroups = itemGroups.some((group) => group.id !== null);
  const liveRows = model.needsMe.map((row) => threadRow(row, row.urgency));
  const pendingFold = useRef<"later" | "working" | null>(null);
  const revealFold =
    (fold: "later" | "working") => (button: HTMLButtonElement | null, expand: () => void) => {
      if (!button || pendingFold.current !== fold) return;
      pendingFold.current = null;
      expand();
      button.focus();
      button.scrollIntoView({ block: "start" });
    };
  const folds =
    items.inProgress.length + items.notReady.length + items.later.length === 0 ? null : (
      <>
        {items.inProgress.length === 0 ? null : (
          <BoardItemFold
            label={gt({ context: "board fold of answered items a bot is working on" })`In progress`}
            icon={<HourglassIcon />}
            reveal={revealFold("working")}
            rows={items.inProgress}
            selectedKey={activeItemKey}
            renderRow={itemRow}
            defaultOpen
          />
        )}
        {items.notReady.length === 0 ? null : (
          <BoardItemFold
            label={gt({ context: "board fold of items with nothing to do yet" })`Not ready`}
            icon={<CircleAlertIcon />}
            rows={items.notReady}
            selectedKey={activeItemKey}
            renderRow={itemRow}
          />
        )}
        {items.later.length === 0 ? null : (
          <BoardItemFold
            label={gt({ context: "board fold of items parked for later" })`Later`}
            reveal={revealFold("later")}
            rows={items.later}
            selectedKey={activeItemKey}
            renderRow={itemRow}
          />
        )}
      </>
    );
  const needsMeSection = (
    <BoardSection
      title={needsYouLabel(gt)}
      count={needsMeCount}
      empty={boardNeedsYouEmpty(gt, needsMeCount, tagFilter, folds !== null)}
      grouped={headedGroups}
      footer={folds}
    >
      {liveRows.length > 0 && headedGroups ? (
        <BoardGroupHeader label={gt`Live threads`} count={liveRows.length}>
          {liveRows}
        </BoardGroupHeader>
      ) : (
        liveRows
      )}
      {itemGroups.map((group) =>
        group.id === null ? (
          group.rows.map((row) => itemRow(row))
        ) : (
          <BoardGroupHeader
            key={group.id}
            label={boardGroupLabel(group, gt)}
            color={boardGroupColor(group, deskColors)}
            count={group.rows.length}
          >
            {group.rows.map((row) => itemRow(row, { heading: grouping }))}
          </BoardGroupHeader>
        ),
      )}
    </BoardSection>
  );

  const runningSection = (
    <BoardSection
      title={gt`Running now`}
      count={model.running.length}
      empty={model.running.length === 0 ? gt`No threads are running.` : null}
    >
      {model.running.map((row) => threadRow(row, "running"))}
    </BoardSection>
  );

  const todayRows = (rows: typeof today) => (
    <BoardTodayRows
      rows={rows}
      data={data}
      showDesk={filterDesk === null}
      threads={scopedThreads}
      projects={projects}
      fallbackEnvironmentId={primaryConnectedId}
      panelRef={linksRef}
      onOpenThread={openFullThread}
    />
  );
  const todaySection =
    board.source === null ? null : (
      <BoardSection
        title={gt({ context: "board section, what the bots did today" })`Today`}
        count={today.length}
        empty={today.length === 0 ? gt`Nothing logged today yet.` : null}
      >
        {todayRows(today)}
      </BoardSection>
    );

  const pinnedSection =
    model.pinned.length === 0 ? null : (
      <BoardSection title={gt`Pinned`} count={model.pinned.length} empty={null}>
        {model.pinned.map((row) => threadRow(row, null))}
      </BoardSection>
    );

  // A project source from before discovery keyed history by its project too.
  const sourceKey =
    boardFileProject && parseBoardFile(board.source ?? "") === null
      ? [boardFileProject, board.source]
      : (board.source ?? "").split(/[?#]/)[0];
  const source = JSON.stringify([sourceKey, scopeId]);
  const scope = JSON.stringify([source, filterDesk?.slug]);
  const openView = (boardView: BoardView) => {
    closeBoardPanel();
    updateSearch(boardViewSearch(search, boardView));
  };
  const showAll = (target: BoardView) => (
    <div className="px-1">
      <Button variant="ghost" size="sm" onClick={() => openView(target)}>
        {gt`Show all`}
      </Button>
    </div>
  );
  const selectedEnvironment = environments.find((e) => e.environmentId === scopeId);
  const allLabel = gt`All environments`;
  return (
    <SidebarInset className="[&_button:enabled:not([aria-disabled=true])]:cursor-pointer [&_summary]:cursor-pointer h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="relative flex min-h-0 flex-1">
        <div className="@container/board flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
          <WorkspacePageHeader
            electron={isElectron}
            reserveNativeControls={!panelOpen || sheetLayout}
            className="relative border-b border-border/60"
          >
            <Button
              size="sm"
              variant="ghost"
              className="-ml-1.5 shrink-0 [-webkit-app-region:no-drag]"
              onClick={() => (search.boardFrom === "home" ? openView("home") : void leaveBoard())}
            >
              <ArrowLeftIcon />
              <T>Back</T>
            </Button>
            <WorkspaceBreadcrumb ariaLabel={gt`Board breadcrumb`} className="shrink-0">
              <WorkspaceBreadcrumbItem current>
                <h1 className="min-w-0 [-webkit-app-region:no-drag]">
                  <BoardHeaderMenu<BoardView>
                    compact
                    label={gt({ context: "board view menu" })`View`}
                    value={view}
                    onChange={(value) => {
                      if (value === view) return;
                      if (value === "home" || view === "home") openView(value);
                      else updateSearch(boardViewSearch(search, value));
                    }}
                    options={[
                      { value: "home", label: gt`Home` },
                      { value: "all", label: gt({ context: "board view" })`All work` },
                      {
                        value: "needs-me",
                        label: needsYouLabel(gt),
                        detail: needsMeCount,
                        warn: model.needsMe.length > 0,
                      },
                      {
                        value: "running",
                        label: gt({ context: "board view" })`Running`,
                        detail: model.running.length,
                      },
                      ...(board.source === null && view !== "today"
                        ? []
                        : [
                            {
                              value: "today" as const,
                              label: gt({ context: "board view, what the bots did today" })`Today`,
                              detail: today.length,
                            },
                          ]),
                      ...(jobs.total === 0 && view !== "jobs"
                        ? []
                        : [
                            {
                              value: "jobs" as const,
                              label: gt({ context: "board view, scheduled tasks" })`Jobs`,
                              ...(countFailedBoardJobs(jobs.rows) > 0
                                ? {
                                    detail: gt`${{ count: countFailedBoardJobs(jobs.rows) }} failed`,
                                    error: true,
                                  }
                                : { detail: jobs.rows.length }),
                            },
                          ]),
                      ...(webUrl === null
                        ? []
                        : [
                            {
                              value: "web" as const,
                              label: gt({
                                context: "board view, the bot board's own web page",
                              })`Web`,
                            },
                          ]),
                    ]}
                  />
                </h1>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
            <BoardSyncStatus
              board={board}
              onConnect={() => void navigate({ to: "/settings/labs" })}
            />
            <div className="min-w-0 flex-1" />
            <div
              className="flex min-w-0 items-center gap-2 [-webkit-app-region:no-drag]"
              data-workspace-titlebar-controls
            >
              {view === "web" ? null : <BoardKeysHelp />}
              <PanelLayoutControls
                showTerminalControl={false}
                showThreadPanelControl={false}
                terminalAvailable={false}
                terminalOpen={false}
                terminalShortcutLabel={null}
                threadPanelOpen={false}
                threadPanelPresentation="inline"
                threadPanelShortcutLabel={null}
                onToggleThreadPanel={() => undefined}
                rightPanelAvailable={panelAvailable}
                rightPanelOpen={panelOpen}
                rightPanelShortcutLabel={shortcutLabelForCommand(keybindings, "rightPanel.toggle")}
                rightPanelUnavailableLabel={gt`Select an item or thread first`}
                onToggleTerminal={() => undefined}
                onToggleRightPanel={togglePanel}
              />
            </div>
          </WorkspacePageHeader>

          {view === "web" && webUrl !== null ? (
            <div className="flex min-h-0 flex-1 flex-col p-3">
              <WebBoardFrame url={webUrl} className="flex-1" />
            </div>
          ) : (
            <div
              ref={listRef}
              data-board-keys
              key={view}
              className={cn(
                "topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto",
                useChatWidth && "px-4 sm:px-6",
              )}
            >
              <WorkspacePageContainer
                width="expanded"
                className={cn(
                  "gap-4 px-4 pt-4 sm:px-6",
                  "min-h-full max-w-[1280px]",
                  useChatWidth && "max-w-(--chat-content-max-width) px-0 sm:px-0",
                )}
              >
                <div className="flex flex-wrap items-center gap-x-1 gap-y-2 text-muted-foreground">
                  <BoardHeaderMenu
                    compact
                    label={gt`Environment`}
                    value={scopeId ?? ""}
                    options={[
                      { value: "", label: allLabel },
                      ...environments.map((e) => ({
                        value: e.environmentId as string,
                        label: e.label,
                      })),
                      ...(scopeId && !selectedEnvironment
                        ? [{ value: scopeId, label: gt`Offline` }]
                        : []),
                    ]}
                    onChange={(value) => {
                      closeBoardPanel();
                      saveEnvironment(value);
                      updateSearch({
                        boardEnvironment: value || undefined,
                        boardDesk: undefined,
                      });
                    }}
                  />
                  {deskCounts.length > 1 && (
                    <BoardHeaderMenu
                      compact
                      label={gt`Filter by bot`}
                      value={filterDesk?.slug ?? ""}
                      options={[
                        { value: "", label: gt`All bots` },
                        ...deskCounts.map(({ desk, count }) => ({
                          value: desk.slug,
                          label: deskFilterLabel(desk, data?.desks ?? [], environmentLabels),
                          detail: count,
                        })),
                      ]}
                      onChange={(value) => {
                        closeBoardPanel();
                        updateSearch({ boardDesk: value || undefined });
                      }}
                    />
                  )}
                  {(view === "home" || view === "needs-me" || view === "all") && (
                    <BoardTagMenus facets={tagFacets} filter={tagFilter} onChange={setTagFilter} />
                  )}
                  {view === "all" || view === "needs-me" ? (
                    <div className="ml-auto">
                      <BoardHeaderMenu
                        label={gt({ context: "board grouping menu" })`Group`}
                        value={grouping}
                        onChange={setGrouping}
                        options={[
                          { value: "priority", label: gt({ context: "board grouping" })`Priority` },
                          { value: "type", label: gt({ context: "board grouping" })`Type` },
                          { value: "bot", label: gt({ context: "board grouping" })`Bot` },
                          ...(tagFacets.domains.length === 0
                            ? []
                            : [
                                {
                                  value: "domain" as const,
                                  label: gt({ context: "board grouping" })`Domain`,
                                },
                              ]),
                          { value: "flat", label: gt({ context: "board grouping" })`Flat` },
                        ]}
                      />
                    </div>
                  ) : null}
                  {view === "home" && <BoardHomeCustomize scope={scope} />}
                </div>
                {view === "home" && (
                  <BoardHome
                    source={source}
                    boardSource={board.source}
                    historyScope={metricHistoryScope(
                      sourceKey,
                      scopeId,
                      connectedIds,
                      filterDesk?.slug,
                      space?.space.id,
                    )}
                    scope={scope}
                    tags={tagFilter}
                    openItem={openItem}
                    desks={filterDesk ? [filterDesk] : (data?.desks ?? [])}
                    planScope={JSON.stringify(sourceKey)}
                    ready={needsMeCount}
                    running={model.running.length}
                    threads={listedThreads}
                    connectedIds={scopedConnections}
                    label={homeScopeLabel(
                      space?.space.name ?? null,
                      selectedEnvironment?.label ?? (scopeId ? gt`Offline` : null),
                      allLabel,
                    )}
                    projectNames={projectNames}
                    todayCount={today.length}
                    canSample={
                      scopedConnections.length > 0 &&
                      board.source !== BOARD_DISCOVERING &&
                      (board.source === null || (board.data !== null && !board.error))
                    }
                    openThread={openThread}
                    open={openView}
                    decisions={
                      <BoardSection
                        title={needsYouLabel(gt)}
                        count={needsMeCount}
                        empty={needsMeCount === 0 ? gt`Nothing is waiting on you.` : null}
                        footer={needsMeCount > 3 ? showAll("needs-me") : null}
                      >
                        {liveRows.slice(0, 3)}
                        {items.ready
                          .slice(0, Math.max(0, 3 - liveRows.length))
                          .map((row, index) => {
                            const lead = index === 0 && liveRows.length === 0;
                            if (!lead) return itemRow(row, { brief: true });
                            return (
                              <div key={row.key}>
                                {itemRow(row, { brief: true, featured: true })}
                                {/* An overlay panel closes on the first click beside it; buttons that came
                                    back then would take the second. */}
                                {(sheetLayout || !panelOpen) && row.item.options.length > 0 && (
                                  <div className="ps-9 pe-3 pt-2 pb-3">
                                    <BoardItemAnswer
                                      itemKey={row.key}
                                      desk={row.desk}
                                      item={row.item}
                                      markdownEnvironmentId={primaryConnectedId}
                                      panelThreadRef={null}
                                      onOpenDraft={openFullThread}
                                      optionsOnly
                                      collapseWhenSent
                                    />
                                  </div>
                                )}
                              </div>
                            );
                          })}
                      </BoardSection>
                    }
                    today={
                      today.length === 0 ? null : (
                        <>
                          <div className={ROW_LIST_CLASS}>
                            {todayRows(today.slice(0, HOME_TODAY_ROWS))}
                          </div>
                          {today.length > HOME_TODAY_ROWS && showAll("today")}
                        </>
                      )
                    }
                  />
                )}
                {view === "all" || view === "needs-me" ? needsMeSection : null}
                {view === "all" || view === "running" ? runningSection : null}
                {view === "all" || view === "today" ? todaySection : null}
                {view === "all" ? pinnedSection : null}
                {view === "all" || view === "jobs" ? (
                  <BoardScheduledJobsSection rows={jobs.rows} collapsible={view === "all"} />
                ) : null}
              </WorkspacePageContainer>
            </div>
          )}
        </div>

        {presence.present && selection !== null ? (
          <BoardPanelFrame
            sheet={sheetLayout}
            open={panelOpen}
            returnFocus={selectedRow}
            frameRef={panelFrameRef}
            onSheetKey={onPageKeyDown}
            onOpenFull={openSelectionFull}
            animationDurationMs={panelAnimationsActive ? durationMs : 0}
          >
            <BoardRightPanel
              model={panelModel}
              open={panelOpen}
              labels={{
                [BOARD_DETAILS_TAB]: {
                  title: gt({ context: "board item panel tab" })`Details`,
                  ...(selectedItem === null
                    ? {}
                    : { tooltip: plainBoardText(selectedItem.item.ask) }),
                  icon: <FileTextIcon />,
                },
                [BOARD_CHAT_TAB]: {
                  title: gt({ context: "board item panel tab, the desk bot's thread" })`Bot chat`,
                  ...(selectedItem === null
                    ? {}
                    : { tooltip: gt`${{ desk: selectedItem.desk.name }}'s thread` }),
                  icon: <MessageSquareIcon />,
                },
                [BOARD_THREAD_TAB]: {
                  title: selectedThreadTitle(selection, threads) ?? gt`Thread`,
                  icon: <MessageSquareIcon />,
                },
              }}
              actions={
                <>
                  {selection.kind === "thread" ||
                  (panelModel.activeTabId === BOARD_CHAT_TAB && selectedDeskThread !== null) ? (
                    <IconAction label={gt`Open full thread`} onClick={openSelectionFull}>
                      <ArrowUpRightIcon />
                    </IconAction>
                  ) : null}
                  <IconAction label={gt`Close panel`} onClick={closeBoardPanel}>
                    <XIcon />
                  </IconAction>
                </>
              }
              renderTab={(tabId) => {
                const surface = panelModel.surfaces.find((tab) => tab.id === tabId);
                if (surface?.kind === "thread" && hostRef)
                  return (
                    <BoardSideThread
                      hostRef={hostRef}
                      threadId={surface.threadId}
                      surface={surface}
                      onClose={() => panelModel.closeTab(tabId)}
                      onOpenFull={() =>
                        openFullThread({
                          environmentId: surface.environmentId ?? hostRef.environmentId,
                          threadId: surface.threadId,
                        })
                      }
                    />
                  );
                if (tabId === BOARD_THREAD_TAB && selection.kind === "thread" && hostRef !== null) {
                  return (
                    <BoardSideThread
                      hostRef={hostRef}
                      threadId={selection.threadId}
                      onClose={closeBoardPanel}
                      onOpenFull={() => openFullThread(selection)}
                    />
                  );
                }
                if (tabId === BOARD_CHAT_TAB && selectedDeskThread !== null && hostRef !== null) {
                  return (
                    <BoardSideThread
                      hostRef={hostRef}
                      threadId={selectedDeskThread.threadId}
                      onClose={() => panelModel.activate(BOARD_DETAILS_TAB)}
                      onOpenFull={() => openFullThread(selectedDeskThread)}
                    />
                  );
                }
                if (tabId === BOARD_DETAILS_TAB && selectedItemKey !== null) {
                  return (
                    <BoardItemDetailPanel
                      itemKey={selectedItemKey}
                      row={selectedItem}
                      data={data}
                      deskColor={selectedItem ? deskColors.get(selectedItem.desk.slug) : undefined}
                      onOpenDesk={
                        selectedDeskThread === null
                          ? null
                          : () => openFullThread(selectedDeskThread)
                      }
                      markdownEnvironmentId={
                        selectedItemThread === null
                          ? (hostRef?.environmentId ?? null)
                          : EnvironmentId.make(selectedItemThread.environmentId)
                      }
                      mediaThreadRef={
                        selectedItemThread === null
                          ? mediaThreadFor(
                              selectedItem?.desk.slug ?? null,
                              hostRef?.environmentId ?? null,
                            )
                          : {
                              environmentId: EnvironmentId.make(selectedItemThread.environmentId),
                              threadId: ThreadId.make(selectedItemThread.threadId),
                            }
                      }
                      panelRef={hostRef}
                      onOpenFile={openFileIn(selectedItemThread)}
                      onSelectItem={openItem}
                      onOpenDraft={openFullThread}
                      onAnswered={() => {
                        closeBoardPanel();
                        returnFocusToSelectedRow();
                      }}
                      step={itemStep}
                    />
                  );
                }
                return null;
              }}
            />
          </BoardPanelFrame>
        ) : null}
      </div>
    </SidebarInset>
  );
}

const BOARD_LINKS_SELECTION: BoardPanelSelection = { kind: "links" };
const HOME_TODAY_ROWS = 4;
const SHEET_STOPPED_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
]);
/**
 * The panel beside the Board, or over it on a narrow window as a thread's panel is. It sizes
 * itself as a column, so the sheet has it fill the sheet.
 */
function BoardPanelFrame(props: {
  sheet: boolean;
  open: boolean;
  returnFocus: () => HTMLElement | null;
  frameRef: RefObject<HTMLDivElement | null>;
  onSheetKey: (event: KeyboardEvent) => void;
  onOpenFull: () => void;
  animationDurationMs: number;
  children: ReactElement;
}) {
  const { frameRef } = props;
  if (!props.sheet) return props.children;
  return (
    // The sheet stops these keys on their way to the page, so they are read on the way in.
    <div
      className="contents"
      onKeyDownCapture={({ key, nativeEvent }) => {
        if (SHEET_STOPPED_KEYS.has(key)) props.onSheetKey(nativeEvent);
      }}
    >
      <RightPanelSheet
        open={props.open}
        onClose={() => {
          // The first click of a double-click opens the sheet, so the second lands on its backdrop.
          // Over a selected row (a pinned, running thread has two), that opens the full thread;
          // elsewhere, such as a Home row, the panel stays open. The sheet doesn't pass the event on.
          const { event } = window;
          if (!(event instanceof MouseEvent) || event.detail < 2) return closeBoardPanel();
          const { clientX: x, clientY: y } = event;
          const onSelectedRow = [
            ...document.querySelectorAll('[data-board-row][aria-current="true"]'),
          ].some((row) => {
            const box = row.getBoundingClientRect();
            return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
          });
          if (onSelectedRow) props.onOpenFull();
        }}
        animationDurationMs={props.animationDurationMs}
        // Not the first tab, whose tooltip would take the first Escape.
        focus={{ initialFocus: frameRef, finalFocus: props.returnFocus }}
      >
        <div
          ref={frameRef}
          tabIndex={-1}
          className="outline-none @container flex h-full min-h-0 [&>[data-preview-panel-mode]]:w-full! [&>[data-preview-panel-mode]]:border-l-0 [&>[data-preview-panel-mode]]:transition-none! [&>[data-preview-panel-mode]]:[--resizable-width:100cqw]! [&>[data-preview-panel-mode]>[role=separator]]:hidden"
        >
          {props.children}
        </div>
      </RightPanelSheet>
    </div>
  );
}

function selectedThreadTitle(
  selection: BoardPanelSelection,
  threads: ReadonlyArray<BoardThreadInput>,
): string | null {
  if (selection.kind !== "thread") return null;
  const thread = threads.find(
    (candidate) =>
      candidate.environmentId === selection.environmentId && candidate.id === selection.threadId,
  );
  const title = thread?.title.trim() ?? "";
  return title === "" ? null : title;
}

/** Where the bot board stands: not set up, loading, failing, or when it was last built. */
function BoardSyncStatus(props: { board: BoardDataHandle; onConnect: () => void }) {
  const gt = useGT();
  const { board } = props;
  if (board.source === null) {
    return (
      <Button
        size="xs"
        variant="outline"
        className="hidden shrink-0 @xl/board:inline-flex [-webkit-app-region:no-drag]"
        onClick={props.onConnect}
      >
        <PlugIcon />
        <T context="opens settings to point the board at a bot board">Connect Board</T>
      </Button>
    );
  }
  const failing = board.error !== null;
  const details = [
    board.error,
    board.data?.built ? gt`Built ${{ when: new Date(board.data.built).toLocaleString() }}` : null,
    board.boards.map((entry) => entry.source).join("\n"),
  ]
    .filter((line): line is string => line !== null && line !== "")
    .join("\n");
  // Hidden when the panel leaves the header too narrow for it, as the view toggles matter more.
  return (
    <div className="hidden shrink-0 items-center gap-0.5 @2xl/board:flex [-webkit-app-region:no-drag]">
      <Tooltip>
        <TooltipTrigger
          render={
            <Badge size="sm" variant={failing ? "warning" : "secondary"} className="max-w-56" />
          }
        >
          <span className="truncate">
            {board.data === null ? (
              board.loading ? (
                <T context="board data status">Loading board…</T>
              ) : (
                <T context="board data status">Board unavailable</T>
              )
            ) : board.data.built ? (
              <>
                {failing ? (
                  <T context="board data status, followed by when it was last built">
                    Stale, built
                  </T>
                ) : (
                  <T context="board data status, followed by when it was last built">Updated</T>
                )}{" "}
                <RelativeTime timestamp={board.data.built} />
              </>
            ) : (
              <T context="board data status">Board loaded</T>
            )}
          </span>
        </TooltipTrigger>
        <TooltipPopup side="bottom" className="max-w-96 whitespace-pre-wrap break-all">
          {details || gt`Bot board`}
        </TooltipPopup>
      </Tooltip>
      <IconAction label={gt`Refresh bot board`} onClick={board.refresh}>
        <RefreshIcon size="sm" refreshing={board.loading} />
      </IconAction>
    </div>
  );
}

function WebBoardFrame({ url, className }: { url: string; className?: string }) {
  const gt = useGT();
  const [reloads, setReloads] = useState(0);
  return (
    <section
      className={cn(
        "flex min-h-0 flex-col overflow-hidden rounded-lg border border-border",
        className,
      )}
    >
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border pr-1 pl-3">
        <h2 className="shrink-0 font-medium text-xs">
          <T>Web board</T>
        </h2>
        <span className="min-w-0 flex-1 truncate text-muted-foreground text-xs">{url}</span>
        <IconAction label={gt`Reload web board`} onClick={() => setReloads((count) => count + 1)}>
          <RefreshIcon size="sm" refreshing={false} />
        </IconAction>
        <IconAction
          label={gt`Open in browser`}
          onClick={() => void readLocalApi()?.shell.openExternal(url)}
        >
          <ExternalLinkIcon />
        </IconAction>
      </div>
      <iframe
        key={reloads}
        src={url}
        title={gt`Web board`}
        referrerPolicy="no-referrer"
        // oxlint-disable-next-line react/iframe-missing-sandbox -- the board is a page this Mac chose on its own origin; it needs its own storage and API calls
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
        className="min-h-0 w-full flex-1 border-0 bg-background"
      />
    </section>
  );
}
