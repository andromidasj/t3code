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
  SquarePenIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";

import { draftPenClassName } from "~/components/sidebar/SidebarThreadRow";
import { Badge } from "~/components/ui/badge";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "~/components/ui/empty";
import { Spinner } from "~/components/ui/spinner";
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
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { useProjects, useQuietThreadShells, useVisibleThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";

import {
  boardItemDomain,
  boardProjectKey,
  collectBoardToday,
  deskProjectKeys,
  plainBoardText,
  type BoardItemRow,
} from "./board.logic";
import { boardThreadLinkRef } from "./boardAnswer.logic";
import { useHasBoardReplyDraft } from "./BoardItemAnswer";
import type { BoardData, BoardDataSnapshot } from "./boardData";
import { resolveBoardAsk, type BoardAskRef } from "./boardLinks";
import { workCell, waitingOwner } from "./boardMap";
import {
  BoardFoldSection,
  BoardScheduledJobsSection,
  useBoardScheduledJobs,
} from "./BoardScheduledJobsSection";
import type { BoardPanelSelection } from "./boardPanel.logic";
import {
  BoardRefreshStatus,
  BoardRightPanel,
  IconAction,
  boardPanelHostRef,
  useBoardPanelModel,
} from "./boardPanels";
import { BoardTodayRows } from "./boardRows";
import { useBoardData } from "./boardData";
import { useBoardSentAnswers, type BoardSentAnswers } from "./boardSentAnswers";
import { filterSpaceThreads } from "./spacesView.logic";
import { useSpaceScope } from "./useSpaceScope";
import { useForkSettings } from "./forkSettings";
import {
  findInboxAsk,
  inboxMovePlace,
  inboxRunningEntries,
  inboxPriority,
  isAsleep,
  isInboxFilterActive,
  type InboxClosedEntry,
  type InboxItemEntry,
  type InboxModel,
  type InboxMovePlace,
  type InboxReplyEntry,
  type InboxRunningEntry,
  type InboxTab,
  type InboxThreadEntry,
  type InboxWorkEntry,
} from "./inbox.logic";
import { InboxFilterMenu, InboxFilterPills } from "./InboxFilterMenu";
import { InboxAskPanel } from "./InboxItemView";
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
  useRouteInboxTab,
  inboxTabSearch,
} from "./inboxView";
import {
  resolveInboxItemTarget,
  useInbox,
  useInboxAnswerBlock,
  useInboxStepKeys,
  useMoveInboxAsk,
  useOpenThread,
  type InboxMoveChoice,
  useOpenInboxItem,
  useOpenLastAnswerKey,
} from "./useInbox";

type InboxListEntry = InboxItemEntry | InboxThreadEntry | InboxWorkEntry | InboxClosedEntry;

/**
 * The Space's Inbox in the main panel: the place its sidebar section opened (InboxSections) as
 * the title, with its bot, domain and label picks as pills beside it and in the Filter menu, and
 * its asks, or the card of one whose answers start a new thread (InboxAskPanel).
 */
