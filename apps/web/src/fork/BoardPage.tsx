import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  CircleAlertIcon,
  ExternalLinkIcon,
  FileTextIcon,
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
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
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
  boardDeskColors,
  boardDeskCounts,
  boardProjectKey,
  boardTagFacets,
  boardRunningSince,
  boardThreadKey,
  buildBoardModel,
  collectBoardToday,
  deskProjectKeys,
  findBoardItem,
  findDeskThreadRef,
  groupBoardItems,
  isBoardTagFilterActive,
  plainBoardText,
  rankBoardItems,
  resolveBoardGrouping,
  resolveBoardTagFilter,
  type BoardItemRow,
  type BoardSearch,
  type BoardThreadInput,
  type BoardThreadRef,
  type BoardView,
} from "./board.logic";
import { useBoardData, type BoardDataHandle } from "./boardData";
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
  BoardTagChips,
  BoardThreadRow,
  TodayRow,
  UrgencyBadge,
  UrgencyDot,
  boardGroupColor,
  boardGroupLabel,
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
  const { boardUrl } = useForkSettings();
  const board = useBoardData(boardUrl);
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

  const data = board.data;
  const deskColors = boardDeskColors(data);
  const deskCounts = boardDeskCounts(data);
  const deskThreads = new Map(
    (data?.desks ?? []).map((desk) => [desk.slug, findDeskThreadRef(desk, projects, threads)]),
  );
  const filterDesk =
    search.boardDesk === undefined
      ? null
      : (data?.desks.find((desk) => desk.slug === search.boardDesk) ?? null);
  const filterProjectKeys = filterDesk === null ? null : deskProjectKeys(filterDesk, projects);
  const listedThreads =
    filterProjectKeys === null
      ? threads
      : threads.filter((thread) =>
          filterProjectKeys.has(boardProjectKey(thread.environmentId, thread.projectId)),
        );

  const projectNames = new Map(
    projects.map((project) => [boardProjectKey(project.environmentId, project.id), project.title]),
  );
  const environmentLabels = new Map(
    environments.map((environment) => [environment.environmentId as string, environment.label]),
  );
  const showEnvironment = environments.length > 1;
  const model = buildBoardModel(listedThreads, projectNames);
  const jobs = useBoardScheduledJobs(connectedIds, projectNames, filterProjectKeys);
  const tagFacets = boardTagFacets(data, filterDesk?.slug ?? null);
  const tagFilter = resolveBoardTagFilter(savedTagFilter, tagFacets);
  const grouping = resolveBoardGrouping(savedGrouping, tagFacets.domains.length > 0);
  const items = rankBoardItems(data, filterDesk?.slug ?? null, tagFilter);
  const today = collectBoardToday(data, filterDesk?.slug ?? null);
  // One count everywhere: live threads waiting on the user plus ready Board items.
  const needsMeCount = model.needsMe.length + items.ready.length;
  const itemGroups = groupBoardItems(items.ready, grouping, data);
  const primaryConnectedId = connectedIds[0] ?? null;

  const view: BoardView =
    search.boardView === "web" && webUrl === null ? "all" : (search.boardView ?? "all");
  // Only the views that show Needs me have items to step through.
  const itemSequence =
    view === "all" || view === "needs-me" ? boardItemSequence(itemGroups, items) : [];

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
    if (list === null || key === null || key.type === "close") return;
    if (key.type === "open-full") {
      if (clickBoardRowFull(event)) event.preventDefault();
      return;
    }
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
    if (isCommandPaletteOpen()) return;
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
    if (event.defaultPrevented) return;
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
      // A key the user bound to a command keeps it.
      if (command === null) onBoardKey(event);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (action.type === "toggle") togglePanel();
    else if (action.type === "activate") panelModel.activate(action.tabId);
    else if (panelModel.pullRequests.some((surface) => surface.id === panelModel.activeTabId)) {
      // Like the Issues page, closing takes the pull request tab first.
      panelModel.closePullRequest(panelModel.activeTabId ?? "");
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
    showDomain: grouping !== "domain",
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
  const folds =
    items.notReady.length + items.later.length === 0 ? null : (
      <>
        {items.notReady.length === 0 ? null : (
          <BoardItemFold
            label={gt("Not ready", { $context: "board fold of items with nothing to do yet" })}
            icon={<CircleAlertIcon className="size-3.5 text-warning" />}
            rows={items.notReady}
            selectedKey={activeItemKey}
            rowProps={itemRowProps}
          />
        )}
        {items.later.length === 0 ? null : (
          <BoardItemFold
            label={gt("Later", { $context: "board fold of items parked for later" })}
            rows={items.later}
            selectedKey={activeItemKey}
            rowProps={itemRowProps}
          />
        )}
      </>
    );
  const needsMeSection = (
    <BoardSection
      title={gt("Needs me")}
      count={needsMeCount}
      empty={
        needsMeCount > 0
          ? null
          : isBoardTagFilterActive(tagFilter)
            ? gt("Nothing here matches the filters.")
            : folds === null
              ? gt("Nothing is waiting on you.")
              : gt("Nothing is ready for you right now.")
      }
      footer={folds}
    >
      {liveRows.length > 0 && headedGroups ? (
        <BoardGroupHeader label={gt("Live threads")} count={liveRows.length}>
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
              <BoardItemListRow key={row.key} {...itemRowProps(row)} />
            ))}
          </BoardGroupHeader>
        ),
      )}
    </BoardSection>
  );

  const runningSection = (
    <BoardSection
      title={gt("Running now")}
      count={model.running.length}
      empty={model.running.length === 0 ? gt("No threads are running.") : null}
    >
      {model.running.map((row) => (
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
        title={gt("Today", { $context: "board section, what the bots did today" })}
        count={today.length}
        empty={today.length === 0 ? gt("Nothing logged today yet.") : null}
      >
        {today.map((row) => (
          <TodayRow
            key={row.key}
            row={row}
            color={deskColors.get(row.desk.slug)}
            showDesk={filterDesk === null}
            time={formatShortTimestamp(row.event.t, timestampFormat)}
            environmentId={primaryConnectedId}
            mediaThreadRef={mediaThreadFor(row.desk.slug, primaryConnectedId)}
            panelRef={linksRef}
          />
        ))}
      </BoardSection>
    );

  const pinnedSection =
    model.pinned.length === 0 ? null : (
      <BoardSection title={gt("Pinned")} count={model.pinned.length} empty={null}>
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

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="relative flex min-h-0 flex-1">
        <div className="@container/board flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
          <WorkspacePageHeader
            electron={isElectron}
            reserveNativeControls={!panelOpen}
            className="relative bg-background"
          >
            <Button
              size="sm"
              variant="ghost"
              className="-ml-1.5 shrink-0 [-webkit-app-region:no-drag]"
              onClick={() => void leaveBoard()}
            >
              <ArrowLeftIcon />
              <T context="leaves the board for the last open thread">Back</T>
            </Button>
            <WorkspaceBreadcrumb ariaLabel={gt("Board breadcrumb")} className="shrink-0">
              <WorkspaceBreadcrumbItem current>
                <h1 className="truncate">
                  <T context="page title, board of threads that need the user">Board</T>
                </h1>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
            <Badge variant="secondary" size="sm" className="hidden shrink-0 @4xl/board:inline-flex">
              {connectedIds.length === 1
                ? gt("1 environment")
                : gt("{count} environments", { count: connectedIds.length })}
            </Badge>
            <BoardSyncStatus
              board={board}
              onConnect={() => void navigate({ to: "/settings/labs" })}
            />
            <div className="min-w-0 flex-1" />
            <div
              className="flex min-w-0 items-center gap-2 [-webkit-app-region:no-drag]"
              data-workspace-titlebar-controls
            >
              <BoardHeaderMenu
                label={gt("View", { $context: "board view menu" })}
                value={view}
                onChange={(value) =>
                  updateSearch({ boardView: value === "all" ? undefined : value })
                }
                options={[
                  { value: "all", label: gt("All", { $context: "board view" }) },
                  {
                    value: "needs-me",
                    label: gt("Needs me"),
                    detail: needsMeCount,
                    warn: model.needsMe.length > 0,
                  },
                  {
                    value: "running",
                    label: gt("Running", { $context: "board view" }),
                    detail: model.running.length,
                  },
                  ...(board.source === null
                    ? []
                    : [
                        {
                          value: "today" as const,
                          label: gt("Today", { $context: "board view, what the bots did today" }),
                          detail: today.length,
                        },
                      ]),
                  ...(jobs.total === 0 && view !== "jobs"
                    ? []
                    : [
                        {
                          value: "jobs" as const,
                          label: gt("Jobs", { $context: "board view, scheduled tasks" }),
                          ...(countFailedBoardJobs(jobs.rows) > 0
                            ? {
                                detail: gt("{count} failed", {
                                  count: countFailedBoardJobs(jobs.rows),
                                }),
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
                          label: gt("Web", {
                            $context: "board view, the bot board's own web page",
                          }),
                        },
                      ]),
                ]}
              />
              {view === "web" ? null : <BoardKeysHelp />}
              {view === "all" || view === "needs-me" ? (
                <BoardHeaderMenu
                  label={gt("Group", { $context: "board grouping menu" })}
                  value={grouping}
                  onChange={setGrouping}
                  options={[
                    { value: "priority", label: gt("Priority", { $context: "board grouping" }) },
                    { value: "type", label: gt("Type", { $context: "board grouping" }) },
                    { value: "bot", label: gt("Bot", { $context: "board grouping" }) },
                    ...(tagFacets.domains.length === 0
                      ? []
                      : [
                          {
                            value: "domain" as const,
                            label: gt("Domain", { $context: "board grouping" }),
                          },
                        ]),
                    { value: "flat", label: gt("Flat", { $context: "board grouping" }) },
                  ]}
                />
              ) : null}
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
                rightPanelUnavailableLabel={gt("Select an item or thread first")}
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
              className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto"
            >
              <WorkspacePageContainer width="expanded" className="min-h-full gap-6">
                <div className="mx-2 flex flex-col gap-1.5 empty:hidden">
                  {deskCounts.length > 1 ? (
                    <ToggleGroup
                      aria-label={gt("Filter by bot")}
                      variant="default"
                      size="xs"
                      className="flex-wrap"
                      value={[filterDesk?.slug ?? "all"]}
                      onValueChange={(next) => {
                        const value = next[0];
                        if (value === undefined) return;
                        updateSearch({ boardDesk: value === "all" ? undefined : value });
                      }}
                    >
                      <Toggle value="all" variant="pill">
                        <T context="board filter for every bot's items">All bots</T>
                      </Toggle>
                      {deskCounts.map(({ desk, count }) => (
                        <Toggle key={desk.slug} value={desk.slug} variant="pill">
                          <span
                            aria-hidden
                            className="size-2 rounded-full"
                            style={{ background: deskColors.get(desk.slug) }}
                          />
                          {desk.name}
                          <span
                            className={cn(
                              "tabular-nums",
                              count === 0 ? "text-muted-foreground/60" : "text-muted-foreground",
                            )}
                          >
                            {count}
                          </span>
                        </Toggle>
                      ))}
                    </ToggleGroup>
                  ) : null}
                  {view === "all" || view === "needs-me" ? (
                    <BoardTagChips facets={tagFacets} filter={tagFilter} onChange={setTagFilter} />
                  ) : null}
                </div>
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
                title: gt("Details", { $context: "board item panel tab" }),
                ...(selectedItem === null
                  ? {}
                  : { tooltip: plainBoardText(selectedItem.item.ask) }),
                icon: <FileTextIcon />,
              },
              [BOARD_CHAT_TAB]: {
                title: gt("Bot chat", { $context: "board item panel tab, the desk bot's thread" }),
                ...(selectedItem === null
                  ? {}
                  : { tooltip: gt("{desk}'s thread", { desk: selectedItem.desk.name }) }),
                icon: <MessageSquareIcon />,
              },
              [BOARD_THREAD_TAB]: {
                title: selectedThreadTitle(selection, threads) ?? gt("Thread"),
                icon: <MessageSquareIcon />,
              },
            }}
            actions={
              <>
                {selection.kind === "thread" ||
                (panelModel.activeTabId === BOARD_CHAT_TAB && selectedDeskThread !== null) ? (
                  <IconAction
                    label={gt("Open full thread")}
                    onClick={() => {
                      if (selection.kind === "thread") openFullThread(selection);
                      else if (selectedDeskThread !== null) openFullThread(selectedDeskThread);
                    }}
                  >
                    <ArrowUpRightIcon />
                  </IconAction>
                ) : null}
                <IconAction label={gt("Close panel")} onClick={closeBoardPanel}>
                  <XIcon />
                </IconAction>
              </>
            }
            renderTab={(tabId) => {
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
                    markdownEnvironmentId={hostRef?.environmentId ?? null}
                    mediaThreadRef={mediaThreadFor(
                      selectedItem?.desk.slug ?? null,
                      hostRef?.environmentId ?? null,
                    )}
                    panelRef={hostRef}
                    onSelectItem={openItem}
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
    board.data?.built
      ? gt("Built {when}", { when: new Date(board.data.built).toLocaleString() })
      : null,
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
          {details || gt("Bot board")}
        </TooltipPopup>
      </Tooltip>
      <IconAction label={gt("Refresh bot board")} onClick={board.refresh}>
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
        <IconAction label={gt("Reload web board")} onClick={() => setReloads((count) => count + 1)}>
          <RefreshIcon size="sm" refreshing={false} />
        </IconAction>
        <IconAction
          label={gt("Open in browser")}
          onClick={() => void readLocalApi()?.shell.openExternal(url)}
        >
          <ExternalLinkIcon />
        </IconAction>
      </div>
      <iframe
        key={reloads}
        src={url}
        title={gt("Web board")}
        referrerPolicy="no-referrer"
        // oxlint-disable-next-line react/iframe-missing-sandbox -- the board is a page this Mac chose on its own origin; it needs its own storage and API calls
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
        className="min-h-0 w-full flex-1 border-0 bg-background"
      />
    </section>
  );
}
