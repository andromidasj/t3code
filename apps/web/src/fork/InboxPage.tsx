import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { Navigate, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  AlarmClockIcon,
  ArchiveIcon,
  ArrowUpRightIcon,
  EllipsisIcon,
  FilterIcon,
  InboxIcon,
  SearchIcon,
  SquarePenIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { draftPenClassName } from "~/components/sidebar/SidebarThreadRow";
import { Badge } from "~/components/ui/badge";
import { Kbd } from "~/components/ui/kbd";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "~/components/ui/empty";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import { SidebarInset } from "~/components/ui/sidebar";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { queuedRunEditDraftId, useThreadHasUnsentDraft } from "~/composerDraftStore";
import { isElectron } from "~/env";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { useQuietThreadShells } from "~/state/entities";
import { useEnvironments } from "~/state/environments";

import { boardItemDomain, findBoardItem, plainBoardText, type BoardItemRow } from "./board.logic";
import { boardThreadLinkRef } from "./boardAnswer.logic";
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
import { useForkSettings } from "./forkSettings";
import {
  findInboxAsk,
  findInboxRequest,
  inboxMovePlace,
  inboxRunningEntries,
  inboxPriority,
  inboxTabCount,
  isAsleep,
  isInboxFilterActive,
  inboxClosedDay,
  inboxNeedsRows,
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
} from "./inbox.logic";
import { InboxFilterMenu, InboxFilterPills } from "./InboxFilterMenu";
import { InboxZero } from "./InboxZero";
import {
  InboxSearchBar,
  InboxSearchQuery,
  openInboxSearch,
  SearchHighlight,
  useInboxSearch,
} from "./inboxSearch";
import { inboxAriaKeyShortcut, inboxShortcutLabel } from "./inboxShortcuts.logic";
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
import { InboxProjectCard } from "./InboxProjects";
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
import { Age, inboxThreadTitle, useInboxTabLabels } from "./InboxSidebar";
import { onInboxListKeyDown } from "./inboxKeys";
import {
  focusInboxList,
  INBOX_PATH,
  inboxScrollPlace,
  isInboxAskUnread,
  rememberInboxRowFocus,
  rememberInboxScroll,
  takeInboxScroll,
  useActiveSpaceViewKey,
  useInboxOpened,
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
 * The Space's Inbox in the main panel: the place its sidebar section opened (InboxSections) as
 * the title, with its bot, domain and label picks as pills beside it and in the Filter menu, and
 * its asks, or the card of one whose answers start a new thread (InboxAskPanel). In the Split layout
 * the list stays, and whatever it opens shows in the right panel beside it (InboxSplit).
 */
export function InboxPage() {
  const gt = useGT();
  const inboxMode = useInboxMode();
  const split = useInboxSplit();
  const tab = useRouteInboxTab();
  const { inboxItem, inboxRequest, inboxFind, inboxFindIn, inboxClosed, inboxRun } = useSearch({
    from: "/_chat/inbox",
  });
  const { all, model: picked, filter, setFilter, data } = useInbox(inboxMode);
  const model = useSearchedInboxModel(picked);
  useInboxStepKeys(model);
  const search = useInboxSearch(tab);
  const router = useRouter();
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
  // What Running and Recently closed open, in the list's place or beside it.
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
  // Projects' own links open in the page's panel, which has the toggle and its keys there.
  const pagePanel = !split || (tab === "projects" && !splitOpen);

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
            className="border-border/60 border-b"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2 [-webkit-app-region:no-drag]">
              <h1 className="flex min-w-0 shrink-0 items-center gap-2 font-semibold text-sm">
                <InboxIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{labels[tab]}</span>
              </h1>
              <InboxFilterPills
                all={all}
                tab={tab}
                filter={filter}
                desks={desks}
                onChange={setFilter}
              />
            </div>
            <div className="ms-auto flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
              <InboxSearchButton onClick={() => openInboxSearch(router)} />
              <InboxFilterMenu
                all={all}
                tab={tab}
                filter={filter}
                desks={desks}
                onChange={setFilter}
              />
              <BoardRefreshStatus
                board={board}
                onConnect={() => void navigate({ to: "/settings/labs" })}
              />
              {pagePanel || splitOpen ? null : (
                <>
                  {/* In the header, where a no-drag button beats the drag region under it. */}
                  <span aria-hidden className="w-7 shrink-0 sm:w-6" />
                  <InboxSplitTitlebarControls
                    open={false}
                    available={reopenSplit !== null}
                    onToggle={() => reopenSplit?.()}
                  />
                </>
              )}
            </div>
          </WorkspacePageHeader>
          {inboxFind !== undefined ? (
            <InboxFindAsk
              find={{ key: inboxFind, environmentId: inboxFindIn ?? null }}
              all={all}
              board={board}
            />
          ) : !split && askKey !== null ? (
            <InboxAskPanel key={askKey} itemKey={askKey} panelRef={panelRef} />
          ) : !split && detail !== null ? (
            detail.content
          ) : (
            /* Keyed so the list opens afresh, and takes focus, on each tab and in each Space. */
            <InboxMainList
              key={place}
              openKey={selection?.key ?? null}
              model={model}
              tab={tab}
              label={labels[tab]}
              filtered={filtered}
              search={search}
              boardRead={board.data !== null || !board.loading}
              unreadAsks={board.failed.length > 0 || desks.some((desk) => desk.errors.length > 0)}
              pending={(board.data === null && board.loading) || board.unanswered.length > 0}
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
  if (last === null || last.place !== place) return null;
  const { key } = last;
  const ask = findInboxAsk(all, key);
  if (ask !== null && ask.tab === tab) return () => void openItem(ask.entry.row, { tab });
  const request = tab === "needs" ? findInboxRequest(all, key) : null;
  if (request !== null) return () => void openRequest(request);
  if (tab === "running" && all.runs.some((entry) => entry.key === key)) return () => openRun(key);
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
 * read then), in its tab; else open on Recently closed when it closed lately, else the list.
 */
function InboxFindAsk(props: {
  find: BoardAskRef;
  all: InboxModel;
  board: Pick<BoardDataSnapshot, "data" | "unanswered">;
}) {
  const gt = useGT();
  const openItem = useOpenInboxItem();
  const navigate = useNavigate();
  const key = resolveBoardAsk(props.board, props.find);
  const open = useStableCallback((resolved: string | null) => {
    const found = resolved === null ? null : findInboxAsk(props.all, resolved);
    if (found !== null) {
      void openItem(found.entry.row, { tab: found.tab, replace: true });
      return;
    }
    const closed = props.all.closed.find(
      (candidate) => isClosedAsk(candidate) && candidate.key === resolved,
    );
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
    if (key !== undefined) open(key);
  }, [key, open]);
  return (
    <p className="px-4 py-16 text-center text-muted-foreground text-sm">{gt`Loading the board…`}</p>
  );
}

function InboxMainList(props: {
  /** What the Split layout shows beside the list, whose row is marked; else null. */
  openKey: string | null;
  model: InboxModel;
  tab: InboxTab;
  label: string;
  filtered: boolean;
  /** The Board has been read, so its asks lead the list rather than arriving under its replies. */
  boardRead: boolean;
  /**
   * A Board's read failed or a desk of the Space reports files it couldn't read, so an empty
   * Needs you may hide asks.
   */
  unreadAsks: boolean;
  /** A Board hasn't answered yet, so an empty Needs you may still fill. */
  pending: boolean;
  /** The list's search query while its field is open (searchInbox already applied), else null. */
  search: string | null;
}) {
  const gt = useGT();
  const { tab, model, openKey } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- each visit to Needs you reads again the thread requests' cards not read yet from their environments
  useEffect(() => {
    if (tab === "needs") retryInboxRequestCards();
  }, [tab]);
  const searching = props.search !== null && props.search.trim() !== "";
  const spaceKey = useActiveSpaceViewKey();
  const closeSearch = () => {
    setInboxSearch(inboxSearchKey(spaceKey, tab), null);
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
          ? [{ id: "projects", label: null, entries: model.projects }]
          : [
              {
                id: tab,
                label: null,
                entries: tab === "snoozed" ? model.snoozed : inboxNeedsRows(model, now),
              },
            ];
  const shellTitles = new Map(
    shells.map((shell) => [
      scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id)),
      shell.title,
    ]),
  );
  const settled = gt({ context: "a settled thread" })`Settled`;
  const requestLabels = useInboxRequestLabels();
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
  const row = (entry: InboxListEntry) => {
    const stuck = stuckKeys.has(entry.key);
    switch (entry.kind) {
      case "request":
        return (
          <InboxRequestRow
            key={entry.key}
            entry={entry}
            machine={sourceOf(entry)}
            labels={requestLabels}
            shown={entry.key === openKey}
            onOpen={() => void openRequest(entry)}
          />
        );
      case "run":
        return (
          <InboxRunCard
            key={entry.key}
            entry={entry}
            shown={entry.key === openKey}
            onOpen={() => openRun(entry.key)}
          />
        );
      case "project":
        return <InboxProjectCard key={entry.key} entry={entry} source={sourceOf(entry)} />;
      case "ended":
        return (
          <InboxClosedRowFrame
            key={entry.key}
            entryKey={entry.key}
            source={sourceOf(entry)}
            color={null}
            title={entry.title}
            detail=""
            at={entry.at}
            state={<EndedRunLabel status={entry.status} />}
            shown={entry.key === openKey}
            onOpen={() => openClosed(entry.key)}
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
            shown={entry.key === openKey}
            onOpen={() => void openItem(entry.row, { tab })}
          />
        ) : (
          <InboxAskRow
            key={entry.key}
            entry={entry}
            source={sourceOf(entry)}
            now={now}
            place={inboxMovePlace(model, entry.key)}
            movable={inboxShown}
            stuck={stuck}
            unread={isInboxAskUnread(opened, entry.key, entry.row.item)}
            environments={environments}
            sentAnswers={sentAnswers}
            shown={entry.key === openKey}
            onOpen={() => void openItem(entry.row, { tab })}
            onMove={(move) => void moveAsk(entry.row, move)}
          />
        );
      case "closed":
        return (
          <InboxClosedAskRow
            key={entry.key}
            entry={entry}
            source={sourceOf(entry)}
            shown={entry.key === openKey}
            onOpen={() => openClosed(entry.key)}
          />
        );
      case "settled":
        return (
          <InboxSettledRow
            key={entry.key}
            entry={entry}
            source={sourceOf(entry)}
            onOpen={() =>
              void openThread({
                environmentId: entry.thread.environmentId,
                threadId: entry.thread.id,
              })
            }
          />
        );
    }
  };

  const empty = groups.every((group) => group.entries.length === 0) && replies.length === 0;
  const results = groups.reduce((count, group) => count + group.entries.length, 0) + replies.length;
  // Needs you with nothing waiting, filters off, no search and every Board and desk read.
  const zero =
    empty &&
    tab === "needs" &&
    !props.filtered &&
    !searching &&
    !props.unreadAsks &&
    !props.pending;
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
  // Counted, not measured: `ch` sizes the column to the longest source, so rows stay cheap.
  const sourceChars = Math.max(
    0,
    ...groups.flatMap((group) => group.entries.map((entry) => sourceOf(entry).length)),
  );
  const listProps = {
    ref: listRef,
    "data-inbox-list": true,
    "data-inbox-tab": tab,
    role: "region",
    "aria-label": props.label,
    onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (props.search !== null && !event.nativeEvent.isComposing) {
        const row = event.target instanceof HTMLElement ? event.target : null;
        const bare = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
        if (event.key === "Escape" && bare) {
          event.preventDefault();
          closeSearch();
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
          event.currentTarget.querySelector<HTMLElement>("[data-inbox-search-input]")?.focus();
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
  const searchBar =
    props.search === null ? null : (
      <InboxSearchBar tab={tab} query={props.search} results={results} onClose={closeSearch} />
    );
  if (zero) {
    return (
      // Inbox zero's scene runs edge to edge, with no scrollbar gutters beside it.
      <div {...listProps} className="min-h-0 flex-1 overflow-y-auto">
        {searchBar}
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
  return (
    <div
      {...listProps}
      // Anchoring on rows still at their content-visibility placeholder size would throw a
      // restored scroll back to the top.
      className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
    >
      {searchBar}
      {empty ? (
        <InboxEmpty
          tab={tab}
          filtered={props.filtered}
          searching={searching}
          unreadAsks={props.unreadAsks}
          pending={props.pending}
        />
      ) : null}
      {empty ? null : (
        <InboxSearchQuery query={searching ? (props.search ?? "") : ""}>
          <div
            className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-2 py-2"
            style={
              {
                "--inbox-source-width": `min(${sourceChars + 2}ch + 0.875rem, 11rem)`,
              } as CSSProperties
            }
          >
            {groups.map((group) =>
              group.entries.length === 0 ? null : group.label === null ? (
                <div
                  key={group.id}
                  role="list"
                  aria-label={tab === "projects" ? gt`Projects` : gt`Asks`}
                  className={cn(
                    "flex flex-col",
                    (tab === "running" || tab === "projects") && "gap-1.5",
                  )}
                >
                  {group.entries.map(row)}
                </div>
              ) : (
                <InboxGroup key={group.id} label={group.label}>
                  {group.entries.map(row)}
                </InboxGroup>
              ),
            )}
            {replies.length === 0 ? null : (
              <InboxGroup
                label={gt({
                  context: "inbox group of the user's threads with an unseen reply",
                })`Replies`}
              >
                {replies.map((entry) => (
                  <InboxReplyRow
                    key={entry.key}
                    entry={entry}
                    onOpen={() =>
                      void openThread({
                        environmentId: entry.thread.environmentId,
                        threadId: entry.thread.id,
                      })
                    }
                  />
                ))}
              </InboxGroup>
            )}
          </div>
        </InboxSearchQuery>
      )}
      {tab === "closed" ? null : (
        <div className="mx-auto flex w-full max-w-5xl px-2 pt-1 pb-6">
          <InboxRecentlyClosedLink count={model.closed.length} />
        </div>
      )}
    </div>
  );
}

/** Opens the list's search, as Search the List's key does, which it names. */
function InboxSearchButton(props: { onClick: () => void }) {
  const gt = useGT();
  const { inboxShortcuts } = useForkSettings();
  const label = inboxShortcutLabel(inboxShortcuts, "searchList", navigator.platform);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Search the list`}
            aria-keyshortcuts={inboxAriaKeyShortcut(
              inboxShortcuts,
              "searchList",
              navigator.platform,
            )}
            onClick={props.onClick}
          />
        }
      >
        <SearchIcon />
      </TooltipTrigger>
      <TooltipPopup>
        {gt`Search the list`}
        {label === null ? null : <Kbd className="ms-1.5">{label}</Kbd>}
      </TooltipPopup>
    </Tooltip>
  );
}

/** A labelled group of rows under a tab's asks. */
function InboxGroup(props: { label: string; children: React.ReactNode }) {
  return (
    <section aria-label={props.label} className="flex flex-col gap-1">
      <h2 className="px-3 font-medium text-2xs text-muted-foreground uppercase tracking-wide">
        {props.label}
      </h2>
      <div role="list" aria-label={props.label} className="flex flex-col">
        {props.children}
      </div>
    </section>
  );
}

/** After a list's rows: what closed in the last 7 days, listed in the main panel. */
function InboxRecentlyClosedLink(props: { count: number }) {
  const gt = useGT();
  const navigate = useNavigate();
  return (
    <button
      type="button"
      data-inbox-recently-closed
      onClick={() => void navigate({ to: INBOX_PATH, search: inboxTabSearch("closed") })}
      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-muted-foreground text-xs outline-none transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
    >
      <ArchiveIcon aria-hidden className="size-3.5" />
      {gt({ context: "link to the asks closed in the last 7 days" })`Recently closed`}
      {props.count === 0 ? null : <span className="tabular-nums">{props.count}</span>}
    </button>
  );
}

function InboxEmpty(props: {
  tab: InboxTab;
  filtered: boolean;
  searching: boolean;
  unreadAsks: boolean;
  pending: boolean;
}) {
  const gt = useGT();
  const unknown = props.tab === "needs" && !props.filtered;
  const text = props.searching
    ? gt`Nothing in this list matches your search.`
    : props.filtered
      ? gt`No asks here match this filter.`
      : unknown && props.unreadAsks
        ? gt`Some asks couldn't be read. Refresh the board to try again.`
        : unknown && props.pending
          ? gt`Loading the board…`
          : {
              needs: gt`Nothing needs you here.`,
              running: gt`Nothing running here.`,
              projects: gt`No projects here.`,
              closed: gt`Nothing closed in the last 7 days.`,
              snoozed: gt`No snoozed asks.`,
            }[props.tab];
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          {props.searching ? <SearchIcon /> : props.filtered ? <FilterIcon /> : <InboxIcon />}
        </EmptyMedia>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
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

function InboxDraftMark() {
  const gt = useGT();
  return (
    <span role="img" aria-label={gt`Unsent draft`} className="inline-flex">
      <SquarePenIcon aria-hidden className={draftPenClassName} />
    </span>
  );
}

function InboxAskRow(props: {
  entry: InboxItemEntry;
  /** Its own thread's title, else its desk's name (see InboxMainList). */
  source: string;
  now: number;
  /** How it can move; null for a row that doesn't. */
  place: InboxMovePlace | null;
  stuck: boolean;
  unread: boolean;
  environments: Parameters<typeof resolveInboxItemTarget>[1];
  sentAnswers: BoardSentAnswers;
  /** The Split layout has it open beside the list. */
  shown: boolean;
  onOpen: () => void;
  /** False beside Threads, where a list reached by Back offers no moves. */
  movable: boolean;
  onMove: (move: InboxMoveChoice) => void;
}) {
  const gt = useGT();
  const { row } = props.entry;
  const { item, desk } = row;
  const domain = boardItemDomain(desk, item);
  const ownerRef = askOwnerThreadRef(row);
  const { block, override } = useInboxAnswerBlock(row, null, props.sentAnswers);
  const draft = useInboxAskHasDraft(row, resolveInboxItemTarget(row, props.environments, override));
  // Offered only while an answer from this row could go out (see useMoveInboxAsk).
  const place = props.movable && block === null ? props.place : null;
  // Snoozed's rows say when they wake, or that they have no wake time.
  const wake = props.place !== null && props.place !== "needs";
  const priority = inboxPriority(item, props.now);
  const sent = props.entry.sent;
  const detail =
    sent !== null
      ? gt`You answered: ${{ answer: sent.answer }}`
      : item.banner !== null
        ? item.banner
        : plainBoardText(item.summary);
  const [menuOpen, setMenuOpen] = useState(false);
  const openThread = useOpenThread();
  const openOwner = ownerRef === null ? null : () => void openThread(ownerRef);
  const ask = plainBoardText(item.ask);
  // Snooze, Open thread and ⋯ stand in for the labels and age on hover.
  const hasActions = place !== null || openOwner !== null;
  const asleep = isAsleep(place);
  const labels = item.labels.map((label) => (
    <Badge key={label} size="sm" variant={label === "urgent" ? "error" : "outline"}>
      {label}
    </Badge>
  ));
  const wakeNow = (
    <Button size="xs" variant="outline" onClick={() => props.onMove({ kind: "unpark" })}>
      {gt`Wake now`}
    </Button>
  );
  // The row is one box: its button covers it (after:inset-0) and it carries the highlight, so
  // Wake now, outside the button, sits inside both. The wake time sits under the ask with Wake
  // now and the labels when narrow, beside the source when medium, and before the bars when wide.
  return (
    <div
      role="listitem"
      className={cn(
        "group/row relative flex flex-wrap rounded-lg transition-colors [contain-intrinsic-size:auto_4rem] [content-visibility:auto] has-[[data-inbox-row]:focus-visible]:bg-accent",
        props.shown
          ? "not-has-[[data-inbox-row]:focus-visible]:bg-primary/8 dark:not-has-[[data-inbox-row]:focus-visible]:bg-primary/20"
          : "hover:not-has-[[data-inbox-row]:focus-visible]:bg-accent/50",
      )}
      onContextMenu={(event) => {
        if (place === null && openOwner === null) return;
        event.preventDefault();
        setMenuOpen(true);
      }}
    >
      <button
        type="button"
        data-inbox-row
        data-inbox-key={props.entry.key}
        aria-current={props.shown || undefined}
        onClick={props.onOpen}
        className="flex min-w-0 flex-1 items-start gap-3 px-3 py-2.5 text-left outline-none after:absolute after:inset-0 after:rounded-lg"
      >
        <span className="flex w-3 shrink-0 flex-col items-center gap-1.5 pt-1.5">
          {props.stuck ? <StuckMark /> : null}
          {/* A stuck row's red dot stands in for the unread one; its bold title still says unread. */}
          {props.unread && !props.stuck ? (
            <span
              data-inbox-unread
              role="img"
              aria-label={gt`Unread`}
              className="size-2 rounded-full bg-primary"
            />
          ) : null}
          {draft ? <InboxDraftMark /> : null}
        </span>
        <span className="hidden w-(--inbox-source-width) shrink-0 items-center gap-1.5 pt-0.5 text-muted-foreground text-xs @2xl/inbox:flex">
          <SourceDot color={domain?.color ?? null} />
          <span className="truncate">
            <SearchHighlight text={props.source} />
          </span>
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span
            className={cn(
              "flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs",
              wake ? "@4xl/inbox:hidden" : "@2xl/inbox:hidden",
            )}
          >
            <span className="flex min-w-0 items-center gap-1.5 @2xl/inbox:hidden">
              <SourceDot color={domain?.color ?? null} />
              <span className="truncate">
                <SearchHighlight text={props.source} />
              </span>
            </span>
            {wake ? (
              <span className="hidden min-w-0 items-center gap-1.5 @md/inbox:flex">
                <span aria-hidden className="@2xl/inbox:hidden">
                  ·
                </span>
                <WakeLabel at={props.entry.wakeAt} />
              </span>
            ) : null}
          </span>
          <span className="line-clamp-2 text-sm leading-snug">
            <span className={cn("text-foreground", props.unread ? "font-semibold" : "font-medium")}>
              <SearchHighlight text={ask} />
            </span>
            {detail === "" ? null : (
              <span className="text-muted-foreground">
                {" "}
                <SearchHighlight text={detail} />
              </span>
            )}
          </span>
        </span>
        {/* The row's actions take this corner while they show. */}
        <span
          data-inbox-row-meta
          className={cn(
            "flex shrink-0 items-center justify-end gap-2 pt-0.5",
            hasActions &&
              "min-w-20 group-hover/row:invisible group-has-data-popup-open/row:invisible group-has-[[data-inbox-row-action]:focus-visible]/row:invisible",
          )}
        >
          {labels.length === 0 ? null : (
            <span className="hidden items-center gap-2 @md/inbox:flex">{labels}</span>
          )}
          {wake ? (
            <span className="hidden @4xl/inbox:flex">
              <WakeLabel at={props.entry.wakeAt} />
            </span>
          ) : null}
          <PriorityBars level={priority} />
          <span className="w-14 whitespace-nowrap text-right text-muted-foreground text-xs tabular-nums">
            {props.entry.at === null ? null : <Age at={props.entry.at} />}
          </span>
        </span>
      </button>
      {wake ? (
        // One slot on every Snoozed row, so their columns line up; clear of Open thread and ⋯,
        // which show over this corner on hover.
        <span className="relative hidden shrink-0 items-start pt-2 pr-16 @md/inbox:flex">
          {asleep ? (
            wakeNow
          ) : (
            <span aria-hidden className="invisible">
              <Button size="xs" variant="outline" tabIndex={-1}>
                {gt`Wake now`}
              </Button>
            </span>
          )}
        </span>
      ) : null}
      {wake || labels.length > 0 ? (
        <span className="relative flex basis-full flex-wrap items-center gap-2 pr-3 pb-2.5 pl-9 @md/inbox:hidden">
          {asleep ? wakeNow : null}
          {wake ? <WakeLabel at={props.entry.wakeAt} /> : null}
          {labels}
        </span>
      ) : null}
      {hasActions ? (
        <span className="absolute top-1.5 right-2 flex items-center gap-0.5 opacity-0 group-hover/row:opacity-100 has-focus-visible:opacity-100 has-data-popup-open:opacity-100">
          {/* A snoozed row's Wake now sits beside it; ⋯ changes its time. */}
          {place === null || isAsleep(place) ? null : (
            <Menu>
              <MenuTrigger
                data-inbox-row-action
                aria-label={gt`Snooze ${{ ask }}`}
                render={<Button size="icon-xs" variant="ghost" />}
              >
                <AlarmClockIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                <InboxSnoozeTimes place={place} onMove={props.onMove} />
              </MenuPopup>
            </Menu>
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
          <Menu open={menuOpen} onOpenChange={setMenuOpen}>
            <MenuTrigger
              data-inbox-row-action
              aria-label={gt`More for ${{ ask }}`}
              render={<Button size="icon-xs" variant="ghost" />}
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              {place === null ? null : (
                <InboxMoveMenuItems
                  place={place}
                  onMove={props.onMove}
                  submenu={openOwner !== null}
                />
              )}
              {openOwner === null ? null : (
                <>
                  {place === null ? null : <MenuSeparator />}
                  <MenuItem onClick={openOwner}>{gt`Open thread`}</MenuItem>
                </>
              )}
            </MenuPopup>
          </Menu>
        </span>
      ) : null}
    </div>
  );
}

const RUNNING_CARD_CLASS =
  "flex w-full min-w-0 items-start gap-3 rounded-lg border border-border bg-card px-3 py-2 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent not-focus-visible:aria-[current=true]:bg-primary/8 dark:not-focus-visible:aria-[current=true]:bg-primary/20";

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
              className={cn("size-1.5 rounded-full", props.waiting ? "bg-warning" : "bg-success")}
            />
          )}
        </span>
        <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug">
          <span className="text-muted-foreground">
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
      className="size-2 rounded-full bg-destructive"
    />
  );
}

/** A row's whole highlight is its background: no ring, border or bar, focused, open or neither. */
const ROW_BUTTON_CLASS =
  "flex w-full min-w-0 items-start gap-3 rounded-lg px-3 py-2.5 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent not-focus-visible:aria-[current=true]:bg-primary/8 dark:not-focus-visible:aria-[current=true]:bg-primary/20";

/** A closed ask's row: what was answered, and where it stands (ClosedStateLabel). */
function InboxClosedAskRow(props: {
  entry: InboxClosedAsk;
  source: string;
  shown: boolean;
  onOpen: () => void;
}) {
  const gt = useGT();
  const { entry } = props;
  const state = useClosedAskState(entry);
  const domain = boardItemDomain(entry.desk, { domain: entry.domain });
  const detail =
    entry.answer !== null
      ? gt`You answered: ${{ answer: entry.answer.text }}`
      : plainBoardText(entry.summary);
  return (
    <InboxClosedRowFrame
      entryKey={entry.key}
      source={props.source}
      color={domain?.color ?? null}
      title={plainBoardText(entry.ask)}
      detail={detail}
      at={entry.at}
      state={<ClosedStateLabel state={state} />}
      shown={props.shown}
      onOpen={props.onOpen}
    />
  );
}

function InboxSettledRow(props: { entry: InboxSettledEntry; source: string; onOpen: () => void }) {
  const gt = useGT();
  return (
    <InboxClosedRowFrame
      entryKey={props.entry.key}
      source={props.source}
      color={null}
      title={inboxThreadTitle(props.entry.thread.title, gt)}
      detail=""
      at={props.entry.at}
      state={null}
      shown={false}
      onOpen={props.onOpen}
    />
  );
}

function InboxClosedRowFrame(props: {
  entryKey: string;
  source: string;
  color: string | null;
  title: string;
  detail: string;
  at: string;
  state: React.ReactNode;
  shown: boolean;
  onOpen: () => void;
}) {
  return (
    <div
      role="listitem"
      className="flex [contain-intrinsic-size:auto_3rem] [content-visibility:auto]"
    >
      <button
        type="button"
        data-inbox-row
        data-inbox-key={props.entryKey}
        aria-current={props.shown || undefined}
        onClick={props.onOpen}
        className={ROW_BUTTON_CLASS}
      >
        <span className="w-3 shrink-0" />
        <span className="hidden w-(--inbox-source-width) shrink-0 items-center gap-1.5 pt-0.5 text-muted-foreground text-xs @2xl/inbox:flex">
          <SourceDot color={props.color} />
          <span className="truncate">
            <SearchHighlight text={props.source} />
          </span>
        </span>
        <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug">
          <span className="font-medium">
            <SearchHighlight text={props.title} />
          </span>
          {props.detail === "" ? null : (
            <span className="text-muted-foreground">
              {" "}
              <SearchHighlight text={props.detail} />
            </span>
          )}
        </span>
        {props.state === null ? null : (
          <span className="shrink-0 whitespace-nowrap pt-0.5 text-xs">{props.state}</span>
        )}
        <span className="w-14 shrink-0 whitespace-nowrap pt-0.5 text-right text-muted-foreground text-xs tabular-nums">
          <Age at={props.at} />
        </span>
      </button>
    </div>
  );
}

function InboxReplyRow(props: { entry: InboxReplyEntry; onOpen: () => void }) {
  const gt = useGT();
  const title = inboxThreadTitle(props.entry.thread.title, gt);
  return (
    <div role="listitem" className="flex">
      <button
        type="button"
        data-inbox-row
        data-inbox-key={props.entry.key}
        onClick={props.onOpen}
        className={ROW_BUTTON_CLASS}
      >
        <span className="flex w-3 shrink-0 justify-center pt-1.5">
          <span aria-hidden className="size-2 rounded-full bg-primary" />
        </span>
        <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug">
          <span className="font-semibold">
            <SearchHighlight text={title} />
          </span>
          <span className="text-muted-foreground"> {gt`Reply waiting`}</span>
        </span>
        <span className="w-14 shrink-0 whitespace-nowrap pt-0.5 text-right text-muted-foreground text-xs tabular-nums">
          {props.entry.at === null ? null : <Age at={props.entry.at} />}
        </span>
      </button>
    </div>
  );
}

/**
 * A thread waiting on the user, among Needs you's asks: its title, what it asks for and the
 * card's own title, its machine and how long it has waited.
 */
function InboxRequestRow(props: {
  entry: InboxRequestEntry;
  machine: string;
  labels: Readonly<Record<InboxRequestEntry["request"], string>>;
  shown: boolean;
  onOpen: () => void;
}) {
  const gt = useGT();
  const { entry } = props;
  const detail = [props.labels[entry.request], entry.title]
    .filter((part) => part !== null)
    .join(": ");
  return (
    <div role="listitem" className="flex">
      <button
        type="button"
        data-inbox-row
        data-inbox-key={entry.key}
        data-inbox-request={entry.request}
        aria-current={props.shown || undefined}
        onClick={props.onOpen}
        className={ROW_BUTTON_CLASS}
      >
        <span className="flex w-3 shrink-0 justify-center pt-1.5">
          <span aria-hidden className="size-2 rounded-full bg-warning" />
        </span>
        <span className="hidden w-(--inbox-source-width) shrink-0 items-center gap-1.5 pt-0.5 text-muted-foreground text-xs @2xl/inbox:flex">
          <span className="truncate">
            <SearchHighlight text={props.machine} />
          </span>
        </span>
        <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug">
          <span className="font-medium">
            <SearchHighlight text={inboxThreadTitle(entry.thread.title, gt)} />
          </span>
          <span className="text-muted-foreground">
            {" "}
            <SearchHighlight text={detail} />
          </span>
          {entry.more === 0 ? null : (
            <>
              {" "}
              <InboxRequestMore count={entry.more} />
            </>
          )}
        </span>
        <span className="w-14 shrink-0 whitespace-nowrap pt-0.5 text-right text-muted-foreground text-xs tabular-nums">
          {entry.at === null ? null : <Age at={entry.at} />}
        </span>
      </button>
    </div>
  );
}

/** "wakes Mon 9:00 AM", or "No wake time", on a snoozed ask's row. */
function WakeLabel(props: { at: string | null }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const now = new Date(Date.parse(`${useNowMinute()}:00.000Z`));
  const day = {
    today: gt({ context: "an ask wakes later today, before a time" })`Today`,
    tomorrow: gt({ context: "an ask wakes tomorrow, before a time" })`Tomorrow`,
  };
  const when = props.at === null ? null : inboxWakeLabel(props.at, now, locale, day);
  return (
    <span className="whitespace-nowrap text-muted-foreground text-xs">
      {when === null
        ? gt({ context: "a snoozed ask that wakes only by hand" })`No wake time`
        : gt`wakes ${{ when }}`}
    </span>
  );
}

function SourceDot(props: { color: string | null }) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-2 shrink-0 rounded-full",
        props.color === null && "bg-muted-foreground/40",
      )}
      style={props.color === null ? undefined : { background: props.color }}
    />
  );
}

const BAR_HEIGHTS = ["h-1/4", "h-2/4", "h-3/4", "h-full"] as const;

function PriorityBars(props: { level: 1 | 2 | 3 | 4 }) {
  const gt = useGT();
  return (
    <span
      role="img"
      aria-label={gt`Priority ${{ level: props.level }} of 4`}
      className="flex h-3 items-end gap-px"
    >
      {BAR_HEIGHTS.map((height, index) => (
        <span
          key={height}
          className={cn(
            "w-[3px] rounded-xs",
            height,
            index < props.level
              ? props.level === 4
                ? "bg-destructive"
                : "bg-foreground/60"
              : "bg-muted-foreground/20",
          )}
        />
      ))}
    </span>
  );
}
