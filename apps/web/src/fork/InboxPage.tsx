import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { Navigate, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  AlarmClockIcon,
  ArchiveIcon,
  ArrowUpRightIcon,
  BotIcon,
  CircleCheckIcon,
  EllipsisIcon,
  FolderKanbanIcon,
  HandIcon,
  InboxIcon,
  KeyRoundIcon,
  LinkIcon,
  ListChecksIcon,
  ListFilterIcon,
  ListTodoIcon,
  MessageCircleQuestionMarkIcon,
  MessageSquareIcon,
  SearchIcon,
  SendIcon,
  ShieldQuestionMarkIcon,
  SplitIcon,
  SquarePenIcon,
  TriangleAlertIcon,
  XIcon,
  PlugIcon,
  type LucideIcon,
} from "lucide-react";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { shallow } from "zustand/shallow";

import { PullRequestListGhost } from "~/components/pullRequest/PullRequestGhosts";
import { draftPenClassName } from "~/components/sidebar/SidebarThreadRow";
import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Button } from "~/components/ui/button";
import { MenuItem, MenuSeparator } from "~/components/ui/menu";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { SidebarInset } from "~/components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { queuedRunEditDraftId, useThreadHasUnsentDraft } from "~/composerDraftStore";
import { isElectron } from "~/env";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import {
  inboxAskPanelRef,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { useQuietThreadShells } from "~/state/entities";
import { useEnvironments } from "~/state/environments";

import { toastAskGone } from "./askCitation";
import {
  boardAskState,
  deskAsksRead,
  boardItemDomain,
  findBoardItem,
  plainBoardText,
  type BoardItemRow,
} from "./board.logic";
import { askListLine } from "./askTurns.logic";
import { boardThreadLinkRef, readableBoardAnswer } from "./boardAnswer.logic";
import { useHasBoardReplyDraft } from "./BoardItemAnswer";
import type { BoardDataSnapshot } from "./boardData";
import { resolveBoardAsk, type BoardAskRef } from "./boardLinks";
import { BoardRefreshStatus } from "./boardPanels";
import { useBoardData } from "./boardData";
import {
  useAnsweredBoardData,
  useBoardSentAnswers,
  type BoardSentAnswers,
} from "./boardSentAnswers";
import { updateForkSettings, useForkSettings } from "./forkSettings";
import { groupProjects, type ProjectGroup } from "./homeProjects.logic";
import { useSpaceOfAsk } from "./useSpaceScope";
import {
  findInboxAsk,
  findInboxRequest,
  inboxMovePlace,
  inboxRunningEntries,
  inboxSequence,
  inboxTabCount,
  isAsleep,
  isInboxFilterActive,
  inboxClosedDay,
  inboxNeedsRows,
  isInboxRowNow,
  isClosedAsk,
  type InboxClosedAsk,
  type InboxClosedEntry,
  type InboxItemEntry,
  type InboxSettledEntry,
  type InboxModel,
  type InboxMovePlace,
  type InboxProjectEntry,
  type InboxReplyEntry,
  type InboxRequestEntry,
  type InboxTab,
  NO_INBOX_FILTER,
} from "./inbox.logic";
import { InboxFilterMenu, InboxFilterPills } from "./InboxFilterMenu";
import { InboxLaneGroups } from "./InboxLanes";
import {
  InboxGroup,
  InboxListRow,
  InboxRowActions,
  InboxRowLines,
  InboxRowMenu,
  InboxRows,
  InboxRowStatus,
} from "./InboxListRow";
import { useInboxOpened, type InboxOpened } from "./inboxOpened";
import { INBOX_ROW_HEIGHT, InboxFirstRowContext } from "./inboxRowDrawing";
import { InboxZero } from "./InboxZero";
import { InboxSearchField, InboxSearchQuery, SearchHighlight, useInboxSearch } from "./inboxSearch";
import { inboxSearchKey, setInboxSearch, useInboxUiStore } from "./inboxUiStore";
import {
  ClosedStateLabel,
  InboxClosedAskPanel,
  useClosedAskState,
  useOpenClosedAsk,
} from "./InboxClosedAsk";
import { InboxAskPanel, useAnswerableAskKey } from "./InboxItemView";
import { InboxRequestMore, useInboxRequestLabels } from "./InboxRequestBar";
import { retryInboxRequestCards, useInboxRequestThreadRef } from "./inboxRequests";
import { InboxSplit, type InboxSplitSelection } from "./InboxSplit";
import { InboxSplitTitlebarControls, useInboxSplitToggleKeys } from "./InboxSplitPanel";
import { InboxRightPanel, useInboxPanelRef } from "./InboxRightPanel";
import { InboxProjectPanel } from "./InboxProjectPanel";
import { InboxProjectCard, useOpenInboxProject, useProjectName } from "./InboxProjects";
import {
  EndedRunLabel,
  InboxEndedRunPanel,
  InboxRunCard,
  InboxRunPanel,
  useOpenInboxRun,
} from "./InboxRuns";
import {
  boardRunState,
  endedRunKey,
  type InboxEndedRunEntry,
  type InboxRunEntry,
} from "./inboxRuns.logic";
import { useInboxItemScope, useInboxShown } from "./InboxItemScope";
import { InboxMoveMenuItems, InboxSnoozeTimes } from "./InboxMoveMenu";
import { inboxWakeLabel } from "./inboxMoves.logic";
import { RUNNING_DOT_CLASS } from "./runningLook";
import { Age, inboxThreadTitle, useInboxTabLabels } from "./InboxSidebar";
import { onInboxListKeyDown } from "./inboxKeys";
import {
  focusInboxList,
  INBOX_PATH,
  INBOX_SEARCH_INPUT,
  inboxFirstRow,
  inboxScrollPlace,
  isInboxAskUnread,
  rememberInboxRowFocus,
  rememberInboxScroll,
  takeInboxScroll,
  useActiveSpaceViewKey,
  useInboxMode,
  useInboxSplit,
  useRouteInboxTab,
  inboxTabSearch,
} from "./inboxView";
import {
  heldThreadShell,
  inboxAskThreadWaits,
  resolveInboxItemTarget,
  useInbox,
  useInboxAnswerBlock,
  useInboxStepKeys,
  useMoveInboxAsk,
  useSearchedInboxModel,
  useOpenThread,
  useOpenInboxRequest,
  type InboxMoveChoice,
  useOpenInboxItem,
  useOpenLastAnswerKey,
} from "./useInbox";

const findEndedRun = (model: InboxModel, key: string): InboxEndedRunEntry | null =>
  model.closed.find(
    (entry): entry is InboxEndedRunEntry => entry.kind === "ended" && entry.key === key,
  ) ?? null;

type InboxListEntry =
  | InboxItemEntry
  | InboxRequestEntry
  | InboxClosedEntry
  | InboxRunEntry
  | InboxProjectEntry;

/**
 * The Space's Inbox in the main panel, in the pull requests page's shell: one place's list under
 * its toolbar, or what it opened alone (Full) or in the right panel beside the list (Split).
 */
export function InboxPage() {
  const gt = useGT();
  const inboxMode = useInboxMode();
  const split = useInboxSplit();
  const tab = useRouteInboxTab();
  const { inboxItem, inboxRequest, inboxFind, inboxFindIn, inboxClosed, inboxRun, inboxProject } =
    useSearch({ from: "/_chat/inbox" });
  const { all, model: picked, filter, setFilter, data } = useInbox(inboxMode);
  const { environments } = useEnvironments();
  const spaceReturn = useInboxUiStore((state) => state.spaceReturn);
  const model = useSearchedInboxModel(picked);
  useInboxStepKeys(model);
  const search = useInboxSearch(tab);
  const board = useBoardData(inboxMode);
  const navigate = useNavigate();
  const labels = useInboxTabLabels();
  const askKey = useInboxItemScope(inboxItem ?? null);
  const replyTo = useAnswerableAskKey(askKey);
  const panelRef = useInboxPanelRef();
  const spaceKey = useActiveSpaceViewKey();
  const place = inboxSearchKey(spaceKey, tab);
  const answered = useAnsweredBoardData(inboxMode);
  const askRow = askKey === null ? null : findBoardItem(answered.data, askKey);
  const requestThreadRef = useInboxRequestThreadRef();
  const [layoutElement, setLayoutElement] = useState<HTMLElement | null>(null);
  const maximized = useInboxUiStore((state) => state.splitMaximized);
  useOpenSplitItemInFull({ enabled: !split, all, askRow, requestKey: inboxRequest ?? null, tab });
  const closeSplit = () => {
    useInboxUiStore.setState({ sentNotice: null });
    void navigate({ to: INBOX_PATH, search: inboxTabSearch(tab) });
  };
  const reopenSplit = useReopenSplit(all, tab, place);
  const pagePanelOpen = useRightPanelStore((state) => {
    if (panelRef === null) return false;
    const panel = selectThreadRightPanelState(state.byThreadKey, panelRef);
    return panel.isOpen && panel.surfaces.length > 0;
  });
  const project =
    inboxProject === undefined
      ? null
      : (all.projects.find((entry) => entry.key === inboxProject) ?? null);
  const projectName = useProjectName(project);
  // The ask this route shows or has shown: one that closes while it is open leaves its list as is.
  const [shownAsk, setShownAsk] = useState<string | null>(null);
  if (askRow !== null && askRow.key !== shownAsk) setShownAsk(askRow.key);
  if (!inboxMode) return <Navigate to="/" replace />;

  // Every desk of the Space's Board, so one with only Today or jobs can be picked too.
  const desks = data?.desks ?? [];
  const filtered = isInboxFilterActive(filter);
  const pending = (board.data === null && board.loading) || board.unanswered.length > 0;
  const endedRun = inboxClosed === undefined ? null : findEndedRun(all, inboxClosed);
  // The rows Recently closed opens in its main panel: its asks and runs, not its threads.
  const closedSequence = model.closed.filter((entry) => entry.kind !== "settled");
  const closedAsk =
    inboxClosed === undefined
      ? null
      : (all.closed.find(
          (entry): entry is InboxClosedAsk => isClosedAsk(entry) && entry.key === inboxClosed,
        ) ?? null);
  // Beside its list an open project has a panel of its own (InboxSplit), where its links open.
  const projectEnvironmentId = project?.project.desk.environmentId ?? panelRef?.environmentId;
  const projectPanelRef =
    split && project !== null && projectEnvironmentId !== undefined
      ? inboxAskPanelRef(EnvironmentId.make(projectEnvironmentId), "project", project.key)
      : panelRef;
  // What Running, Projects and Recently closed open, in the list's place or beside it.
  let detail: Extract<InboxSplitSelection, { readonly content: ReactNode }> | null = null;
  if (tab === "running" && inboxRun !== undefined) {
    const entry = all.runs.find((candidate) => candidate.key === inboxRun) ?? null;
    const ended = findEndedRun(all, endedRunKey(inboxRun));
    detail = {
      kind: "run",
      key: inboxRun,
      title: entry?.run.title ?? ended?.title ?? gt({ context: "a long AI job" })`Job`,
      environmentId: (entry ?? ended)?.desk.environmentId ?? null,
      content: (
        <InboxRunPanel
          key={inboxRun}
          entry={entry}
          ended={ended}
          sequence={inboxRunningEntries(model)}
          state={boardRunState(board, inboxRun)}
          pending={pending}
          onRetry={board.refresh}
        />
      ),
    };
  } else if (tab === "projects" && inboxProject !== undefined) {
    detail = {
      kind: "project",
      key: inboxProject,
      title: project === null ? gt`Project` : projectName,
      environmentId: project?.project.desk.environmentId ?? null,
      content: (
        <InboxProjectPanel
          key={inboxProject}
          entry={project}
          sequence={inboxSequence(model, "projects")}
          panelRef={projectPanelRef}
          unknown={boardAskState(board, inboxProject) === "unknown"}
          pending={pending}
          onRetry={board.refresh}
        />
      ),
    };
  } else if (tab === "closed" && inboxClosed !== undefined) {
    detail = {
      kind: "closed",
      key: inboxClosed,
      title:
        endedRun?.title ?? (closedAsk === null ? gt`Closed ask` : plainBoardText(closedAsk.ask)),
      environmentId: (endedRun ?? closedAsk)?.desk.environmentId ?? null,
      content:
        endedRun !== null ? (
          <InboxEndedRunPanel key={inboxClosed} entry={endedRun} sequence={closedSequence} />
        ) : (
          <InboxClosedAskPanel
            key={inboxClosed}
            entry={closedAsk}
            sequence={closedSequence}
            pending={pending}
          />
        ),
    };
  }
  const selection: InboxSplitSelection | null =
    !split || inboxFind !== undefined
      ? null
      : askKey !== null
        ? askRow === null
          ? null
          : { kind: "ask", key: askKey, row: askRow }
        : inboxRequest !== undefined
          ? requestThreadRef === null
            ? null
            : { kind: "request", key: inboxRequest, threadRef: requestThreadRef }
          : detail;
  const splitOpen = selection !== null;
  const maximizedAway = splitOpen && maximized;
  // A card's pull requests open in the page's panel, which has the toggle and its keys while it
  // shows them, or while no project was open to bring back.
  const pagePanel =
    !split || (tab === "projects" && !splitOpen && (pagePanelOpen || reopenSplit === null));
  const unreadDesks = desks.filter((desk) => !deskAsksRead(desk));
  const unreadAsks =
    board.failed.length === 0 && unreadDesks.length === 0
      ? null
      : {
          desk: board.failed.length === 0 && unreadDesks.length === 1 ? unreadDesks[0]!.name : null,
        };
  // A link to an ask: one that names where to look, or one to an ask no Board here lists now.
  const linked =
    inboxItem === undefined
      ? undefined
      : resolveBoardAsk(board, { key: inboxItem, environmentId: null });
  const goneAsk =
    inboxItem !== undefined &&
    inboxItem !== shownAsk &&
    askKey === null &&
    spaceReturn === null &&
    // While a Board can't be read, the notice over the list says asks may be missing.
    board.failed.length === 0 &&
    (linked === null || (linked !== undefined && findBoardItem(board.data, linked) === null))
      ? inboxItem
      : null;
  const find =
    inboxFind !== undefined
      ? { key: inboxFind, environmentId: inboxFindIn ?? null }
      : goneAsk !== null
        ? { key: goneAsk, environmentId: null }
        : null;
  const listShown = find === null && (split || (askKey === null && detail === null));
  // Needs you with nothing waiting, filters off, no search, a desk to have asked, and every Board
  // and desk read.
  const zero =
    tab === "needs" &&
    (board.data?.desks.length ?? 0) > 0 &&
    model.needs.length + model.requests.length + model.replies.length === 0 &&
    !filtered &&
    (search ?? "").trim() === "" &&
    unreadAsks === null &&
    !pending;
  const connectBoard = () => void navigate({ to: "/settings/labs" });

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none [&_button:enabled]:cursor-pointer">
      <div ref={setLayoutElement} className="relative flex min-h-0 flex-1">
        <InboxSplitToggleKeys
          enabled={!pagePanel}
          open={splitOpen}
          toggle={splitOpen ? closeSplit : reopenSplit}
        />
        <div
          data-inbox-main
          inert={maximizedAway}
          data-chat-column-maximized-away={maximizedAway || undefined}
          className={cn(
            "@container/inbox flex min-h-0 min-w-0 flex-col bg-background",
            maximizedAway ? "w-0 flex-none overflow-hidden" : "flex-1",
          )}
        >
          <WorkspacePageHeader
            electron={isElectron}
            reserveNativeControls={isElectron && !splitOpen}
            className="relative bg-background"
          >
            <WorkspaceBreadcrumb ariaLabel={gt`Inbox breadcrumb`}>
              <WorkspaceBreadcrumbItem current>
                <h1 className="truncate">{labels[tab]}</h1>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
            <div className="min-w-0 flex-1" />
            {listShown && !zero ? null : (
              <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
                <BoardRefreshStatus board={board} onConnect={connectBoard} />
              </div>
            )}
            {pagePanel || splitOpen ? null : (
              <>
                {/* In the header, where a no-drag button beats the drag region under it. */}
                <span aria-hidden className="w-7 shrink-0 sm:w-5" />
                <InboxSplitTitlebarControls
                  open={false}
                  available={reopenSplit !== null}
                  onToggle={() => reopenSplit?.()}
                />
              </>
            )}
          </WorkspacePageHeader>
          {find !== null ? (
            <InboxFindAsk find={find} all={all} board={board} />
          ) : !split && askKey !== null ? (
            <InboxAskPanel key={askKey} itemKey={askKey} panelRef={panelRef} />
          ) : !split && detail !== null ? (
            detail.content
          ) : (
            /* Keyed so the list opens afresh, and takes focus, on each tab and in each Space. */
            <InboxMainList
              key={place}
              openKey={selection?.key ?? null}
              projectPanelRef={projectPanelRef}
              model={model}
              tab={tab}
              label={labels[tab]}
              filtered={filtered}
              search={search}
              zero={zero}
              boardRead={board.data !== null || !board.loading}
              unreadAsks={unreadAsks}
              pending={pending}
              onConnect={board.source === null && !pending ? connectBoard : null}
              onRefresh={board.refresh}
              refreshing={board.loading}
              onClearFilter={() => setFilter(NO_INBOX_FILTER)}
              notice={
                board.error === null ? null : (
                  <InboxBoardFailed
                    machines={board.failed.map(
                      (id) => environments.find((entry) => entry.environmentId === id)?.label ?? "",
                    )}
                    error={board.error}
                    refreshing={board.loading}
                    onRetry={board.refresh}
                  />
                )
              }
              toolbar={
                <>
                  <InboxFilterMenu
                    all={all}
                    tab={tab}
                    filter={filter}
                    desks={desks}
                    onChange={setFilter}
                  />
                  {/* The notice below says a read failed. */}
                  <BoardRefreshStatus
                    board={{ ...board, error: null }}
                    onConnect={connectBoard}
                    outlined
                  />
                </>
              }
              pills={
                <InboxFilterPills
                  all={all}
                  tab={tab}
                  filter={filter}
                  desks={desks}
                  onChange={setFilter}
                />
              }
            />
          )}
        </div>
        {selection === null ? null : (
          <InboxSplit
            selection={selection}
            place={place}
            layoutElement={layoutElement}
            onClose={closeSplit}
          />
        )}
        {panelRef === null || !pagePanel ? null : (
          <InboxRightPanel hostRef={panelRef} replyTo={replyTo} />
        )}
      </div>
    </SidebarInset>
  );
}

