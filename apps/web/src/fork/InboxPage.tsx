import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { Navigate, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { EllipsisIcon, InboxIcon, SquarePenIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";

import { draftPenClassName } from "~/components/sidebar/SidebarThreadRow";
import { Badge } from "~/components/ui/badge";
import { Spinner } from "~/components/ui/spinner";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import { SidebarInset } from "~/components/ui/sidebar";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { queuedRunEditDraftId, useThreadHasUnsentDraft } from "~/composerDraftStore";
import { isElectron } from "~/env";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { usePrimarySettings } from "~/hooks/useSettings";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { useProjects, useQuietThreadShells, useVisibleThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { formatShortTimestamp } from "~/timestampFormat";

import {
  boardDeskColors,
  boardItemDomain,
  boardProjectKey,
  collectBoardToday,
  deskProjectKeys,
  findDeskThreadRef,
  plainBoardText,
  type BoardItemRow,
} from "./board.logic";
import { boardThreadLinkRef } from "./boardAnswer.logic";
import { useHasBoardReplyDraft } from "./BoardItemAnswer";
import type { BoardData } from "./boardData";
import { workCell, waitingOwner } from "./boardMap";
import {
  BoardFoldSection,
  BoardScheduledJobsSection,
  useBoardScheduledJobs,
} from "./BoardScheduledJobsSection";
import { deskFilterLabel } from "./boardDiscovery";
import type { BoardPanelSelection } from "./boardPanel.logic";
import {
  BoardRefreshStatus,
  BoardRightPanel,
  IconAction,
  boardPanelHostRef,
  useBoardPanelModel,
} from "./boardPanels";
import { BoardHeaderMenu, BoardTagMenus, TodayRow } from "./boardRows";
import { InboxCountChip } from "./InboxCountChip";
import { useBoardData } from "./boardData";
import { useBoardSentAnswers, type BoardSentAnswers } from "./boardSentAnswers";
import { useSpaceScope } from "./useSpaceScope";
import { useForkSettings } from "./forkSettings";
import {
  filterInbox,
  inboxFacets,
  inboxAskTab,
  inboxMovePlace,
  inboxPriority,
  inboxTabCount,
  inboxTabItems,
  INBOX_TABS,
  isAsleep,
  isInboxFilterActive,
  NO_INBOX_FILTER,
  type InboxClosedEntry,
  type InboxItemEntry,
  type InboxModel,
  type InboxMovePlace,
  type InboxReplyEntry,
  type InboxTab,
  type InboxThreadEntry,
  type InboxWorkEntry,
} from "./inbox.logic";
import { InboxAskPanel } from "./InboxItemView";
import { useInboxItemScope } from "./InboxItemScope";
import { InboxMoveMenuItems } from "./InboxMoveMenu";
import { inboxWakeLabel } from "./inboxMoves.logic";
import { Age, inboxThreadTitle, useInboxTabLabels } from "./InboxSidebar";
import { onInboxListKeyDown } from "./inboxKeys";
import {
  focusInboxList,
  INBOX_PATH,
  isInboxAskUnread,
  useInboxOpened,
  useInboxUiStore,
  useRouteInboxTab,
  inboxTabSearch,
} from "./inboxView";
import {
  resolveInboxItemTarget,
  useInbox,
  useInboxAnswerBlock,
  useMoveInboxAsk,
  useOpenInThreads,
  type InboxMoveChoice,
  useOpenInboxItem,
  useOpenInboxThread,
  useOpenLastAnswerKey,
} from "./useInbox";

type InboxListEntry = InboxItemEntry | InboxThreadEntry | InboxWorkEntry | InboxClosedEntry;

/** The tabs shown quieter; Closed also sits apart, after a divider. */
const QUIET_TABS: ReadonlySet<InboxTab> = new Set(["snoozed", "closed"]);

/**
 * The Space's Inbox in the main panel: its tabs, bot, domain and label picks, and its asks, or the
 * card of one whose answers start a new thread (InboxAskPanel).
 */
export function InboxPage() {
  const gt = useGT();
  const { boardEnabled } = useForkSettings();
  const tab = useRouteInboxTab();
  const { inboxItem, inboxFind } = useSearch({ from: "/_chat/inbox" });
  const { all, model, filter, setFilter, data } = useInbox(boardEnabled);
  const board = useBoardData(boardEnabled);
  const navigate = useNavigate();
  const labels = useInboxTabLabels();
  const { environments } = useEnvironments();
  const askKey = useInboxItemScope(inboxItem ?? null);
  const pullRequestPanelRef = useInboxPullRequestPanelRef();
  if (!boardEnabled) return <Navigate to="/" replace />;

  const facets = inboxFacets(all, tab, filter);
  const allDomainsCount = inboxTabCount(filterInbox(all, { ...filter, domains: [] }), tab);
  const allDesksCount = inboxTabCount(filterInbox(all, { ...filter, desk: null }), tab);
  const deskLabels = new Map(
    environments.map((environment) => [environment.environmentId as string, environment.label]),
  );
  // Every desk of the Space's Board, so one with only Today or jobs can be picked too.
  const desks = data?.desks ?? [];
  const filtered = isInboxFilterActive(filter);
  const pickTab = (next: InboxTab) =>
    void navigate({
      to: INBOX_PATH,
      search: inboxTabSearch(next),
      replace: true,
    });

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none [&_button:enabled]:cursor-pointer">
      <div className="relative flex min-h-0 flex-1">
        <div className="@container/inbox flex min-h-0 min-w-0 flex-1 flex-col bg-background">
          <WorkspacePageHeader electron={isElectron} className="border-border/60 border-b">
            <h1 className="flex items-center gap-2 font-semibold text-sm [-webkit-app-region:no-drag]">
              <InboxIcon aria-hidden className="size-4" />
              <T context="the main panel that lists what needs the user">Inbox</T>
            </h1>
            <div className="ms-auto flex items-center [-webkit-app-region:no-drag]">
              <BoardRefreshStatus
                board={board}
                onConnect={() => void navigate({ to: "/settings/labs" })}
              />
            </div>
          </WorkspacePageHeader>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-border/60 border-b px-4 py-2">
            <div
              role="tablist"
              aria-label={gt`Inbox tabs`}
              className="flex min-w-0 flex-wrap items-center gap-x-1"
            >
              {INBOX_TABS.map((id) => {
                const count = inboxTabCount(model, id);
                const quiet = QUIET_TABS.has(id);
                return (
                  <span key={id} className="contents">
                    {id === "closed" ? (
                      <span aria-hidden className="mx-1.5 h-4 w-px bg-border" />
                    ) : null}
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === id}
                      onClick={() => pickTab(id)}
                      className={cn(
                        "flex items-center gap-1.5 rounded-md px-2 py-1 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                        quiet ? "text-xs" : "text-sm",
                        tab === id
                          ? "bg-accent font-medium text-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {labels[id]}
                      <InboxCountChip count={count} onAccent={tab === id} />
                    </button>
                  </span>
                );
              })}
            </div>
            <div className="ms-auto flex min-w-0 flex-wrap items-center gap-1">
              {desks.length < 2 && filter.desk === null ? null : (
                <BoardHeaderMenu
                  compact
                  active={filter.desk !== null}
                  label={gt`Filter by bot`}
                  value={filter.desk ?? ""}
                  options={[
                    { value: "", label: gt`All bots`, detail: allDesksCount },
                    ...desks.map((desk) => ({
                      value: desk.slug,
                      label: deskFilterLabel(desk, desks, deskLabels),
                      detail:
                        facets.desks.find((entry) => entry.desk.slug === desk.slug)?.count ?? 0,
                    })),
                  ]}
                  onChange={(value) => setFilter({ ...filter, desk: value === "" ? null : value })}
                />
              )}
              {facets.domains.length === 0 ? null : (
                <div
                  role="group"
                  aria-label={gt`Filter by domain`}
                  className="flex min-w-0 flex-wrap items-center gap-1"
                >
                  <DomainChip
                    label={gt({ context: "inbox filter chip for every domain" })`All`}
                    count={allDomainsCount}
                    pressed={filter.domains.length === 0}
                    onClick={() => setFilter({ ...filter, domains: [] })}
                  />
                  {facets.domains.map(({ domain, count }) => (
                    <DomainChip
                      key={domain.slug}
                      label={domain.label}
                      color={domain.color}
                      count={count}
                      pressed={filter.domains.includes(domain.slug)}
                      onClick={() =>
                        setFilter({
                          ...filter,
                          domains: filter.domains.includes(domain.slug) ? [] : [domain.slug],
                        })
                      }
                    />
                  ))}
                </div>
              )}
              <BoardTagMenus
                countChips
                facets={{ domains: [], labels: facets.labels }}
                filter={filter}
                onChange={(next) => setFilter({ ...filter, ...next })}
              />
              {filtered ? (
                <Button size="xs" variant="ghost" onClick={() => setFilter(NO_INBOX_FILTER)}>
                  <XIcon />
                  {gt`Clear filter`}
                </Button>
              ) : null}
            </div>
          </div>
          {inboxFind !== undefined ? (
            <InboxFindAsk
              itemKey={inboxFind}
              all={all}
              // Not just between loads: an ask not found yet would land on the list for good.
              boardRead={board.data !== null || board.error !== null || board.source === null}
            />
          ) : askKey !== null ? (
            <InboxAskPanel
              key={askKey}
              itemKey={askKey}
              pullRequestPanelRef={pullRequestPanelRef}
            />
          ) : (
            /* Keyed so the list opens afresh, and takes focus, on each tab. */
            <InboxMainList
              key={tab}
              model={model}
              tab={tab}
              label={labels[tab]}
              filtered={filtered}
              boardRead={board.data !== null || !board.loading}
              footer={
                tab === "inflight" ? (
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
 * Opens an ask where the Inbox lists it, for a way in that doesn't know its tab (a Board link): over
 * its thread, or as its card here, in its tab; else on Closed when it closed lately, else the list.
 */
function InboxFindAsk(props: { itemKey: string; all: InboxModel; boardRead: boolean }) {
  const gt = useGT();
  const { environments } = useEnvironments();
  if (!props.boardRead) {
    return (
      <p className="px-4 py-16 text-center text-muted-foreground text-sm">{gt`Loading the board…`}</p>
    );
  }
  const place = inboxAskTab(props.all, props.itemKey);
  const entry =
    place === null
      ? undefined
      : inboxTabItems(props.all, place).find((candidate) => candidate.key === props.itemKey);
  if (place === null || entry === undefined) {
    const closed = props.all.closed.some((candidate) => candidate.key === props.itemKey);
    return (
      <Navigate to={INBOX_PATH} search={inboxTabSearch(closed ? "closed" : undefined)} replace />
    );
  }
  const search = { inboxItem: entry.key, ...inboxTabSearch(place) };
  const target = resolveInboxItemTarget(entry.row, environments);
  return target.kind === "thread" ? (
    <Navigate
      to="/$environmentId/$threadId"
      params={{ environmentId: target.environmentId, threadId: target.threadId }}
      search={search}
      replace
    />
  ) : (
    <Navigate to={INBOX_PATH} search={search} replace />
  );
}

function DomainChip(props: {
  label: string;
  color?: string;
  count: number;
  pressed: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      size="xs"
      variant={props.pressed ? "secondary" : "ghost"}
      aria-pressed={props.pressed}
      onClick={props.onClick}
    >
      {props.color === undefined ? null : (
        <span aria-hidden className="size-2 rounded-full" style={{ background: props.color }} />
      )}
      {props.label}
      <InboxCountChip count={props.count} onAccent={props.pressed} />
    </Button>
  );
}

function InboxMainList(props: {
  model: InboxModel;
  tab: InboxTab;
  label: string;
  filtered: boolean;
  /** The Board has been read, so its asks lead the list rather than arriving under its replies. */
  boardRead: boolean;
  /** Below the tab's rows, such as In progress's Today and Scheduled jobs. */
  footer: React.ReactNode;
}) {
  const gt = useGT();
  const { tab, model } = props;
  const openItem = useOpenInboxItem();
  const openThread = useOpenInboxThread();
  const opened = useInboxOpened();
  const { environments } = useEnvironments();
  const [sentAnswers] = useBoardSentAnswers();
  const shells = useQuietThreadShells();
  const { inboxShortcuts } = useForkSettings();
  const router = useRouter();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const moveAsk = useMoveInboxAsk(model);
  // An open ask's card has its own, for the answer its "Sent to" strip names.
  useOpenLastAnswerKey(null, () => undefined);
  const replies = tab === "needs" ? model.replies : [];
  const { inflight } = model;
  const groups: ReadonlyArray<{
    readonly id: string;
    /** Null for the tab's own rows, listed first. */
    readonly label: string | null;
    readonly entries: ReadonlyArray<InboxListEntry>;
    readonly stuck?: boolean;
  }> =
    tab === "closed"
      ? [{ id: "closed", label: null, entries: model.closed }]
      : tab === "inflight"
        ? [
            {
              id: "stuck",
              label: gt({ context: "inbox group of work nothing has moved in a while" })`Stuck`,
              entries: inflight.stuck,
              stuck: true,
            },
            {
              id: "acting",
              label: gt({
                context: "inbox group of asks the user answered that a bot now works on",
              })`Answered · bot acting`,
              entries: inflight.acting,
            },
            {
              id: "running",
              label: gt({ context: "inbox group of threads running or waiting" })`Running work`,
              entries: inflight.running,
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
  const row = (entry: InboxListEntry, stuck: boolean) => {
    switch (entry.kind) {
      case "item":
        return (
          <InboxAskRow
            key={entry.key}
            entry={entry}
            source={sourceOf(entry)}
            now={now}
            place={inboxMovePlace(model, entry.key)}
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves DOM focus onto the list as it opens, or as its rows first load, so its keys work without a click
  useEffect(() => {
    if (ready) focusInboxList(listRef.current);
  }, [ready]);
  // Counted, not measured: `ch` sizes the column to the longest source, so rows stay cheap.
  const sourceChars = Math.max(
    0,
    ...groups.flatMap((group) => group.entries.map((entry) => sourceOf(entry).length)),
  );
  return (
    <div
      ref={listRef}
      data-inbox-list
      role="tabpanel"
      aria-label={props.label}
      onKeyDown={(event) => onInboxListKeyDown(event, inboxShortcuts, { router })}
      onFocus={(event) => {
        const key = event.target instanceof HTMLElement ? event.target.dataset.inboxKey : undefined;
        if (key !== undefined) useInboxUiStore.setState({ focusKey: key });
      }}
      className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto"
    >
      {empty ? <InboxEmpty tab={tab} filtered={props.filtered} /> : null}
      {empty ? null : (
        <div
          className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-2 py-2"
          style={
            {
              "--inbox-source-width": `min(${sourceChars}ch + 0.875rem, 11rem)`,
            } as CSSProperties
          }
        >
          {groups.map((group) =>
            group.entries.length === 0 ? null : group.label === null ? (
              <div key={group.id} role="list" aria-label={gt`Asks`} className="flex flex-col">
                {group.entries.map((entry) => row(entry, false))}
              </div>
            ) : (
              <InboxGroup key={group.id} label={group.label}>
                {group.entries.map((entry) => row(entry, group.stuck === true))}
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
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-2 pt-2 pb-6">
          {props.footer}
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
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const openThread = useOpenInboxThread();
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
  const deskColors = boardDeskColors(data);
  const anyThread = threads.find((thread) => thread.environmentId === connectedIds[0]);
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
            {today.map((row) => {
              const found = findDeskThreadRef(row.desk, projects, threads);
              // Its desk's thread, else any here, so its images open in the app's own preview.
              const media =
                found !== null
                  ? scopeThreadRef(
                      EnvironmentId.make(found.environmentId),
                      ThreadId.make(found.threadId),
                    )
                  : anyThread === undefined
                    ? null
                    : scopeThreadRef(anyThread.environmentId, anyThread.id);
              return (
                <TodayRow
                  key={row.key}
                  row={row}
                  color={deskColors.get(row.desk.slug)}
                  showDesk={desk === null}
                  time={formatShortTimestamp(row.event.t, timestampFormat)}
                  environmentId={media?.environmentId ?? null}
                  mediaThreadRef={media}
                  panelRef={props.pullRequestPanelRef}
                  onOpenFile={
                    found === null || media === null
                      ? null
                      : (path, line) => {
                          useRightPanelStore.getState().openFile(media, path, line);
                          void openThread(found);
                        }
                  }
                />
              );
            })}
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

function InboxEmpty(props: { tab: InboxTab; filtered: boolean }) {
  const gt = useGT();
  const text = props.filtered
    ? gt`No asks here match this filter.`
    : {
        needs: gt`Nothing needs you here.`,
        inflight: gt`Nothing in progress here.`,
        closed: gt`Nothing closed in the last 7 days.`,
        snoozed: gt`No snoozed asks.`,
      }[props.tab];
  return <p className="px-4 py-16 text-center text-muted-foreground text-sm">{text}</p>;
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
  const place = props.place !== null && block === null ? props.place : null;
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
  const openInThreads = useOpenInThreads();
  const openOwner = ownerRef === null ? null : () => openInThreads(ownerRef);
  const ask = plainBoardText(item.ask);
  return (
    <div
      role="listitem"
      className="group/row relative flex [contain-intrinsic-size:auto_4rem] [content-visibility:auto]"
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
        className={ROW_BUTTON_CLASS}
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
          <span className="flex items-center gap-1.5 text-muted-foreground text-xs @2xl/inbox:hidden">
            <SourceDot color={domain?.color ?? null} />
            <span className="truncate">{props.source}</span>
          </span>
          <span className="line-clamp-2 text-sm leading-snug">
            <span className={cn("text-foreground", props.unread ? "font-semibold" : "font-medium")}>
              {ask}
            </span>
            {detail === "" ? null : <span className="text-muted-foreground"> {detail}</span>}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2 pt-0.5">
          {item.labels.map((label) => (
            <Badge key={label} size="sm" variant={label === "urgent" ? "error" : "outline"}>
              {label}
            </Badge>
          ))}
          {wake ? <WakeLabel at={props.entry.wakeAt} /> : null}
          <PriorityBars level={priority} />
          <span className="w-10 text-right text-muted-foreground text-xs tabular-nums">
            {props.entry.at === null ? null : <Age at={props.entry.at} />}
          </span>
        </span>
      </button>
      {isAsleep(place) ? (
        <span className="flex shrink-0 items-start pt-2 pr-10">
          <Button size="xs" variant="outline" onClick={() => props.onMove({ kind: "unpark" })}>
            {gt`Wake now`}
          </Button>
        </span>
      ) : null}
      {place === null && openOwner === null ? null : (
        <span className="absolute top-2 right-2 opacity-0 focus-within:opacity-100 group-hover/row:opacity-100 has-data-popup-open:opacity-100">
          <Menu open={menuOpen} onOpenChange={setMenuOpen}>
            <MenuTrigger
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
      )}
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

const ROW_BUTTON_CLASS =
  "flex w-full min-w-0 items-start gap-3 rounded-lg px-3 py-2.5 text-left outline-none hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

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
          <span className="w-10 text-right tabular-nums">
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
        <span className="w-10 shrink-0 pt-0.5 text-right text-muted-foreground text-xs tabular-nums">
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
        <span className="w-10 shrink-0 pt-0.5 text-right text-muted-foreground text-xs tabular-nums">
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