export function InboxPage() {
  const inboxMode = useInboxMode();
  const tab = useRouteInboxTab();
  const { inboxItem, inboxFind, inboxFindIn } = useSearch({ from: "/_chat/inbox" });
  const { all, model, filter, setFilter, data } = useInbox(inboxMode);
  useInboxStepKeys(model);
  const board = useBoardData(inboxMode);
  const navigate = useNavigate();
  const labels = useInboxTabLabels();
  const askKey = useInboxItemScope(inboxItem ?? null);
  const pullRequestPanelRef = useInboxPullRequestPanelRef();
  const spaceKey = useActiveSpaceViewKey();
  if (!inboxMode) return <Navigate to="/" replace />;

  // Every desk of the Space's Board, so one with only Today or jobs can be picked too.
  const desks = data?.desks ?? [];
  const filtered = isInboxFilterActive(filter);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none [&_button:enabled]:cursor-pointer">
      <div className="relative flex min-h-0 flex-1">
        <div className="@container/inbox flex min-h-0 min-w-0 flex-1 flex-col bg-background">
          <WorkspacePageHeader electron={isElectron} className="border-border/60 border-b">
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
            </div>
          </WorkspacePageHeader>
          {inboxFind !== undefined ? (
            <InboxFindAsk
              find={{ key: inboxFind, environmentId: inboxFindIn ?? null }}
              all={all}
              board={board}
            />
          ) : askKey !== null ? (
            <InboxAskPanel
              key={askKey}
              itemKey={askKey}
              pullRequestPanelRef={pullRequestPanelRef}
            />
          ) : (
            /* Keyed so the list opens afresh, and takes focus, on each tab and in each Space. */
            <InboxMainList
              key={`${spaceKey ?? ""}:${tab}`}
              model={model}
              tab={tab}
              label={labels[tab]}
              filtered={filtered}
              boardRead={board.data !== null || !board.loading}
              footer={
                tab === "running" ? (
                  <InboxBoardActivity
                    data={data}
                    desk={filter.desk}
                    today={board.source !== null}
                    pullRequestPanelRef={pullRequestPanelRef}
                  />
                ) : null
              }
            />
          )}
        </div>
        {pullRequestPanelRef === null ? null : (
          <InboxPullRequestPanel hostRef={pullRequestPanelRef} />
        )}
      </div>
    </SidebarInset>
  );
}

const INBOX_LINKS: BoardPanelSelection = { kind: "links" };

/**
 * Where a pull request link on the Inbox page opens, beside the list or the ask's card: the
 * Board's own entry for links outside a thread, so its tabs are the ones the Board showed.
 */
function useInboxPullRequestPanelRef(): ScopedThreadRef | null {
  const primary = useConnectedEnvironmentIds()[0];
  return primary === undefined ? null : boardPanelHostRef(primary, INBOX_LINKS);
}

/** The pull requests opened from the Inbox page's links, in a panel beside it. */
function InboxPullRequestPanel(props: { hostRef: ScopedThreadRef }) {
  const gt = useGT();
  const model = useBoardPanelModel(INBOX_LINKS, props.hostRef, false);
  const open = useRightPanelStore(
    (state) => selectThreadRightPanelState(state.byThreadKey, props.hostRef).isOpen,
  );
  if (!open || model.tabIds.length === 0) return null;
  return (
    <BoardRightPanel
      model={model}
      open
      labels={{}}
      actions={
        <IconAction
          label={gt`Close panel`}
          onClick={() => useRightPanelStore.getState().close(props.hostRef)}
        >
          <XIcon />
        </IconAction>
      }
      renderTab={() => null}
    />
  );
}

