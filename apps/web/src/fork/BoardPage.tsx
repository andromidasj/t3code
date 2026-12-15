import { BoardItemAnswer } from "./BoardItemAnswer";
import { BoardHome, BoardHomeCustomize } from "./BoardHome";
import { homeScopeLabel, metricHistoryScope } from "./homeMetricsFile";
import { filterSpaceThreads } from "./spacesView.logic";
import { useSpaceScope } from "./useSpaceScope";
import { BoardMapView } from "./BoardMapView";
import { parseBoardFile, useBoardEnvironment } from "./boardSource";
import { useAtomValue } from "@effect/atom-react";
import { parseScopedProjectKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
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
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { PanelLayoutControls } from "~/components/chat/PanelLayoutControls";
import { RelativeTime } from "~/components/RelativeTime";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { SidebarInset } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";

import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { isElectron } from "~/env";
import { usePrimarySettings } from "~/hooks/useSettings";
import { resolveShortcutCommand, shortcutLabelForCommand } from "~/keybindings";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { usePanelAnimationSettings, usePanelPresence } from "~/panelAnimations";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { formatShortTimestamp } from "~/timestampFormat";

import {
  boardForEnvironment,
  boardForSpace,
  boardViewSearch,
  boardDeskColors,
  boardItemView,
  boardDeskCounts,
  boardProjectKey,
  boardRunningSince,
  boardThreadKey,
  buildBoardModel,
  collectBoardToday,
  deskProjectKeys,
  findBoardItem,
  boardItemThreadRef,
  findDeskThreadRef,
  plainBoardText,
  type BoardItemRow,
  type BoardSearch,
  type BoardThreadInput,
  type BoardThreadRef,
  type BoardView,
  deskLineageThreads,
} from "./board.logic";
import { sidebarBoardRules } from "./runningThreads.logic";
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
  TodayRow,
  UrgencyBadge,
  UrgencyDot,
  boardGroupColor,
  boardGroupLabel,
  boardNeedsMeEmpty,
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

export function BoardPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const leaveBoard = useLeaveBoard();
  const search = useSearch({ from: "/_chat/board" });
  const { boardUrl, boardFileProject } = useForkSettings();
  const board = useAnsweredBoardData();
  const webUrl = normalizeBoardUrl(boardUrl);
  const threads = useVisibleThreadShells();
  const projects = useProjects();
  const { environments } = useEnvironments();
  const connectedIds = useConnectedEnvironmentIds();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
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
  const data = boardForSpace(
    boardForEnvironment(
      board.data,
      scopeId,
      projects,
      parseScopedProjectKey(boardFileProject)?.environmentId ??
        parseBoardFile(board.source ?? "")?.environmentId,
    ),
    projects,
    space,
  );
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
  const model = buildBoardModel(listedThreads, projectNames, sidebarBoardRules);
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
  const useChatWidth = view !== "map" && view !== "home";
  // Only the views that show Needs me have items to step through.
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

  const openThread: ThreadOpener = (thread, full) => {
    if (full) {
      openFullThread({ environmentId: thread.environmentId, threadId: thread.id });
      return;
    }
    openSelection(
      { kind: "thread", environmentId: thread.environmentId, threadId: thread.id },
      BOARD_THREAD_TAB,
    );
  };

  const openItem = (key: string) => openSelection({ kind: "item", key }, BOARD_DETAILS_TAB);
  const deskOpener = (row: BoardItemRow) => {
    const ref = deskThreads.get(row.desk.slug) ?? null;
    return ref === null ? null : () => openFullThread(ref);
  };

  const togglePanel = () => {
    if (panelOpen) closeBoardPanel();
    else reopenBoardPanel();
  };

  // The row of what the panel showed, once Escape closed it and took focus with it.
  const returnFocusToSelectedRow = () => {
    const list = listRef.current;
    const key = selectedItemKey ?? selectedThreadKey;
    if (list === null || key === null || list.contains(document.activeElement)) return;
    findBoardRow(list, key)?.focus();
  };

  // j/k and the arrows: with an item open they step to the next or previous item; otherwise they
  // move focus down the list for Enter to open. Arrows only from the list, so the details scroll.
  const onBoardKey = (event: KeyboardEvent) => {
    const list = listRef.current;
    const target = event.target instanceof Element ? event.target : null;
    // Only from the list, the open item's details or nowhere; a PR guide or chat keeps its keys.
    const region = boardKeyRegion(document, target, list);
    if (region === null) return;
    const key = boardKeyFromEvent(event, target);
    if (
      key?.type === "close" &&
      view === "map" &&
      search.boardNode &&
      !panelOpen &&
      !boardOverlayOpen(document)
    ) {
      event.preventDefault();
      updateSearch({ boardNode: undefined });
      return;
    }
    if (list === null || key === null || key.type === "close") return;
    if (key.type === "open-full") {
      if (clickBoardRowFull(event)) event.preventDefault();
      return;
    }
    if (view === "map") return;
    const fromList = region === list;
    if (key.arrow && !fromList) return;
    event.preventDefault();
    if (panelOpen && itemStep !== null) {
      const nextKey = key.step === 1 ? itemStep.nextKey : itemStep.previousKey;
      if (nextKey === null) return;
      flushSync(() => openItem(nextKey));
      const row = findBoardRow(list, nextKey);
      if (fromList) row?.focus();
      else row?.scrollIntoView({ block: "nearest" });
      return;
    }
    moveBoardRowFocus(list, key.step);
  };

  const onPanelKeyDown = useEffectEvent((event: KeyboardEvent) => {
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
  });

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

  const rowProps = {
    showEnvironment,
    environmentLabels,
    selectedKey: panelOpen ? selectedThreadKey : null,
    onOpen: openThread,
  };
  const activeItemKey = panelOpen ? selectedItemKey : null;
  const itemRowProps = (row: BoardItemRow) => ({
    row,
    color: deskColors.get(row.desk.slug),
    showDesk: filterDesk === null,
    showDomain: true,
    selected: row.key === activeItemKey,
    onOpen: () => openItem(row.key),
    onOpenDesk: deskOpener(row),
  });

  const headedGroups = itemGroups.some((group) => group.id !== null);
  const liveRows = model.needsMe.map((row) => (
    <BoardThreadRow
      key={boardThreadKey(row.thread)}
      row={row}
      {...rowProps}
      leading={<UrgencyDot urgency={row.urgency} />}
      status={<UrgencyBadge urgency={row.urgency} />}
      timestamp={row.thread.updatedAt}
    />
  ));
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
            icon={<HourglassIcon className="size-3.5 text-info" />}
            reveal={revealFold("working")}
            rows={items.inProgress}
            selectedKey={activeItemKey}
            rowProps={itemRowProps}
            defaultOpen
          />
        )}
        {items.notReady.length === 0 ? null : (
          <BoardItemFold
            label={gt({ context: "board fold of items with nothing to do yet" })`Not ready`}
            icon={<CircleAlertIcon className="size-3.5 text-warning" />}
            rows={items.notReady}
            selectedKey={activeItemKey}
            rowProps={itemRowProps}
          />
        )}
        {items.later.length === 0 ? null : (
          <BoardItemFold
            label={gt({ context: "board fold of items parked for later" })`Later`}
            reveal={revealFold("later")}
            rows={items.later}
            selectedKey={activeItemKey}
            rowProps={itemRowProps}
          />
        )}
      </>
    );
  const needsMeSection = (
    <BoardSection
      title={gt`Needs me`}
      count={needsMeCount}
      empty={boardNeedsMeEmpty(gt, needsMeCount, tagFilter, folds !== null)}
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
          group.rows.map((row) => <BoardItemListRow key={row.key} {...itemRowProps(row)} />)
        ) : (
          <BoardGroupHeader
            key={group.id}
            label={boardGroupLabel(group, gt)}
            color={boardGroupColor(group, deskColors)}
            count={group.rows.length}
          >
            {group.rows.map((row) => (
              <BoardItemListRow
                key={row.key}
                {...itemRowProps(row)}
                showDomain={grouping !== "domain"}
              />
            ))}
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
      {(view === "home" ? model.running.slice(0, 3) : model.running).map((row) => (
        <BoardThreadRow
          key={boardThreadKey(row.thread)}
          row={row}
          {...rowProps}
          leading={<Spinner size="sm" tone="muted" />}
          timestamp={boardRunningSince(row.thread)}
        />
      ))}
    </BoardSection>
  );

  const todaySection =
    board.source === null ? null : (
      <BoardSection
        title={gt({ context: "board section, what the bots did today" })`Today`}
        count={today.length}
        empty={today.length === 0 ? gt`Nothing logged today yet.` : null}
      >
        {(view === "home" ? today.slice(0, 4) : today).map((row) => (
          <TodayRow
            key={row.key}
            row={row}
            color={deskColors.get(row.desk.slug)}
            showDesk={filterDesk === null}
            time={formatShortTimestamp(row.event.t, timestampFormat)}
            environmentId={mediaThreadFor(row.desk.slug, primaryConnectedId)?.environmentId ?? null}
            mediaThreadRef={mediaThreadFor(row.desk.slug, primaryConnectedId)}
            panelRef={linksRef}
            onOpenFile={openFileIn(deskThreads.get(row.desk.slug))}
          />
        ))}
      </BoardSection>
    );

  const pinnedSection =
    model.pinned.length === 0 ? null : (
      <BoardSection title={gt`Pinned`} count={model.pinned.length} empty={null}>
        {model.pinned.map((row) => (
          <BoardThreadRow
            key={boardThreadKey(row.thread)}
            row={row}
            {...rowProps}
            timestamp={row.thread.updatedAt}
          />
        ))}
      </BoardSection>
    );

  const sourceKey = boardFileProject
    ? [boardFileProject, board.source]
    : (board.source ?? "").split(/[?#]/)[0];
  const source = JSON.stringify([sourceKey, scopeId]);
  const scope = JSON.stringify([source, filterDesk?.slug]);
  const openView = (boardView: BoardView) => {
    closeBoardPanel();
    updateSearch({
      ...boardViewSearch(search, boardView),
      boardNode: undefined,
      boardGoal: undefined,
    });
  };
  const map = (
    <BoardMapView
      key={JSON.stringify([view, scope, tagFilter])}
      panelOpen={panelOpen}
      source={source}
      goalKey={search.boardGoal}
      onGoal={(boardGoal) => {
        closeBoardPanel();
        updateSearch({ boardView: "map", boardNode: undefined, boardGoal });
      }}
      selectedKey={search.boardNode}
      data={data}
      scope={scope}
      desk={filterDesk?.slug ?? null}
      tags={tagFilter}
      onOpen={openItem}
      onExpand={(boardNode) => {
        closeBoardPanel();
        updateSearch({ ...boardViewSearch(search, "map"), boardNode });
      }}
    />
  );
  const selectedEnvironment = environments.find((e) => e.environmentId === scopeId);
  const allLabel = gt`All environments`;
  return (
    <SidebarInset className="[&_button:enabled:not([aria-disabled=true])]:cursor-pointer [&_summary]:cursor-pointer h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="relative flex min-h-0 flex-1">
        <div className="@container/board flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
          <WorkspacePageHeader
            electron={isElectron}
            reserveNativeControls={!panelOpen}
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
                      if (value === "home" || value === "map" || view === "home" || view === "map")
                        openView(value);
                      else updateSearch(boardViewSearch(search, value));
                    }}
                    options={[
                      { value: "home", label: gt`Home` },
                      { value: "map", label: gt`Project map` },
                      { value: "all", label: gt({ context: "board view" })`All work` },
                      {
                        value: "needs-me",
                        label: gt`Needs me`,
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
              {view === "web" || view === "map" ? null : <BoardKeysHelp />}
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
                view === "map"
                  ? "flex min-h-0 flex-1 flex-col"
                  : "topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto",
                useChatWidth && "px-4 sm:px-6",
              )}
            >
              <WorkspacePageContainer
                width="expanded"
                className={cn(
                  "gap-4 px-4 pt-4 sm:px-6",
                  view === "map" ? "min-h-0 max-w-none flex-1 pb-5" : "min-h-full max-w-[1280px]",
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
                        boardNode: undefined,
                        boardGoal: undefined,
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
                          label: desk.name,
                          ...(view === "map" ? {} : { detail: count }),
                        })),
                      ]}
                      onChange={(value) => {
                        closeBoardPanel();
                        updateSearch({
                          boardDesk: value || undefined,
                          boardNode: undefined,
                          boardGoal: undefined,
                        });
                      }}
                    />
                  )}
                  {(view === "home" ||
                    (view === "map" && !search.boardGoal) ||
                    view === "needs-me" ||
                    view === "all") && (
                    <BoardTagMenus
                      showCounts={view !== "map"}
                      facets={tagFacets}
                      filter={tagFilter}
                      onChange={(filter) => {
                        setTagFilter(filter);
                        if (search.boardNode) updateSearch({ boardNode: undefined });
                      }}
                    />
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
                {view === "map" && map}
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
                    openNode={(boardNode) => {
                      closeBoardPanel();
                      updateSearch({ ...boardViewSearch(search, "map"), boardNode });
                    }}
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
                      (board.source === null || (board.data !== null && !board.error))
                    }
                    openThread={(thread) => openThread(thread, false)}
                    open={openView}
                    decisions={
                      <BoardSection
                        title={gt`Needs me`}
                        count={needsMeCount}
                        empty={needsMeCount === 0 ? gt`Nothing is waiting on you.` : null}
                        footer={
                          needsMeCount > 3 ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openView("needs-me")}
                            >{gt`Show all`}</Button>
                          ) : null
                        }
                      >
                        {liveRows.slice(0, 3).map((row, index) => (
                          <div
                            key={row.key}
                            className={
                              index === 0
                                ? "rounded-xl border border-board-decision/20 bg-board-decision/6 py-1"
                                : ""
                            }
                          >
                            {row}
                          </div>
                        ))}
                        {items.ready
                          .slice(0, Math.max(0, 3 - liveRows.length))
                          .map((row, index) => {
                            const lead = index === 0 && liveRows.length === 0;
                            return (
                              <div
                                key={row.key}
                                className={
                                  lead
                                    ? "rounded-xl border border-board-blocked/25 bg-linear-to-br from-board-blocked/12 to-board-blocked/4 p-2"
                                    : "py-1"
                                }
                              >
                                <BoardItemListRow brief featured={lead} {...itemRowProps(row)} />
                                {lead && !panelOpen && row.item.options.length > 0 && (
                                  <div className="px-2 pt-3 pb-2">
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
                    today={today.length ? todaySection : null}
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
                  <IconAction
                    label={gt`Open full thread`}
                    onClick={() => {
                      if (selection.kind === "thread") openFullThread(selection);
                      else if (selectedDeskThread !== null) openFullThread(selectedDeskThread);
                    }}
                  >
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
                      selectedDeskThread === null ? null : () => openFullThread(selectedDeskThread)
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
        ) : null}
      </div>
    </SidebarInset>
  );
}

const BOARD_LINKS_SELECTION: BoardPanelSelection = { kind: "links" };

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
    board.resolvedUrl,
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