/** The Split layout's toggle keys, listened for only while the page shows its list. */
function InboxSplitToggleKeys(props: Parameters<typeof useInboxSplitToggleKeys>[0]) {
  useInboxSplitToggleKeys(props);
  return null;
}

/**
 * Opens what the Split layout's closed panel last showed on this tab (`place`), the way its row
 * does; null once this tab no longer lists it.
 */
function useReopenSplit(all: InboxModel, tab: InboxTab, place: string): (() => void) | null {
  const last = useInboxUiStore((state) => state.splitLast);
  const openItem = useOpenInboxItem();
  const openRequest = useOpenInboxRequest();
  const openRun = useOpenInboxRun();
  const openClosed = useOpenClosedAsk();
  const openProject = useOpenInboxProject();
  if (last === null || last.place !== place) return null;
  const { key } = last;
  const ask = findInboxAsk(all, key);
  if (ask !== null && ask.tab === tab) return () => void openItem(ask.entry.row, { tab });
  const request = tab === "needs" ? findInboxRequest(all, key) : null;
  if (request !== null) return () => void openRequest(request);
  if (tab === "running" && all.runs.some((entry) => entry.key === key)) return () => openRun(key);
  if (tab === "projects" && all.projects.some((entry) => entry.key === key)) {
    return () => void openProject(key);
  }
  const closed = tab === "closed" && all.closed.some((entry) => entry.key === key);
  return closed ? () => openClosed(key) : null;
}