/**
 * Opens an ask where the Inbox lists it, for a way in that doesn't know its tab (a Board link,
 * the Board page): once the Board that holds it is read, the way a row opens it (it counts as
 * read then), in its tab; else on Closed when it closed lately, else the list.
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
    const closed = props.all.closed.some((candidate) => candidate.key === resolved);
    void navigate({
      to: INBOX_PATH,
      search: inboxTabSearch(closed ? "closed" : undefined),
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
  model: InboxModel;
  tab: InboxTab;
  label: string;
  filtered: boolean;
  /** The Board has been read, so its asks lead the list rather than arriving under its replies. */
  boardRead: boolean;
  /** Below the tab's rows and above Recently closed, such as Running's Today and Scheduled jobs. */
  footer: React.ReactNode;
}) {
  const gt = useGT();
  const { tab, model } = props;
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
  const inboxShown = useInboxShown();
  // An open ask's card has its own, for the answer its "Sent to" strip names.
  useOpenLastAnswerKey(null, () => undefined);
  const replies = tab === "needs" ? model.replies : [];
  const { inflight } = model;
  const stuckKeys = new Set(inflight.stuck.map((entry) => entry.key));
  const groups: ReadonlyArray<{
    readonly id: string;
    /** Null for the tab's own rows, listed first. */
    readonly label: string | null;
    readonly entries: ReadonlyArray<InboxListEntry>;
  }> =
    tab === "closed"
      ? [{ id: "closed", label: null, entries: model.closed }]
      : tab === "running"
        ? [
            { id: "running", label: null, entries: inboxRunningEntries(model) },
            {
              id: "work",
              label: gt({ context: "inbox group of threads running or waiting" })`Running work`,
              entries: [
                ...inflight.stuck.filter((entry) => entry.kind === "thread"),
                ...inflight.running,
              ],
            },
            {
              id: "others",
              label: gt({
                context: "inbox group of the Board's work rows, waiting on other people",
              })`Waiting on others`,
              entries: inflight.others,
            },
          ]
        : [{ id: tab, label: null, entries: tab === "snoozed" ? model.snoozed : model.needs }];
  const shellTitles = new Map(
    shells.map((shell) => [
      scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id)),
      shell.title,
    ]),
  );
  const settled = gt({ context: "a settled thread" })`Settled`;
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
      case "item": {
        const own = askThreadRef(entry.row);
        return (own && shellTitles.get(scopedThreadKey(own))) ?? entry.row.desk.name;
      }
      case "work":
        return workSource(entry);
      case "closed":
        return entry.desk.name;
      case "settled":
        return settled;
      case "thread":
        return "";
    }
  };
  const row = (entry: InboxListEntry) => {
    const stuck = stuckKeys.has(entry.key);
    switch (entry.kind) {
      case "item":
        return tab === "running" ? (
          <InboxRunningCard
            key={entry.key}
            entry={entry}
            stuck={stuck}
            thread={runningThreadTitle(entry)}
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
            onOpen={() => void openItem(entry.row, { tab })}
            onMove={(move) => void moveAsk(entry.row, move)}
          />
        );
      case "thread":
        return (
          <InboxThreadRow
            key={entry.key}
            entry={entry}
            stuck={stuck}
            onOpen={() =>
              void openThread({
                environmentId: entry.thread.environmentId,
                threadId: entry.thread.id,
              })
            }
          />
        );
      case "work":
        return (
          <InboxWorkRow
            key={entry.key}
            entry={entry}
            source={sourceOf(entry)}
            onOpenThread={openThread}
          />
        );
      case "closed":
      case "settled":
        return (
          <InboxClosedRow
            key={entry.key}
            entry={entry}
            source={sourceOf(entry)}
            onOpenThread={openThread}
          />
        );
    }
  };

  const empty = groups.every((group) => group.entries.length === 0) && replies.length === 0;
  const listRef = useRef<HTMLDivElement>(null);
  const ready = props.boardRead && !empty;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves DOM focus onto the list as it opens, or as its rows first load, so its keys work without a click; after a Space switch, at the list's scroll then
  useEffect(() => {
    const list = listRef.current;
    if (!ready || list === null) return;
    const top = takeInboxScroll(inboxScrollPlace({ tab }));
    if (top !== null) list.scrollTop = top;
    focusInboxList(list, top !== null);
  }, [ready, tab]);
  // Counted, not measured: `ch` sizes the column to the longest source, so rows stay cheap.
  const sourceChars = Math.max(
    0,
    ...groups.flatMap((group) => group.entries.map((entry) => sourceOf(entry).length)),
  );
  return (
    <div
      ref={listRef}
      data-inbox-list
      data-inbox-tab={tab}
      role="region"
      aria-label={props.label}
      onKeyDown={(event) => onInboxListKeyDown(event, inboxShortcuts, { router })}
      onFocus={(event) => {
        if (event.target instanceof HTMLElement && event.target.dataset.inboxRow !== undefined) {
          rememberInboxRowFocus(event.currentTarget, event.target);
        }
      }}
      onScroll={(event) =>
        rememberInboxScroll(inboxScrollPlace({ tab }), event.currentTarget.scrollTop)
      }
      className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto"
    >
      {empty ? <InboxEmpty tab={tab} filtered={props.filtered} /> : null}
      {empty ? null : (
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
                aria-label={gt`Asks`}
                className={cn("flex flex-col", tab === "running" && "gap-1.5")}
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
      )}
      {props.footer === null ? null : (
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-2 pt-2">{props.footer}</div>
      )}
      {tab === "closed" ? null : (
        <div className="mx-auto flex w-full max-w-5xl px-2 pt-1 pb-6">
          <InboxRecentlyClosedLink count={model.closed.length} />
        </div>
      )}
    </div>
  );
}

