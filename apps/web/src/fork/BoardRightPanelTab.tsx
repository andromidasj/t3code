import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  CircleAlertIcon,
  HourglassIcon,
  InboxIcon,
  Maximize2Icon,
} from "lucide-react";
import * as Schema from "effect/Schema";
import { useRef, useState, type ComponentProps, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";

import { Button } from "~/components/ui/button";

import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { usePrimarySettings } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useRightPanelStore, type BoardSurface, type BoardSurfacePatch } from "~/rightPanelStore";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { resolveShortcutCommand } from "~/keybindings";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { primaryServerKeybindingsAtom } from "~/state/server";

import {
  boardDeskColors,
  boardItemDomain,
  boardItemView,
  boardProjectKey,
  boardThreadKey,
  buildBoardModel,
  collectBoardToday,
  deskLineageThreads,
  deskProjectKeys,
  findBoardItem,
  boardItemThreadRef,
  findDeskThreadRef,
  findThreadDesk,
  resolveBoardTabDesk,
  boardTodayContext,
  findBoardDoneItem,
  type BoardGrouping,
  type BoardItemRow,
  type BoardRow,
  type BoardThreadInput,
  type BoardThreadRef,
} from "./board.logic";
import { isBlockedUnseen } from "./blockedThread.logic";
import { sidebarBoardRules } from "./runningThreads.logic";
import { useBlockedThreadRules } from "./useBlockedThreadRules";
import { readForkLauncherEdges } from "./useLaunchedLanes";
import { BoardItemDetailPanel } from "./BoardItemDetailPanel";
import { BoardKeysHelp, clickBoardRowFull, findBoardRow, moveBoardRowFocus } from "./boardKeys";
import { useAnsweredBoardData } from "./boardSentAnswers";
import {
  boardItemSequence,
  boardItemStep,
  boardKeyFromEvent,
  boardKeyRegion,
} from "./boardKeys.logic";
import { boardYieldsKeyTo } from "./boardPanel.logic";
import { countFailedBoardJobs } from "./boardJobs";
import { BoardRefreshStatus, IconAction } from "./boardPanels";
import { openBoardPanel } from "./boardPanelStore";
import {
  BoardGroupHeader,
  BoardHeaderMenu,
  BoardItemFold,
  BoardItemListRow,
  BoardSection,
  BoardTagMenus,
  BoardThreadRow,
  TodayRow,
  boardGroupColor,
  boardGroupLabel,
  boardNeedsYouEmpty,
  needsYouLabel,
  boardTodayTimes,
  useBoardGrouping,
  useBoardTagFilter,
} from "./boardRows";
import { BoardScheduledJobsSection, useBoardScheduledJobs } from "./BoardScheduledJobsSection";
import { BOARD_PATH } from "./boardNavigation";
import { askFileFolder, openInboxFile } from "./InboxFileTab";
import { INBOX_PATH, useInboxMode } from "./inboxView";

const BOARD_TAB_VIEWS = ["needs-me", "all", "today", "jobs"] as const;
type BoardTabView = (typeof BOARD_TAB_VIEWS)[number];
const BOARD_TAB_VIEW_KEY = "t3code:fork:board-tab-view";
const BoardTabViewSchema = Schema.Literals(BOARD_TAB_VIEWS);

const toThreadRef = (ref: BoardThreadRef): ScopedThreadRef => ({
  environmentId: EnvironmentId.make(ref.environmentId),
  threadId: ThreadId.make(ref.threadId),
});

/**
 * The bot Board as a tab beside a thread: the thread's own bot's items when it has a desk, else
 * every desk's, and one item's details in place of the list.
 */