/**
 * Picking the Full layout with an ask or a request open in Split, or going Back to one: the list's
 * route names it, so it opens where Full shows it, over its thread.
 */
function useOpenSplitItemInFull(input: {
  readonly enabled: boolean;
  readonly all: InboxModel;
  readonly askRow: BoardItemRow | null;
  readonly requestKey: string | null;
  readonly tab: InboxTab;
}) {
  const { enabled, askRow, requestKey, tab } = input;
  const openItem = useOpenInboxItem();
  const openRequest = useOpenInboxRequest();
  const splitItems = useInboxUiStore((state) => state.splitItems);
  const request = requestKey === null ? null : findInboxRequest(input.all, requestKey);
  const key = !enabled
    ? null
    : askRow !== null
      ? splitItems.has(askRow.key)
        ? askRow.key
        : null
      : (request?.key ?? null);
  const open = useStableCallback(() => {
    if (askRow !== null) void openItem(askRow, { tab, replace: true });
    else if (request !== null) void openRequest(request, { replace: true });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- replaces a route the Split layout made with Full's own, once per item it names
  useEffect(() => {
    if (key !== null) open();
  }, [key, open]);
}

/**
 * Opens an ask where the Inbox lists it, for a way in that doesn't know its tab (a Board link,
 * the Board page): once the Board that holds it is read, the way a row opens it (it counts as
 * read then), in its tab; else open on Recently closed when it closed lately, else the list, with a
 * notice that it's gone. An ask another Space lists shows that Space first.
 */
function InboxFindAsk(props: {
  find: BoardAskRef;
  all: InboxModel;
  board: Pick<BoardDataSnapshot, "data" | "unanswered">;
}) {
  const gt = useGT();
  const openItem = useOpenInboxItem();
  const navigate = useNavigate();
  const router = useRouter();
  const key = resolveBoardAsk(props.board, props.find);
  const otherSpace = useSpaceOfAsk(props.board.data, key ?? null);
  const open = useStableCallback((resolved: string | null) => {
    const found = resolved === null ? null : findInboxAsk(props.all, resolved);
    if (found !== null) {
      void openItem(found.entry.row, { tab: found.tab, replace: true });
      return;
    }
    const closed = props.all.closed.find(
      (candidate) => isClosedAsk(candidate) && candidate.key === resolved,
    );
    if (closed === undefined) {
      const quoted = router.state.location.state.assistantCitationActivation !== undefined;
      void toastAskGone(quoted);
    }
    void navigate({
      to: INBOX_PATH,
      search:
        closed === undefined
          ? inboxTabSearch(undefined)
          : { ...inboxTabSearch("closed"), inboxClosed: closed.key },
      replace: true,
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- navigates once the Board that holds the ask has answered, through the same open a row uses
  useEffect(() => {
    if (key === undefined) return;
    if (otherSpace !== null) updateForkSettings({ activeSpaceId: otherSpace });
    else open(key);
  }, [key, open, otherSpace]);
  return (
    <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-hidden">
      <WorkspacePageContainer width="expanded">
        <PullRequestListGhost rows={5} caption={gt`Loading the board…`} />
      </WorkspacePageContainer>
    </div>
  );
}

/** Over the list while a Board's read fails: whose, and a way to try again. */
function InboxBoardFailed(props: {
  readonly machines: ReadonlyArray<string>;
  readonly error: string;
  readonly refreshing: boolean;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const machine = props.machines.length === 1 ? props.machines[0]! : "";
  return (
    <Alert variant="warning" size="compact" data-inbox-board-failed>
      <TriangleAlertIcon />
      <AlertDescription>
        <Tooltip>
          <TooltipTrigger render={<span />}>
            {machine === ""
              ? gt`Couldn't load the board. Some asks may be missing.`
              : gt`Couldn't load the board on ${{ machine }}. Some asks may be missing.`}
          </TooltipTrigger>
          <TooltipPopup side="bottom" className="max-w-80 whitespace-pre-wrap break-all">
            {props.error}
          </TooltipPopup>
        </Tooltip>
      </AlertDescription>
      <AlertAction>
        <Button size="xs" variant="outline" disabled={props.refreshing} onClick={props.onRetry}>
          <RefreshIcon refreshing={props.refreshing} />
          {gt`Retry`}
        </Button>
      </AlertAction>
    </Alert>
  );
}

function InboxMainList(props: {
  /** What the Split layout shows beside the list, whose row is marked; else null. */
  openKey: string | null;
  /** The right panel a project's pull requests open in. */
  projectPanelRef: ScopedThreadRef | null;
  model: InboxModel;
  tab: InboxTab;
  label: string;
  filtered: boolean;
  /** The Board has been read, so its asks lead the list rather than arriving under its replies. */
  boardRead: boolean;
  /**
   * A Board's read failed or a desk of the Space reports files it couldn't read, so an empty
   * Needs you may hide asks; null when every ask was read. `desk` when it is only that one's.
   */
  unreadAsks: { readonly desk: string | null } | null;
  /** A Board hasn't answered yet, so an empty Needs you may still fill. */
  pending: boolean;
  /** Opens where a Board is connected; null once one is, or while that isn't known. */
  onConnect: (() => void) | null;
  onRefresh: () => void;
  refreshing: boolean;
  onClearFilter: () => void;
  /** Over the list: what its Board couldn't read. */
  notice: ReactNode;
  /** The list's search query (searchInbox already applied), or null. */
  search: string | null;
  /** Inbox zero: its scene alone, with no toolbar. */
  zero: boolean;
  /** Right of the search field. */
  toolbar: ReactNode;
  /** Under the search field. */
  pills: ReactNode;
}) {
  const gt = useGT();
  const { tab, model, openKey } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- each visit to Needs you reads again the thread requests' cards not read yet from their environments
  useEffect(() => {
    if (tab === "needs") retryInboxRequestCards();
  }, [tab]);
  const searching = props.search !== null && props.search.trim() !== "";
  const spaceKey = useActiveSpaceViewKey();
  const leaveSearch = () => {
    // focusInboxList leaves focus in a text field.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    focusInboxList(listRef.current);
  };
  const openItem = useOpenInboxItem();
  const openThread = useOpenThread();
  const opened = useInboxOpened();
  const { environments } = useEnvironments();
  const [sentAnswers] = useBoardSentAnswers();
  const shells = useQuietThreadShells();
  const { inboxShortcuts } = useForkSettings();
  const router = useRouter();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const moveAsk = useMoveInboxAsk(model);
  const openClosed = useOpenClosedAsk();
  const inboxShown = useInboxShown();
  // An open ask's card has its own, for the answer its "Sent to" strip names.
  const askOpen = openKey !== null && findInboxAsk(model, openKey) !== null;
  useOpenLastAnswerKey(null, () => (askOpen ? null : undefined));
  const replies = tab === "needs" ? model.replies : [];
  const stuckKeys = new Set(model.inflight.stuck.map((entry) => entry.key));
  const closedDays = {
    today: gt({ context: "Recently closed group" })`Today`,
    yesterday: gt({ context: "Recently closed group" })`Yesterday`,
    week: gt({ context: "Recently closed group" })`This week`,
  };
  const projectGroups: Readonly<Record<ProjectGroup, string>> = {
    inProgress: gt({ context: "Projects group of the ones being worked on" })`In progress`,
    waiting: gt({ context: "Projects group of the ones held up by someone" })`Waiting on others`,
    upNext: gt({ context: "Projects group of the ones not started" })`Up next`,
  };
  const needsRows = tab === "needs" ? inboxNeedsRows(model, now) : [];
  const groups: ReadonlyArray<{
    readonly id: string;
    /** Null for the tab's own rows, listed first. */
    readonly label: string | null;
    readonly entries: ReadonlyArray<InboxListEntry>;
  }> =
    tab === "closed"
      ? (["today", "yesterday", "week"] as const).map((day) => ({
          id: day,
          label: closedDays[day],
          entries: model.closed.filter((entry) => inboxClosedDay(entry.at, new Date(now)) === day),
        }))
      : tab === "running"
        ? [{ id: "running", label: null, entries: inboxRunningEntries(model) }]
        : tab === "projects"
          ? groupProjects(model.projects).map(({ id, entries }) => ({
              id,
              label: projectGroups[id],
              entries,
            }))
          : tab === "snoozed"
            ? [{ id: "snoozed", label: null, entries: model.snoozed }]
            : [
                {
                  id: "now",
                  label: gt({ context: "Needs you group of the asks to answer first" })`Now`,
                  entries: needsRows.filter((entry) => isInboxRowNow(entry, now)),
                },
                {
                  id: "anytime",
                  label: gt({
                    context: "Needs you group of the asks that can wait",
                  })`When you can`,
                  entries: needsRows.filter((entry) => !isInboxRowNow(entry, now)),
                },
              ];
  const shellTitles = new Map(
    shells.map((shell) => [
      scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id)),
      shell.title,
    ]),
  );
  const settled = gt({ context: "a settled thread" })`Settled`;
  const openRequest = useOpenInboxRequest();
  const machineOf = (environmentId: string) =>
    environments.find((environment) => environment.environmentId === environmentId)?.label ?? "";
  // Where a Running ask's answer went, else where it came from (its own thread, else its desk).
  const runningThreadTitle = (entry: InboxItemEntry) =>
    (entry.sent === null
      ? undefined
      : shellTitles.get(
          scopedThreadKey(
            scopeThreadRef(
              EnvironmentId.make(entry.sent.environmentId),
              ThreadId.make(entry.sent.threadId),
            ),
          ),
        )) ?? sourceOf(entry);
  const sourceOf = (entry: InboxListEntry): string => {
    switch (entry.kind) {
      case "request":
        return machineOf(entry.thread.environmentId);
      case "item": {
        const own = askThreadRef(entry.row);
        return (own && shellTitles.get(scopedThreadKey(own))) ?? entry.row.desk.name;
      }
      case "closed":
      case "run":
      case "ended":
        return entry.desk.name;
      case "project":
        return entry.project.desk.name;
      case "settled":
        return settled;
    }
  };
  const openRun = useOpenInboxRun();
  // Rows are memoized, so what they call stays the same from render to render.
  const onOpenAsk = useStableCallback((entry: InboxItemEntry) => void openItem(entry.row, { tab }));
  const onOpenRequest = useStableCallback((entry: InboxRequestEntry) => void openRequest(entry));
  const onOpenClosed = useStableCallback((key: string) => openClosed(key));
  const onOpenThread = useStableCallback(
    (thread: InboxReplyEntry["thread"]) =>
      void openThread({ environmentId: thread.environmentId, threadId: thread.id }),
  );
  const onMoveAsk = useStableCallback(
    (entry: InboxItemEntry, move: InboxMoveChoice) => void moveAsk(entry.row, move),
  );
  const row = (entry: InboxListEntry, index: number) => {
    const stuck = stuckKeys.has(entry.key);
    const shown = entry.key === openKey;
    switch (entry.kind) {
      case "request":
        return (
          <InboxRequestRow
            key={entry.key}
            index={index}
            entry={entry}
            machine={sourceOf(entry)}
            shown={shown}
            onOpen={onOpenRequest}
          />
        );
      case "run":
        return (
          <InboxRunCard
            key={entry.key}
            entry={entry}
            shown={shown}
            onOpen={() => openRun(entry.key)}
          />
        );
      case "project":
        return (
          <InboxProjectCard
            key={entry.key}
            index={index}
            entry={entry}
            shown={shown}
            panelRef={props.projectPanelRef}
          />
        );
      case "ended":
        return (
          <InboxEndedRunRow
            key={entry.key}
            index={index}
            entry={entry}
            source={sourceOf(entry)}
            shown={shown}
            onOpen={onOpenClosed}
          />
        );
      case "item":
        return tab === "running" ? (
          <InboxRunningCard
            key={entry.key}
            entry={entry}
            stuck={stuck}
            thread={runningThreadTitle(entry)}
            // Its thread waits on the user, not the bot.
            waiting={inboxAskThreadWaits(shells, entry.row, environments, entry.sent)}
            shown={shown}
            onOpen={() => void openItem(entry.row, { tab })}
          />
        ) : (
          <InboxAskRow
            key={entry.key}
            index={index}
            entry={entry}
            source={sourceOf(entry)}
            place={inboxMovePlace(model, entry.key)}
            movable={inboxShown}
            stuck={stuck}
            opened={opened}
            environments={environments}
            sentAnswers={sentAnswers}
            shown={shown}
            onOpen={onOpenAsk}
            onMove={onMoveAsk}
          />
        );
      case "closed":
        return (
          <InboxClosedAskRow
            key={entry.key}
            index={index}
            entry={entry}
            source={sourceOf(entry)}
            shown={shown}
            onOpen={onOpenClosed}
          />
        );
      case "settled":
        return (
          <InboxSettledRow
            key={entry.key}
            index={index}
            entry={entry}
            source={sourceOf(entry)}
            onOpen={onOpenThread}
          />
        );
    }
  };

  const lanes = tab === "running" ? [...model.lanes.working, ...model.lanes.finished] : [];
  const results =
    groups.reduce((count, group) => count + group.entries.length, 0) +
    replies.length +
    lanes.length;
  const empty = results === 0;
  const [firstRow] = useState(() => inboxFirstRow(tab, INBOX_ROW_HEIGHT));
  const listRef = useRef<HTMLDivElement>(null);
  const ready = props.boardRead && !empty;
  const focusList = useStableCallback((list: HTMLElement, keepScroll: boolean) => {
    // Beside an open ask the list leaves focus to it.
    if (openKey === null) focusInboxList(list, keepScroll);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves DOM focus onto the list as it opens, or as its rows first load, so its keys work without a click; after a Space switch, at the list's scroll then
  useEffect(() => {
    const list = listRef.current;
    if (!ready || list === null) return;
    const top = takeInboxScroll(inboxScrollPlace({ tab }));
    if (top !== null) list.scrollTop = top;
    focusList(list, top !== null);
  }, [focusList, ready, tab]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the row of what the Split layout shows in sight as it steps, answers or comes back to another
  useEffect(() => {
    if (openKey === null || !ready) return;
    listRef.current
      ?.querySelector('[data-inbox-row][aria-current="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [openKey, ready]);
  const listProps = {
    ref: listRef,
    "data-inbox-list": true,
    "data-inbox-tab": tab,
    role: "region",
    "aria-label": props.label,
    onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
      // Not from a row's menu or the Filter menu, whose keys React bubbles here from their portals.
      const inside = event.target instanceof Node && event.currentTarget.contains(event.target);
      if (inside && props.search !== null && !event.nativeEvent.isComposing) {
        const row = event.target instanceof HTMLElement ? event.target : null;
        const bare = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
        if (event.key === "Escape" && bare) {
          event.preventDefault();
          setInboxSearch(inboxSearchKey(spaceKey, tab), null);
          leaveSearch();
          return;
        }
        // Up from the first result goes back to the search field.
        if (
          event.key === "ArrowUp" &&
          bare &&
          row?.dataset.inboxRow !== undefined &&
          event.currentTarget.querySelector("[data-inbox-row]") === row
        ) {
          event.preventDefault();
          event.currentTarget.querySelector<HTMLElement>(INBOX_SEARCH_INPUT)?.focus();
          return;
        }
      }
      onInboxListKeyDown(event, inboxShortcuts, { router });
    },
    onFocus: (event: React.FocusEvent<HTMLDivElement>) => {
      if (event.target instanceof HTMLElement && event.target.dataset.inboxRow !== undefined) {
        rememberInboxRowFocus(event.currentTarget, event.target);
      }
    },
    onScroll: (event: React.UIEvent<HTMLDivElement>) =>
      rememberInboxScroll(inboxScrollPlace({ tab }), event.currentTarget.scrollTop),
  };
  if (props.zero) {
    return (
      // Inbox zero's scene runs edge to edge, with no scrollbar gutters beside it.
      <div {...listProps} className="min-h-0 flex-1 overflow-y-auto">
        <InboxZero
          closedToday={
            model.closed.filter(
              (entry) => isClosedAsk(entry) && inboxClosedDay(entry.at, new Date(now)) === "today",
            ).length
          }
          snoozed={inboxTabCount(model, "snoozed")}
        />
      </div>
    );
  }
  const shownGroups = groups.filter((group) => group.entries.length > 0);
  const grouped = groups.reduce((count, group) => count + group.entries.length, 0);
  const lists = shownGroups.map((group, position) => {
    const before = shownGroups
      .slice(0, position)
      .reduce((count, earlier) => count + earlier.entries.length, 0);
    const rows = group.entries.map((entry, index) => row(entry, before + index));
    return group.label !== null ? (
      <InboxGroup key={group.id} label={group.label} rows={rows} cards={tab === "projects"} />
    ) : (
      <InboxRows key={group.id} label={gt`Asks`} rows={rows} cards={tab === "running"} />
    );
  });
  // Until a Board first answers, or while an empty list may still fill, its rows' places stand in.
  const waiting = !props.boardRead || (empty && props.pending);
  return (
    <div
      {...listProps}
      // Anchoring on rows still at their content-visibility placeholder size would throw a
      // restored scroll back to the top. The scroll padding keeps a row the keys reach clear of
      // the fade.
      className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 scroll-pt-(--workspace-titlebar-scroll-fade-height) scroll-pb-2 overflow-y-auto [overflow-anchor:none]"
    >
      <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex min-w-0 basis-full @lg/inbox:flex-1 @lg/inbox:basis-0">
              <InboxSearchField
                tab={tab}
                query={props.search ?? ""}
                results={results}
                onLeave={leaveSearch}
              />
            </div>
            {props.toolbar}
          </div>
          {props.pills}
          {props.notice}
        </div>
        {waiting ? <PullRequestListGhost rows={5} caption={gt`Loading the board…`} /> : null}
        {empty ? (
          waiting ? null : (
            <InboxEmpty
              tab={tab}
              filtered={props.filtered}
              query={searching ? (props.search ?? "").trim() : ""}
              unreadAsks={props.unreadAsks}
              refreshing={props.refreshing}
              onConnect={props.onConnect}
              onRefresh={props.onRefresh}
              onClearFilter={props.onClearFilter}
              onClearSearch={() => {
                setInboxSearch(inboxSearchKey(spaceKey, tab), null);
                leaveSearch();
              }}
            />
          )
        ) : (
          <InboxListContext firstRow={firstRow} query={searching ? (props.search ?? "") : ""}>
            <div className="flex flex-col gap-4">
              {tab === "needs" && lists.length > 0 ? (
                <div role="group" aria-label={gt`Asks`} className="flex flex-col gap-4">
                  {lists}
                </div>
              ) : (
                lists
              )}
              {lanes.length === 0 ? null : (
                <InboxLaneGroups
                  lanes={model.lanes}
                  from={grouped}
                  machineOf={machineOf}
                  searching={searching}
                  onOpen={({ thread }) =>
                    void openThread({ environmentId: thread.environmentId, threadId: thread.id })
                  }
                />
              )}
              {replies.length === 0 ? null : (
                <InboxGroup
                  label={gt({
                    context: "inbox group of the user's threads with an unseen reply",
                  })`Replies`}
                  rows={replies.map((entry, index) => (
                    <InboxReplyRow
                      key={entry.key}
                      index={grouped + index}
                      entry={entry}
                      machine={machineOf(entry.thread.environmentId)}
                      onOpen={onOpenThread}
                    />
                  ))}
                />
              )}
            </div>
          </InboxListContext>
        )}
        {/* What closed is asks and jobs, so the projects' list doesn't lead there. */}
        {tab === "closed" || tab === "projects" ? null : (
          <div className="flex px-1.5">
            <InboxRecentlyClosedLink count={model.closed.length} />
          </div>
        )}
      </WorkspacePageContainer>
    </div>
  );
}

/** What a list's rows read from it: its search, and which of them it opens on. */
function InboxListContext(props: {
  readonly firstRow: number;
  readonly query: string;
  readonly children: ReactNode;
}) {
  return (
    <InboxFirstRowContext value={props.firstRow}>
      <InboxSearchQuery query={props.query}>{props.children}</InboxSearchQuery>
    </InboxFirstRowContext>
  );
}

/** After a list's rows: what closed in the last 7 days, listed in the main panel. */
function InboxRecentlyClosedLink(props: { count: number }) {
  const gt = useGT();
  const navigate = useNavigate();
  return (
    <Button
      size="xs"
      variant="ghost-muted"
      data-inbox-recently-closed
      onClick={() => void navigate({ to: INBOX_PATH, search: inboxTabSearch("closed") })}
    >
      <ArchiveIcon />
      {gt({ context: "link to the asks closed in the last 7 days" })`Recently closed`}
      {props.count === 0 ? null : <span className="tabular-nums">{props.count}</span>}
    </Button>
  );
}

const EMPTY_ICONS: Readonly<Record<InboxTab, LucideIcon>> = {
  needs: InboxIcon,
  running: BotIcon,
  projects: FolderKanbanIcon,
  closed: ArchiveIcon,
  snoozed: AlarmClockIcon,
};

/** A list with no rows: what that means, and the one thing to do about it. */
function InboxEmpty(props: {
  readonly tab: InboxTab;
  readonly filtered: boolean;
  /** The list's search, or empty while none. */
  readonly query: string;
  readonly unreadAsks: { readonly desk: string | null } | null;
  readonly refreshing: boolean;
  readonly onConnect: (() => void) | null;
  readonly onRefresh: () => void;
  readonly onClearFilter: () => void;
  readonly onClearSearch: () => void;
}) {
  const gt = useGT();
  const { tab, unreadAsks, onConnect } = props;
  const refresh = (label: string) => (
    <Button size="sm" variant="outline" disabled={props.refreshing} onClick={props.onRefresh}>
      <RefreshIcon size="sm" refreshing={props.refreshing} />
      {label}
    </Button>
  );
  const shown: {
    readonly icon: LucideIcon;
    readonly title: string;
    readonly detail: string;
    readonly action: ReactNode;
  } =
    props.query !== ""
      ? {
          icon: SearchIcon,
          title: gt`Nothing matches your search`,
          detail: gt`Try fewer words, or the name of a desk or a thread.`,
          action: (
            <Button size="sm" variant="outline" onClick={props.onClearSearch}>
              <XIcon />
              {gt`Clear search`}
            </Button>
          ),
        }
      : props.filtered
        ? {
            icon: ListFilterIcon,
            title: gt`Nothing here matches this filter`,
            detail: gt`Clear it to see the whole list.`,
            action: (
              <Button size="sm" variant="outline" onClick={props.onClearFilter}>
                <XIcon />
                {gt`Clear filter`}
              </Button>
            ),
          }
        : onConnect !== null
          ? {
              icon: PlugIcon,
              title: gt`No board is connected`,
              detail: gt`Connect one to see what your bots need, run and plan.`,
              action: (
                <Button size="sm" onClick={onConnect}>
                  <PlugIcon />
                  {gt`Connect board`}
                </Button>
              ),
            }
          : tab === "needs" && unreadAsks !== null
            ? {
                icon: TriangleAlertIcon,
                title:
                  unreadAsks.desk === null
                    ? gt`Some asks couldn't be read`
                    : gt`Some ${{ desk: unreadAsks.desk }} asks couldn't be read`,
                detail: gt`Something may still need you.`,
                action: refresh(gt`Try again`),
              }
            : {
                icon: EMPTY_ICONS[tab],
                ...{
                  needs: {
                    title: gt`Nothing needs you`,
                    detail: gt`Asks from your bots show up here.`,
                  },
                  running: {
                    title: gt`Nothing is running`,
                    detail: gt`Jobs, and the asks a bot is working on, show up here.`,
                  },
                  projects: {
                    title: gt`No projects`,
                    detail: gt`Projects your bots keep on the board show up here.`,
                  },
                  closed: {
                    title: gt`Nothing closed in the last 7 days`,
                    detail: gt`Asks you answer and jobs that end are kept here for a week.`,
                  },
                  snoozed: {
                    title: gt`Nothing is snoozed`,
                    detail: gt`Snooze an ask from its row, and it waits here until it wakes.`,
                  },
                }[tab],
                action: refresh(gt`Check again`),
              };
  return (
    <Empty size="compact">
      <EmptyMedia variant="icon">
        <shown.icon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>{shown.title}</EmptyTitle>
        <EmptyDescription>{shown.detail}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>{shown.action}</EmptyContent>
    </Empty>
  );
}

const scopedLinkRef = (href: string | null): ScopedThreadRef | null => {
  const ref = boardThreadLinkRef(href, heldThreadShell);
  return ref === null
    ? null
    : scopeThreadRef(EnvironmentId.make(ref.environmentId), ThreadId.make(ref.threadId));
};

/** The thread an ask names as its own, the one its source shows; its desk's name stands in. */
const askThreadRef = (row: BoardItemRow) => scopedLinkRef(row.item.thread);

/** The thread Open thread opens: the ask's own, else its desk's, whatever this Mac answers in. */
const askOwnerThreadRef = (row: BoardItemRow) => scopedLinkRef(row.item.thread ?? row.desk.thread);

/**
 * Whether the ask has an unsent answer typed on this device: in its Inbox composer draft on the
 * thread it answers in (see useForkInboxRoute), or the reply on its card in the main panel
 * (InboxAskPanel) when its answers start a new thread.
 */
function useInboxAskHasDraft(
  row: BoardItemRow,
  target: ReturnType<typeof resolveInboxItemTarget>,
): boolean {
  const threadDraft = useThreadHasUnsentDraft(
    target.kind === "thread"
      ? queuedRunEditDraftId(
          scopeThreadRef(EnvironmentId.make(target.environmentId), ThreadId.make(target.threadId)),
          `inbox:${row.key}`,
        )
      : null,
  );
  const boardDraft = useHasBoardReplyDraft(row.key);
  return target.kind === "thread" ? threadDraft : boardDraft;
}

/** An ask's kind as the Board draws it. */
const askGlyph = (type: string): LucideIcon =>
  type === "send" ? SendIcon : type === "decide" ? SplitIcon : ListTodoIcon;

const REQUEST_GLYPHS: Readonly<Record<InboxRequestEntry["request"], LucideIcon>> = {
  secret: KeyRoundIcon,
  link: LinkIcon,
  approval: ShieldQuestionMarkIcon,
  question: MessageCircleQuestionMarkIcon,
  plan: ListChecksIcon,
  action: HandIcon,
};

interface InboxAskRowProps {
  readonly entry: InboxItemEntry;
  readonly index: number;
  /** Its own thread's title, else its desk's name (see InboxMainList). */
  readonly source: string;
  /** How it can move; null for a row that doesn't. */
  readonly place: InboxMovePlace | null;
  readonly stuck: boolean;
  /** What this device has opened, for whether it is unread. */
  readonly opened: InboxOpened;
  readonly environments: Parameters<typeof resolveInboxItemTarget>[1];
  readonly sentAnswers: BoardSentAnswers;
  /** The Split layout has it open beside the list. */
  readonly shown: boolean;
  /** False beside Threads, where a list reached by Back offers no moves. */
  readonly movable: boolean;
  readonly onOpen: (entry: InboxItemEntry) => void;
  readonly onMove: (entry: InboxItemEntry, move: InboxMoveChoice) => void;
}

/**
 * Whether a row shows the same: the Inbox's entries are built anew each minute and as anything of
 * its Board or threads changes, mostly to say what they said before.
 */
function sameRow<Props extends { readonly entry: object }>(before: Props, after: Props): boolean {
  if (!shallow({ ...before, entry: null }, { ...after, entry: null })) return false;
  const [old, now] = [before.entry, after.entry];
  if ("row" in old && "row" in now) {
    return shallow(old.row, now.row) && shallow({ ...old, row: null }, { ...now, row: null });
  }
  return shallow(old, now);
}

const InboxAskRow = memo(function InboxAskRow(props: InboxAskRowProps) {
  return (
    <InboxListRow
      entryKey={props.entry.key}
      title={plainBoardText(props.entry.row.item.ask)}
      index={props.index}
      shown={props.shown}
      onOpen={() => props.onOpen(props.entry)}
      aside={<InboxAskActions {...props} />}
    >
      <InboxAskLines {...props} />
    </InboxListRow>
  );
}, sameRow);

function InboxAskLines(props: InboxAskRowProps) {
  const gt = useGT();
  const { row, sent } = props.entry;
  const { item, desk } = row;
  const unread = isInboxAskUnread(props.opened, props.entry.key, item);
  const { override } = useInboxAnswerBlock(row, null, props.sentAnswers);
  const draft = useInboxAskHasDraft(row, resolveInboxItemTarget(row, props.environments, override));
  return (
    <InboxRowLines
      glyph={askGlyph(item.type)}
      mark={
        // A stuck row's red dot stands in for the unread one; its bold title still says unread.
        props.stuck ? <StuckMark /> : unread ? <UnreadMark /> : null
      }
      title={plainBoardText(item.ask)}
      unread={unread}
      signals={
        item.labels.includes("urgent") ? (
          <Badge size="sm" variant="error">
            urgent
          </Badge>
        ) : null
      }
      source={props.source}
      sourceColor={boardItemDomain(desk, item)?.color ?? null}
      summary={
        sent !== null
          ? gt`You answered: ${{ answer: readableBoardAnswer(sent.answer) }}`
          : item.banner !== null
            ? item.banner
            : askListLine(item)
      }
      status={
        // Snoozed's rows say when they wake, or that they have no wake time.
        props.place !== null && props.place !== "needs" ? (
          <>
            {draft ? (
              <SquarePenIcon
                role="img"
                aria-label={gt`Unsent draft`}
                className={draftPenClassName}
              />
            ) : null}
            <InboxRowStatus>
              <WakeLabel at={props.entry.wakeAt} />
            </InboxRowStatus>
          </>
        ) : draft ? (
          <>
            <SquarePenIcon aria-hidden className={draftPenClassName} />
            <InboxRowStatus>{gt`Unsent draft`}</InboxRowStatus>
          </>
        ) : null
      }
      at={props.entry.at}
    />
  );
}

/** An ask's Snooze, Open thread and ⋯, and on a snoozed one Wake now. */
function InboxAskActions(props: InboxAskRowProps) {
  const gt = useGT();
  const { entry } = props;
  const { row } = entry;
  const ownerRef = askOwnerThreadRef(row);
  const openThread = useOpenThread();
  const { block } = useInboxAnswerBlock(row, null, props.sentAnswers);
  // Offered only while an answer from this row could go out (see useMoveInboxAsk).
  const place = props.movable && block === null ? props.place : null;
  const asleep = isAsleep(place);
  const openOwner = ownerRef === null ? null : () => void openThread(ownerRef);
  const move = (choice: InboxMoveChoice) => props.onMove(entry, choice);
  const ask = plainBoardText(row.item.ask);
  return (
    <>
      {place === null && openOwner === null ? null : (
        <InboxRowActions
          menu={
            <InboxRowMenu more icon={EllipsisIcon} label={gt`More for ${{ ask }}`}>
              {place === null ? null : (
                <InboxMoveMenuItems place={place} onMove={move} submenu={openOwner !== null} />
              )}
              {place === null || openOwner === null ? null : <MenuSeparator />}
              {openOwner === null ? null : (
                <MenuItem onClick={openOwner}>{gt`Open thread`}</MenuItem>
              )}
            </InboxRowMenu>
          }
        >
          {/* A snoozed row's Wake now sits beside it; ⋯ changes its time. */}
          {place === null || asleep ? null : (
            <InboxRowMenu icon={AlarmClockIcon} label={gt`Snooze ${{ ask }}`}>
              <InboxSnoozeTimes place={place} onMove={move} />
            </InboxRowMenu>
          )}
          {openOwner === null ? null : (
            <Button
              data-inbox-row-action
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Open the thread of ${{ ask }}`}
              onClick={openOwner}
            >
              <ArrowUpRightIcon />
            </Button>
          )}
        </InboxRowActions>
      )}
      {/* One slot on every Snoozed row, so their columns line up. */}
      {props.place === null || props.place === "needs" ? null : (
        <span className={cn("relative shrink-0 pr-3", !asleep && "invisible")}>
          <Button
            size="xs"
            variant="outline"
            {...(asleep ? {} : { "aria-hidden": true, tabIndex: -1 })}
            onClick={() => move({ kind: "unpark" })}
          >
            {gt`Wake now`}
          </Button>
        </span>
      )}
    </>
  );
}

const RUNNING_CARD_CLASS =
  "flex w-full min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-border bg-card px-3 py-2 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset aria-[current=true]:bg-accent";

/** One of Running's cards for an answered ask a bot is acting on. It opens the ask, as a row does. */
function InboxRunningCard(props: {
  entry: InboxItemEntry;
  stuck: boolean;
  /** Where its answer went (see InboxMainList). */
  thread: string;
  /** That thread waits on the user's own answer (Needs you lists its request). */
  waiting: boolean;
  shown: boolean;
  onOpen: () => void;
}) {
  const gt = useGT();
  const { entry } = props;
  return (
    <div role="listitem" className="flex">
      <button
        type="button"
        data-inbox-row
        data-inbox-key={entry.key}
        aria-current={props.shown || undefined}
        onClick={props.onOpen}
        className={RUNNING_CARD_CLASS}
      >
        <span className="flex w-3 shrink-0 justify-center pt-1.5">
          {props.stuck ? (
            <StuckMark />
          ) : (
            <span
              aria-hidden
              className={cn(
                "size-1.5 rounded-full",
                props.waiting ? "bg-warning" : RUNNING_DOT_CLASS,
              )}
            />
          )}
        </span>
        <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug">
          <span className={props.waiting ? "text-warning-foreground" : "text-muted-foreground"}>
            {props.waiting
              ? gt({
                  context:
                    "a Running card whose thread waits on the user, before the ask it works on",
                })`Waiting on you:`
              : gt({
                  context: "a Running card, before the ask a bot works on",
                })`Working on your answer:`}{" "}
          </span>
          <span className="font-medium text-foreground">
            <SearchHighlight text={plainBoardText(entry.row.item.ask)} />
          </span>
          {props.thread === "" ? null : (
            <span className="text-muted-foreground">
              {" · "}
              <SearchHighlight text={props.thread} />
            </span>
          )}
        </span>
        <span className="w-14 shrink-0 whitespace-nowrap pt-0.5 text-right text-muted-foreground text-xs tabular-nums">
          {entry.at === null ? null : <Age at={entry.at} />}
        </span>
      </button>
    </div>
  );
}

function StuckMark() {
  const gt = useGT();
  return (
    <span
      role="img"
      aria-label={gt({ context: "an inbox row nothing has moved in a while" })`Stuck`}
      className="size-1.5 rounded-full bg-destructive"
    />
  );
}

function UnreadMark() {
  const gt = useGT();
  return (
    <span
      data-inbox-unread
      role="img"
      aria-label={gt`Unread`}
      className="size-1.5 rounded-full bg-primary"
    />
  );
}

interface InboxClosedRowProps<Entry> {
  readonly entry: Entry;
  readonly index: number;
  readonly source: string;
  readonly shown: boolean;
  readonly onOpen: (key: string) => void;
}

/** A closed ask's row: what was answered, and where it stands (ClosedStateLabel). */
const InboxClosedAskRow = memo(function InboxClosedAskRow(
  props: InboxClosedRowProps<InboxClosedAsk>,
) {
  const { entry } = props;
  return (
    <InboxListRow
      entryKey={entry.key}
      title={plainBoardText(entry.ask)}
      index={props.index}
      shown={props.shown}
      onOpen={() => props.onOpen(entry.key)}
    >
      <InboxClosedAskLines entry={entry} source={props.source} />
    </InboxListRow>
  );
}, sameRow);

function InboxClosedAskLines(props: { readonly entry: InboxClosedAsk; readonly source: string }) {
  const gt = useGT();
  const { entry } = props;
  const state = useClosedAskState(entry);
  return (
    <InboxRowLines
      glyph={entry.type === "" ? CircleCheckIcon : askGlyph(entry.type)}
      source={props.source}
      sourceColor={boardItemDomain(entry.desk, { domain: entry.domain })?.color ?? null}
      title={plainBoardText(entry.ask)}
      summary={
        entry.answer !== null
          ? gt`You answered: ${{ answer: readableBoardAnswer(entry.answer.text) }}`
          : plainBoardText(entry.summary)
      }
      at={entry.at}
      status={
        <InboxRowStatus>
          <ClosedStateLabel state={state} />
        </InboxRowStatus>
      }
    />
  );
}

/** A job's row in Recently closed: how it ended. */
const InboxEndedRunRow = memo(function InboxEndedRunRow(
  props: InboxClosedRowProps<InboxEndedRunEntry>,
) {
  const { entry } = props;
  return (
    <InboxListRow
      entryKey={entry.key}
      title={entry.title}
      index={props.index}
      shown={props.shown}
      onOpen={() => props.onOpen(entry.key)}
    >
      <InboxRowLines
        glyph={ListChecksIcon}
        source={props.source}
        sourceColor={null}
        title={entry.title}
        summary=""
        at={entry.at}
        status={
          <InboxRowStatus>
            <EndedRunLabel status={entry.status} />
          </InboxRowStatus>
        }
      />
    </InboxListRow>
  );
}, sameRow);

const InboxSettledRow = memo(function InboxSettledRow(props: {
  readonly entry: InboxSettledEntry;
  readonly index: number;
  readonly source: string;
  readonly onOpen: (thread: InboxSettledEntry["thread"]) => void;
}) {
  const gt = useGT();
  const { entry } = props;
  const title = inboxThreadTitle(entry.thread.title, gt);
  return (
    <InboxListRow
      entryKey={entry.key}
      title={title}
      index={props.index}
      onOpen={() => props.onOpen(entry.thread)}
    >
      <InboxRowLines
        glyph={MessageSquareIcon}
        source={props.source}
        sourceColor={null}
        title={title}
        summary=""
        at={entry.at}
      />
    </InboxListRow>
  );
}, sameRow);

const InboxReplyRow = memo(function InboxReplyRow(props: {
  readonly entry: InboxReplyEntry;
  readonly index: number;
  readonly machine: string;
  readonly onOpen: (thread: InboxReplyEntry["thread"]) => void;
}) {
  const gt = useGT();
  const { entry } = props;
  const title = inboxThreadTitle(entry.thread.title, gt);
  return (
    <InboxListRow
      entryKey={entry.key}
      title={title}
      index={props.index}
      onOpen={() => props.onOpen(entry.thread)}
    >
      <InboxRowLines
        glyph={MessageSquareIcon}
        mark={<UnreadMark />}
        title={title}
        unread
        source={props.machine}
        sourceColor={null}
        summary=""
        status={<InboxRowStatus>{gt`Reply waiting`}</InboxRowStatus>}
        at={entry.at}
      />
    </InboxListRow>
  );
}, sameRow);

/**
 * A thread waiting on the user, among Needs you's asks: its title, the card's own title, what it
 * asks for, its machine and how long it has waited.
 */
const InboxRequestRow = memo(function InboxRequestRow(props: {
  readonly entry: InboxRequestEntry;
  readonly index: number;
  readonly machine: string;
  readonly shown: boolean;
  readonly onOpen: (entry: InboxRequestEntry) => void;
}) {
  const gt = useGT();
  const { entry } = props;
  const labels = useInboxRequestLabels();
  const title = inboxThreadTitle(entry.thread.title, gt);
  return (
    <InboxListRow
      entryKey={entry.key}
      request={entry.request}
      title={title}
      index={props.index}
      shown={props.shown}
      onOpen={() => props.onOpen(entry)}
    >
      <InboxRowLines
        glyph={REQUEST_GLYPHS[entry.request]}
        title={title}
        signals={entry.more === 0 ? null : <InboxRequestMore count={entry.more} />}
        source={props.machine}
        sourceColor={null}
        summary={entry.title ?? ""}
        status={
          <InboxRowStatus waiting>
            <SearchHighlight text={labels[entry.request]} />
          </InboxRowStatus>
        }
        at={entry.at}
      />
    </InboxListRow>
  );
}, sameRow);

/** "Wakes Mon 9:00 AM", or "No wake time", on a snoozed ask's row. */
function WakeLabel(props: { at: string | null }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const now = new Date(Date.parse(`${useNowMinute()}:00.000Z`));
  const day = {
    today: gt({ context: "an ask wakes later today, after Wakes and before a time" })`today`,
    tomorrow: gt({ context: "an ask wakes tomorrow, after Wakes and before a time" })`tomorrow`,
  };
  const when = props.at === null ? null : inboxWakeLabel(props.at, now, locale, day);
  return when === null
    ? gt({ context: "a snoozed ask that wakes only by hand" })`No wake time`
    : gt`Wakes ${{ when }}`;
}