/**
 * The Board's Today (what the bots logged today) and Scheduled jobs, folded at the bottom of In
 * progress, for the desk picked or every desk of the Space. Jobs come from the environments
 * themselves, so they show without a Board; Today only with one (`today`).
 */
function InboxBoardActivity(props: {
  data: BoardData | null;
  desk: string | null;
  today: boolean;
  pullRequestPanelRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const space = useSpaceScope(threads);
  const connectedIds = useConnectedEnvironmentIds();
  const openThread = useOpenThread();
  const { data } = props;
  const desk = data?.desks.find((entry) => entry.slug === props.desk) ?? null;
  const projectNames = new Map(
    projects.map((project) => [boardProjectKey(project.environmentId, project.id), project.title]),
  );
  // A Space's jobs are those of its bots' projects; without Spaces, every job.
  const jobProjects =
    desk !== null
      ? deskProjectKeys(desk, projects)
      : space === null
        ? null
        : new Set((data?.desks ?? []).flatMap((entry) => [...deskProjectKeys(entry, projects)]));
  const jobs = useBoardScheduledJobs(connectedIds, projectNames, jobProjects);
  const jobsSection = <BoardScheduledJobsSection rows={jobs.rows} collapsible />;
  if (!props.today) return jobsSection;
  const today = collectBoardToday(data, props.desk);
  return (
    <>
      <BoardFoldSection
        title={gt({ context: "board section, what the bots did today" })`Today`}
        count={today.length}
        collapsible
        defaultOpen={false}
      >
        {today.length === 0 ? (
          <p className="px-3 text-muted-foreground text-sm">{gt`Nothing logged today yet.`}</p>
        ) : (
          <div className="flex flex-col">
            <BoardTodayRows
              rows={today}
              data={data}
              showDesk={desk === null}
              threads={filterSpaceThreads(space, threads)}
              projects={projects}
              fallbackEnvironmentId={connectedIds[0] ?? null}
              panelRef={props.pullRequestPanelRef}
              onOpenThread={(ref) => void openThread(ref)}
              // A linked ask stays a link: an inline card would answer it outside this Space's Inbox.
              boardItemCards={false}
            />
          </div>
        )}
      </BoardFoldSection>
      {jobsSection}
    </>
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

function InboxEmpty(props: { tab: InboxTab; filtered: boolean }) {
  const gt = useGT();
  if (props.tab === "needs" && !props.filtered) return <InboxZero />;
  const text = props.filtered
    ? gt`No asks here match this filter.`
    : {
        needs: gt`Nothing needs you here.`,
        running: gt`Nothing running here.`,
        closed: gt`Nothing closed in the last 7 days.`,
        snoozed: gt`No snoozed asks.`,
      }[props.tab];
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyMedia variant="icon">{props.filtered ? <FilterIcon /> : <InboxIcon />}</EmptyMedia>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/**
 * Inbox zero: Needs you with nothing waiting, where answering, moving or losing the last ask
 * lands. Its own piece so new artwork can take its place.
 */
function InboxZero() {
  const gt = useGT();
  return (
    <Empty size="compact" data-inbox-zero>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <InboxIcon />
        </EmptyMedia>
        <EmptyDescription>{gt`Nothing needs you here.`}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

const scopedLinkRef = (href: string | null): ScopedThreadRef | null => {
  const ref = boardThreadLinkRef(href);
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
      className="group/row relative flex flex-wrap rounded-lg transition-colors [contain-intrinsic-size:auto_4rem] [content-visibility:auto] hover:not-has-[[data-inbox-row]:focus-visible]:bg-accent/50 has-[[data-inbox-row]:focus-visible]:bg-accent"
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
          <span className="truncate">{props.source}</span>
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
              <span className="truncate">{props.source}</span>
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
              {ask}
            </span>
            {detail === "" ? null : <span className="text-muted-foreground"> {detail}</span>}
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
              {place === null ? null : <InboxMoveMenuItems place={place} onMove={props.onMove} />}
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
  "flex w-full min-w-0 items-start gap-3 rounded-lg border border-border bg-card px-3 py-2 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent";

/**
 * One of Running's cards. Answered asks a bot is acting on are its only kind for now; another
 * (InboxRunningEntry) gets a case here. It opens the ask, as a row does.
 */
function InboxRunningCard(props: {
  entry: InboxRunningEntry;
  stuck: boolean;
  /** Where its answer went (see InboxMainList). */
  thread: string;
  onOpen: () => void;
}) {
  const gt = useGT();
  const { entry } = props;
  switch (entry.kind) {
    case "item":
      return (
        <div role="listitem" className="flex">
          <button
            type="button"
            data-inbox-row
            data-inbox-key={entry.key}
            onClick={props.onOpen}
            className={RUNNING_CARD_CLASS}
          >
            <span className="flex w-3 shrink-0 justify-center pt-1.5">
              {props.stuck ? (
                <StuckMark />
              ) : (
                <span aria-hidden className="size-1.5 rounded-full bg-success" />
              )}
            </span>
            <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug">
              <span className="text-muted-foreground">
                {gt({
                  context: "a Running card, before the ask a bot works on",
                })`Working on your answer:`}{" "}
              </span>
              <span className="font-medium text-foreground">
                {plainBoardText(entry.row.item.ask)}
              </span>
              {props.thread === "" ? null : (
                <span className="text-muted-foreground"> · {props.thread}</span>
              )}
            </span>
            <span className="w-14 shrink-0 whitespace-nowrap pt-0.5 text-right text-muted-foreground text-xs tabular-nums">
              {entry.at === null ? null : <Age at={entry.at} />}
            </span>
          </button>
        </div>
      );
  }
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

/** A row's whole highlight is its background: no ring, border or bar, focused or not. */
const ROW_BUTTON_CLASS =
  "flex w-full min-w-0 items-start gap-3 rounded-lg px-3 py-2.5 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent";

/** A top-level thread at work: running or waiting, its working lanes, and its last activity. */
function InboxThreadRow(props: { entry: InboxThreadEntry; stuck: boolean; onOpen: () => void }) {
  const gt = useGT();
  const { entry } = props;
  const title = inboxThreadTitle(entry.thread.title, gt);
  return (
    <div
      role="listitem"
      className="flex [contain-intrinsic-size:auto_3rem] [content-visibility:auto]"
    >
      <button
        type="button"
        data-inbox-row
        data-inbox-key={entry.key}
        onClick={props.onOpen}
        className={ROW_BUTTON_CLASS}
      >
        <span className="flex w-3 shrink-0 justify-center pt-1.5">
          {props.stuck ? <StuckMark /> : null}
        </span>
        <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug">
          <span className="font-medium">{title}</span>
          {entry.lanes === 0 ? null : (
            <span className="text-muted-foreground">
              {" "}
              {gt({
                context: "background lanes nested under a thread",
              })`+${{ count: entry.lanes }} lanes`}
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-1.5 pt-0.5 text-muted-foreground text-xs">
          {entry.waiting ? (
            gt({ context: "thread status" })`Waiting`
          ) : (
            <>
              <Spinner size="xs" tone="muted" />
              {gt({ context: "thread status" })`Running`}
            </>
          )}
          <span className="w-14 whitespace-nowrap text-right tabular-nums">
            {entry.at === null ? null : <Age at={entry.at} />}
          </span>
        </span>
      </button>
    </div>
  );
}

/** A row of the Board's work table: what it is, who and what it waits on, and its domain. */
function InboxWorkRow(props: {
  entry: InboxWorkEntry;
  source: string;
  onOpenThread: (ref: { readonly environmentId: string; readonly threadId: string }) => void;
}) {
  const gt = useGT();
  const { desk, row } = props.entry;
  const domain = boardItemDomain(desk, { domain: row.domain ?? null });
  const title = workCell(row, "what", "what for", "title") || row.id;
  const owner = waitingOwner(row).others;
  const thread = boardThreadLinkRef(row.url);
  const detail = [
    owner,
    row.blockedBy.length === 0 ? null : gt`blocked by ${{ blockers: row.blockedBy.join(", ") }}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      role="listitem"
      className="flex [contain-intrinsic-size:auto_3rem] [content-visibility:auto]"
    >
      <button
        type="button"
        data-inbox-row
        data-inbox-key={props.entry.key}
        onClick={() => {
          if (thread !== null) props.onOpenThread(thread);
          else if (row.url !== null) window.open(row.url, "_blank", "noopener,noreferrer");
        }}
        className={ROW_BUTTON_CLASS}
      >
        <span className="w-3 shrink-0" />
        <span className="hidden w-(--inbox-source-width) shrink-0 items-center gap-1.5 pt-0.5 text-muted-foreground text-xs @2xl/inbox:flex">
          <SourceDot color={domain?.color ?? null} />
          <span className="truncate">{props.source}</span>
        </span>
        <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug">
          <span className="font-medium">{title}</span>
          {detail === "" ? null : <span className="text-muted-foreground"> {detail}</span>}
        </span>
      </button>
    </div>
  );
}

/** A work row's source: its domain, else its desk. */
const workSource = (entry: InboxWorkEntry): string =>
  boardItemDomain(entry.desk, { domain: entry.row.domain ?? null })?.label ?? entry.desk.name;

/** What finished: an ask its desk closed or that left after an answer, or a settled thread. */
function InboxClosedRow(props: {
  entry: InboxClosedEntry;
  source: string;
  onOpenThread: (ref: { readonly environmentId: string; readonly threadId: string }) => void;
}) {
  const gt = useGT();
  const { entry } = props;
  const thread =
    entry.kind === "settled"
      ? { environmentId: entry.thread.environmentId, threadId: entry.thread.id }
      : entry.thread;
  const domain =
    entry.kind === "closed" ? boardItemDomain(entry.desk, { domain: entry.domain }) : null;
  const title =
    entry.kind === "closed" ? plainBoardText(entry.ask) : inboxThreadTitle(entry.thread.title, gt);
  const detail =
    entry.kind === "settled"
      ? ""
      : entry.answer !== null
        ? gt`You answered: ${{ answer: entry.answer }}`
        : plainBoardText(entry.summary);
  return (
    <div
      role="listitem"
      className="flex [contain-intrinsic-size:auto_3rem] [content-visibility:auto]"
    >
      <button
        type="button"
        data-inbox-row
        data-inbox-key={entry.key}
        disabled={thread === null}
        onClick={() => {
          if (thread !== null) props.onOpenThread(thread);
        }}
        className={ROW_BUTTON_CLASS}
      >
        <span className="w-3 shrink-0" />
        <span className="hidden w-(--inbox-source-width) shrink-0 items-center gap-1.5 pt-0.5 text-muted-foreground text-xs @2xl/inbox:flex">
          <SourceDot color={domain?.color ?? null} />
          <span className="truncate">{props.source}</span>
        </span>
        <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug">
          <span className="font-medium">{title}</span>
          {detail === "" ? null : <span className="text-muted-foreground"> {detail}</span>}
        </span>
        <span className="w-14 shrink-0 whitespace-nowrap pt-0.5 text-right text-muted-foreground text-xs tabular-nums">
          <Age at={entry.at} />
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
          <span className="font-semibold">{title}</span>
          <span className="text-muted-foreground"> {gt`Reply waiting`}</span>
        </span>
        <span className="w-14 shrink-0 whitespace-nowrap pt-0.5 text-right text-muted-foreground text-xs tabular-nums">
          {props.entry.at === null ? null : <Age at={props.entry.at} />}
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