export function BoardRightPanelTab(props: {
  readonly threadRef: ScopedThreadRef;
  readonly surface: BoardSurface;
}) {
  const { threadRef, surface } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const inboxMode = useInboxMode();
  const board = useAnsweredBoardData();
  const threads = useVisibleThreadShells();
  const blockedRules = useBlockedThreadRules(threads);
  const projects = useProjects();
  const connectedIds = useConnectedEnvironmentIds();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const [savedGrouping] = useBoardGrouping();
  const [savedTagFilter, setTagFilter] = useBoardTagFilter();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const containerRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useLocalStorage<BoardTabView, BoardTabView>(
    BOARD_TAB_VIEW_KEY,
    "needs-me",
    BoardTabViewSchema,
  );

  const data = board.data;
  const deskColors = boardDeskColors(data);
  const threadDesk = findThreadDesk(data, projects, threads, threadRef);
  const deskSlug = resolveBoardTabDesk(
    surface.scope,
    threadDesk?.slug ?? null,
    data === null ? null : data.desks.map((desk) => desk.slug),
  );
  const desk = deskSlug === null ? null : (data?.desks.find((d) => d.slug === deskSlug) ?? null);
  const projectNames = new Map(
    projects.map((project) => [boardProjectKey(project.environmentId, project.id), project.title]),
  );
  const listedThreads =
    desk === null
      ? threads
      : deskLineageThreads(desk, projects, threads, readForkLauncherEdges(threads));
  const model = buildBoardModel(listedThreads, projectNames, {
    ...sidebarBoardRules,
    blocked: (thread) => isBlockedUnseen(thread, blockedRules),
  });
  const { tagFacets, tagFilter, grouping, items, itemGroups } = boardItemView(
    data,
    deskSlug,
    savedGrouping,
    savedTagFilter,
  );
  // Only the views that show Needs you have items to step through.
  const itemSequence =
    view === "needs-me" || view === "all" ? boardItemSequence(itemGroups, items) : [];
  const openItemKey = surface.itemKey ?? null;
  const itemStep = boardItemStep(itemSequence, openItemKey);
  const today = collectBoardToday(data, deskSlug);
  const jobs = useBoardScheduledJobs(
    connectedIds,
    projectNames,
    desk === null ? null : deskProjectKeys(desk, projects),
  );
  const needsMeCount = model.needsMe.length + items.ready.length;

  const update = (patch: BoardSurfacePatch) =>
    useRightPanelStore.getState().updateBoardSurface(threadRef, patch);
  const openThread = (ref: ScopedThreadRef) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    });
  const openFullBoard = (itemKey: string | null) => {
    if (itemKey !== null) openBoardPanel({ kind: "item", key: itemKey });
    void navigate({ to: BOARD_PATH, search: deskSlug === null ? {} : { boardDesk: deskSlug } });
  };
  const deskThreads = new Map(
    data?.desks.map((entry) => [entry.slug, findDeskThreadRef(entry, projects, threads)]),
  );
  // Another bot's item opens beside that bot's thread, on the same item.
  const handoffFor = (row: BoardItemRow): (() => void) | null => {
    if (row.desk.slug === threadDesk?.slug) return null;
    const found = deskThreads.get(row.desk.slug) ?? null;
    if (found === null) return null;
    const target = toThreadRef(found);
    if (scopedThreadKey(target) === scopedThreadKey(threadRef)) return null;
    return () => {
      useRightPanelStore.getState().openBoard(target, { itemKey: row.key, scope: null });
      openThread(target);
    };
  };

  // Files open beside the Board when they live on this thread's machine, else in the thread
  // that owns them. In Inbox mode an ask opened this tab, so its files are the ask's too
  // (openInboxFile), read from the item's folder on its desk's machine: a Board card in one
  // stays a link, never answering another Space's ask.
  const openFileIn = (found: BoardThreadRef | null, row: BoardItemRow | null) => {
    const target = found === null ? null : toThreadRef(found);
    const folder = row === null ? null : askFileFolder(row.item.path);
    return (path: string, line: number | undefined) => {
      if (inboxMode) {
        const base = folder ?? askFileFolder(path);
        // A relative link with no item folder to read it from names no file.
        if (base === null) return;
        const environmentId = row?.desk.environmentId ?? threadRef.environmentId;
        openInboxFile(threadRef, EnvironmentId.make(environmentId), base, path, line);
        return;
      }
      if (target === null || target.environmentId === threadRef.environmentId) {
        useRightPanelStore.getState().openFile(threadRef, path, line);
        return;
      }
      useRightPanelStore.getState().openFile(target, path, line);
      openThread(target);
    };
  };

  const [openFolds, setOpenFolds] = useState<{
    inProgress: boolean;
    notReady: boolean;
    later: boolean;
  }>({ inProgress: true, notReady: false, later: false });

  // The item replaces the list here, so the row that had focus goes with it; keep focus in the
  // tab so its keys keep working.
  const keepFocusInTab = () => {
    const container = containerRef.current;
    if (container !== null && !container.contains(document.activeElement)) container.focus();
  };
  const showItem = useStableCallback((key: string) => {
    flushSync(() => update({ itemKey: key }));
    keepFocusInTab();
  });
  const openDeskOf = useStableCallback((key: string) => {
    const row = findBoardItem(data, key);
    if (row !== null) handoffFor(row)?.();
  });
  const openRowThread = useStableCallback((thread: BoardThreadInput) =>
    openThread({ environmentId: thread.environmentId, threadId: thread.id }),
  );
  const openDeskFile = useStableCallback((slug: string, path: string, line: number | undefined) =>
    openFileIn(deskThreads.get(slug) ?? null, null)(path, line),
  );
  const backToList = () => {
    const key = openItemKey;
    const inProgress = key !== null && items.inProgress.some((row) => row.key === key);
    const inNotReady = key !== null && items.notReady.some((row) => row.key === key);
    const inLater = key !== null && items.later.some((row) => row.key === key);
    flushSync(() => {
      if (inProgress || inNotReady || inLater) {
        setOpenFolds((current) => ({
          inProgress: current.inProgress || inProgress,
          notReady: current.notReady || inNotReady,
          later: current.later || inLater,
        }));
      }
      update({ itemKey: null });
    });
    const row =
      key === null || containerRef.current === null
        ? null
        : findBoardRow(containerRef.current, key);
    if (row !== null) row.focus();
    else keepFocusInTab();
  };

  // Inbox mode has no Board list (withoutBoardTab): its item's tab closes instead.
  const closeItem = () => useRightPanelStore.getState().closeSurface(threadRef, surface.id);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const container = containerRef.current;
    const target = event.target instanceof Element ? event.target : null;
    if (container === null || isCommandPaletteOpen()) return;
    // Nothing focuses the tab through body; a portal from it (an image preview) is not its region.
    if (boardKeyRegion(document, target, null) === null) return;
    const key = boardKeyFromEvent(event.nativeEvent, target);
    if (
      key === null ||
      boardYieldsKeyTo(resolveShortcutCommand(event.nativeEvent, keybindings), event.nativeEvent)
    )
      return;
    if (key.type === "open-full") {
      if (!clickBoardRowFull(event.nativeEvent)) return;
    } else if (openItemKey === null) {
      if (key.type === "close") return;
      moveBoardRowFocus(container, key.step);
    } else if (key.type === "close") {
      if (inboxMode) closeItem();
      else backToList();
    } else {
      // The arrows scroll the details; the stepper's buttons move between items.
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const containerProps = {
    ref: containerRef,
    tabIndex: -1,
    "data-testid": "board-right-panel-tab",
    "data-board-keys": true,
    onKeyDown,
  };

  if (openItemKey !== null) {
    const row = surface.itemDone === true ? null : findBoardItem(data, openItemKey);
    const itemThread = row === null ? null : boardItemThreadRef(row, projects, threads);
    // An item an ask links shows its images from its desk's machine, as the ask does.
    const itemDesk = row?.desk ?? findBoardDoneItem(data, openItemKey)?.desk;
    const inboxMediaThread =
      !inboxMode || itemDesk === undefined
        ? null
        : boardTodayContext(
            itemDesk,
            findDeskThreadRef(itemDesk, projects, threads),
            threads,
            threadRef.environmentId,
          ).mediaThread;
    const mediaThread = inboxMediaThread ?? itemThread;
    return (
      <div
        {...containerProps}
        className="h-full min-h-0 outline-none [&_button:enabled]:cursor-pointer"
      >
        <BoardItemDetailPanel
          itemKey={openItemKey}
          row={row}
          data={data}
          deskColor={row === null ? undefined : deskColors.get(row.desk.slug)}
          onOpenDesk={row === null ? null : handoffFor(row)}
          markdownEnvironmentId={
            itemThread === null ? threadRef.environmentId : toThreadRef(itemThread).environmentId
          }
          mediaThreadRef={mediaThread === null ? threadRef : toThreadRef(mediaThread)}
          panelRef={threadRef}
          onOpenFile={openFileIn(itemThread, row)}
          onSelectItem={showItem}
          onAnswered={backToList}
          // The Inbox answers an ask only where its Space lists it, through Open as ask.
          readOnly={inboxMode}
          // The Inbox steps through its own order; the Board's would mix the two.
          step={inboxMode ? null : itemStep}
          leading={
            inboxMode ? null : (
              <Button size="xs" variant="ghost" className="-ml-2 shrink-0" onClick={backToList}>
                <ArrowLeftIcon />
                <T context="returns from a board item to the board list">Board</T>
              </Button>
            )
          }
          actions={
            <>
              {inboxMode && row !== null ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  onClick={() =>
                    void navigate({ to: INBOX_PATH, search: { inboxFind: openItemKey } })
                  }
                >
                  <InboxIcon />
                  <T context="opens a board item as an ask in the Inbox">Open as ask</T>
                </Button>
              ) : null}
              <IconAction label={gt`Open full Board`} onClick={() => openFullBoard(openItemKey)}>
                <Maximize2Icon />
              </IconAction>
            </>
          }
        />
      </div>
    );
  }

  const itemRow = ({ key, desk: owner, item }: BoardItemRow, heading?: BoardGrouping) => (
    <BoardItemListRow
      key={key}
      itemKey={key}
      item={item}
      deskName={owner.name}
      color={deskColors.get(owner.slug)}
      domainLabel={boardItemDomain(owner, item)?.label ?? null}
      showDesk={deskSlug === null}
      heading={heading}
      selected={false}
      hasDeskThread={handoffFor({ key, desk: owner, item }) !== null}
      onOpen={showItem}
      onOpenDesk={openDeskOf}
    />
  );
  const ownThreadKey = boardThreadKey({
    environmentId: threadRef.environmentId,
    id: threadRef.threadId,
  });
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
        selected={key === ownThreadKey}
        state={state}
        onOpen={openRowThread}
      />
    );
  };
  const headedGroups = itemGroups.some((group) => group.id !== null);
  const liveRows = model.needsMe.map((row) => threadRow(row, row.urgency));
  const folds =
    items.inProgress.length + items.notReady.length + items.later.length === 0 ? null : (
      <>
        {items.inProgress.length === 0 ? null : (
          <BoardItemFold
            label={gt({ context: "board fold of answered items a bot is working on" })`In progress`}
            icon={<HourglassIcon />}
            rows={items.inProgress}
            selectedKey={null}
            open={openFolds.inProgress}
            onOpenChange={(open) => setOpenFolds((current) => ({ ...current, inProgress: open }))}
            renderRow={itemRow}
          />
        )}
        {items.notReady.length === 0 ? null : (
          <BoardItemFold
            label={gt({ context: "board fold of items with nothing to do yet" })`Not ready`}
            icon={<CircleAlertIcon />}
            rows={items.notReady}
            selectedKey={null}
            open={openFolds.notReady}
            onOpenChange={(open) => setOpenFolds((current) => ({ ...current, notReady: open }))}
            renderRow={itemRow}
          />
        )}
        {items.later.length === 0 ? null : (
          <BoardItemFold
            label={gt({ context: "board fold of items parked for later" })`Later`}
            rows={items.later}
            selectedKey={null}
            open={openFolds.later}
            onOpenChange={(open) => setOpenFolds((current) => ({ ...current, later: open }))}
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
            {group.rows.map((row) => itemRow(row, grouping))}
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
  const todayTimes = boardTodayTimes(today, timestampFormat);
  const todaySection =
    board.source === null ? null : (
      <BoardSection
        title={gt({ context: "board section, what the bots did today" })`Today`}
        count={today.length}
        empty={today.length === 0 ? gt`Nothing logged today.` : null}
      >
        {today.map((row, index) => {
          const found = deskThreads.get(row.desk.slug) ?? null;
          const deskThread = found === null ? threadRef : toThreadRef(found);
          return (
            <TodayRow
              key={row.key}
              text={row.event.text}
              desk={row.desk.slug}
              deskName={deskSlug === null ? row.desk.name : null}
              color={deskColors.get(row.desk.slug)}
              time={todayTimes?.[index] ?? null}
              environmentId={deskThread.environmentId}
              mediaThreadKey={scopedThreadKey(deskThread)}
              panelKey={scopedThreadKey(threadRef)}
              onOpenFile={openDeskFile}
            />
          );
        })}
      </BoardSection>
    );
  const failedJobs = countFailedBoardJobs(jobs.rows);

  return (
    <div
      {...containerProps}
      className="flex h-full min-h-0 flex-col outline-none [&_button:enabled]:cursor-pointer"
    >
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-3 py-1.5">
        {threadDesk !== null ? (
          <BoardHeaderMenu
            compact
            label={gt`Board scope`}
            value={deskSlug === threadDesk.slug ? "desk" : "all"}
            onChange={(value) => update({ scope: value === "all" ? "all" : null })}
            options={[
              { value: "desk", label: threadDesk.name },
              { value: "all", label: gt`All bots` },
            ]}
          />
        ) : data !== null && data.desks.length > 1 ? (
          <BoardHeaderMenu
            label={gt({ context: "board tab bot filter" })`Bot`}
            value={deskSlug ?? "all"}
            onChange={(value) => update({ scope: value })}
            options={[
              { value: "all", label: gt`All bots` },
              ...data.desks.map((entry) => ({ value: entry.slug, label: entry.name })),
            ]}
          />
        ) : null}
        <div className="min-w-0 flex-1" />
        <BoardHeaderMenu
          label={gt({ context: "board view menu" })`View`}
          value={view}
          onChange={setView}
          options={[
            {
              value: "needs-me",
              label: needsYouLabel(gt),
              detail: needsMeCount,
              warn: model.needsMe.length > 0,
            },
            { value: "all", label: gt({ context: "board view" })`All` },
            ...(board.source === null
              ? []
              : [
                  {
                    value: "today" as const,
                    label: gt({ context: "board view, what the bots did today" })`Today`,
                    detail: today.length,
                  },
                ]),
            {
              value: "jobs",
              label: gt({ context: "board view, scheduled tasks" })`Jobs`,
              ...(failedJobs > 0
                ? { detail: gt`${{ count: failedJobs }} failed`, error: true }
                : { detail: jobs.rows.length }),
            },
          ]}
        />
        <BoardKeysHelp />
        <BoardRefreshStatus
          board={board}
          onConnect={() => void navigate({ to: "/settings/labs" })}
        />
        <IconAction label={gt`Open full Board`} onClick={() => openFullBoard(null)}>
          <Maximize2Icon />
        </IconAction>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1">
        <div className="chat-content-lane flex flex-col gap-5 py-3">
          {view === "needs-me" || view === "all" ? (
            <div className="mx-2 flex flex-wrap gap-1.5 empty:hidden">
              <BoardTagMenus facets={tagFacets} filter={tagFilter} onChange={setTagFilter} />
            </div>
          ) : null}
          {view === "needs-me" || view === "all" ? needsMeSection : null}
          {view === "all" ? runningSection : null}
          {view === "all" || view === "today" ? todaySection : null}
          {view === "all" || view === "jobs" ? (
            <BoardScheduledJobsSection rows={jobs.rows} collapsible={view === "all"} />
          ) : null}
        </div>
      </div>
    </div>
  );
}
