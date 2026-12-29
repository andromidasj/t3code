import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ArchiveIcon,
  ArrowRightIcon,
  BotIcon,
  ChevronDownIcon,
  EllipsisIcon,
  ListTreeIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { PullRequestListGhost } from "~/components/pullRequest/PullRequestGhosts";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { MenuItem } from "~/components/ui/menu";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useThreadActions } from "~/hooks/useThreadActions";
import { cn } from "~/lib/utils";
import { useProjects } from "~/state/entities";
import { useEnvironments } from "~/state/environments";

import { plainBoardText } from "./board.logic";
import { inboxTabCount, type InboxItemEntry, type InboxModel } from "./inbox.logic";
import {
  InboxGroup,
  InboxListRow,
  InboxRowActions,
  InboxRowMenu,
  UnreadMark,
} from "./InboxListRow";
import { InboxListBody, useInboxListProps } from "./InboxListShell";
import { InboxSearchField, InboxSearchQuery, SearchHighlight } from "./inboxSearch";
import { inboxSearchKey, setInboxSearch } from "./inboxUiStore";
import { Age, inboxThreadTitle } from "./InboxSidebar";
import {
  focusInboxList,
  INBOX_PATH,
  inboxScrollPlace,
  inboxTabSearch,
  restoreInboxScroll,
  takeInboxScroll,
  useActiveSpaceViewKey,
} from "./inboxView";
import {
  useOpenInboxItem,
  useOpenInboxRequest,
  useOpenLastAnswerKey,
  useOpenThread,
} from "./useInbox";
import { askText, useWorkRules } from "./useWorkstreams";
import { PullRequestNote, useWorkLabel, WORK_TEXT_CLASS, WorkDot, WorkFacts } from "./workLook";
import { isTitleOnOtherMachine } from "./workstreamHub.logic";
import {
  countNeeds,
  isFoldedOneOff,
  listedStreams,
  pullRequestVerdict,
  searchWorkstreams,
  trimSharedPrefix,
  type CrewMember,
  type WorkPullRequest,
  type WorkState,
  type Workstream,
  type WorkstreamsModel,
  type WorkThread,
} from "./workstreams.logic";

/** The working lanes named under an effort where nothing waits or failed. */
const LANES_SHOWN = 3;
const PULL_REQUESTS_SHOWN = 2;

/** What a row does, and what it needs to say where it runs. */
interface OverviewActions {
  readonly openThread: (member: WorkThread) => void;
  readonly openAsk: (ask: InboxItemEntry) => void;
  readonly settle: (thread: EnvironmentThreadShell) => void;
  readonly projectOf: (thread: EnvironmentThreadShell) => string;
  readonly machineOf: (thread: EnvironmentThreadShell) => string;
  /** What the Split layout shows beside the list. */
  readonly openKey: string | null;
}

/**
 * Where Inbox mode lands: each of the user's efforts with where it stands, and by name each thread
 * and ask under it that waits on them, failed or is at work, on any machine. What nothing names a
 * launcher for keeps a group of its own.
 */
export function WorkstreamsOverview(props: {
  readonly workstreams: WorkstreamsModel;
  readonly inbox: InboxModel;
  readonly openKey: string | null;
  readonly label: string;
  readonly search: string | null;
  /** The Boards have been read, so asks don't arrive under rows already in sight. */
  readonly ready: boolean;
  readonly toolbar: ReactNode;
  readonly notice: ReactNode;
}) {
  const gt = useGT();
  const { inbox, openKey } = props;
  const query = (props.search ?? "").trim();
  const model = searchWorkstreams(props.workstreams, query, askText);
  const rules = useWorkRules();
  const navigate = useNavigate();
  const openInboxItem = useOpenInboxItem();
  const openRequest = useOpenInboxRequest();
  const openThread = useOpenThread();
  const { settleThread } = useThreadActions();
  const projects = useProjects();
  const { environments } = useEnvironments();
  const spaceKey = useActiveSpaceViewKey();
  const listRef = useRef<HTMLDivElement>(null);
  const requests = new Map(
    inbox.requests.map((entry) => [`${entry.thread.environmentId}:${entry.thread.id}`, entry]),
  );
  const machineOf = ({ environmentId }: Pick<EnvironmentThreadShell, "environmentId">) =>
    environments.find((entry) => entry.environmentId === environmentId)?.label ?? "";
  const actions: OverviewActions = {
    openKey,
    openThread: ({ thread }) => {
      const request = requests.get(`${thread.environmentId}:${thread.id}`);
      if (request !== undefined) void openRequest(request);
      else void openThread({ environmentId: thread.environmentId, threadId: thread.id });
    },
    openAsk: (ask) => void openInboxItem(ask.row, { tab: "workstreams" }),
    settle: (thread) => void settleThread(scopeThreadRef(thread.environmentId, thread.id)),
    projectOf: (thread) => {
      const own = projects.find(
        (project) =>
          project.environmentId === thread.environmentId && project.id === thread.projectId,
      );
      if (own === undefined) return "";
      return isTitleOnOtherMachine(own, projects) ? `${own.title} · ${machineOf(own)}` : own.title;
    },
    machineOf,
  };

  const streams = listedStreams(model);
  const unlinkedKeys = new Set(
    model.unlinked.flatMap((group) => group.streams.map((stream) => stream.key)),
  );
  const oneOffKeys = new Set(model.oneOffs.map((stream) => stream.key));
  const pressing = (state: WorkState) => streams.filter((stream) => stream.state === state);
  // What needs the user or failed lists on top wherever it belongs.
  const efforts = (state: WorkState) => model.efforts.filter((stream) => stream.state === state);
  const calm = (list: ReadonlyArray<Workstream>) =>
    list.filter((stream) => stream.state !== "needs" && stream.state !== "failed");
  const folded = (stream: Workstream) => query === "" && isFoldedOneOff(stream, rules);

  // Each row's place down the page, which decides whether it draws as the list opens.
  const places = new Map(
    [
      ...pressing("needs"),
      ...pressing("failed"),
      ...efforts("working"),
      ...efforts("waiting"),
      ...efforts("done"),
    ].map((stream, index) => [stream.key, index]),
  );
  const row = (stream: Workstream) => (
    <WorkstreamRow
      key={stream.key}
      stream={stream}
      index={places.get(stream.key) ?? 0}
      actions={actions}
      all={query !== ""}
      note={
        unlinkedKeys.has(stream.key)
          ? gt({ context: "an agent's thread no launcher is known for" })`Unlinked`
          : null
      }
    />
  );
  const line = (stream: WorkThread) => (
    <LaneRow
      key={stream.key}
      member={stream}
      title={null}
      where={actions.projectOf(stream.thread)}
      actions={actions}
      flush
    />
  );
  const groups: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly rows: ReadonlyArray<ReactElement>;
    readonly rest?: ReadonlyArray<ReactElement>;
    readonly count?: number;
  }> = [
    {
      id: "needs",
      label: gt({ context: "workstreams group" })`Needs you`,
      count: countNeeds(model),
      rows: [
        ...pressing("needs").map(row),
        ...model.looseThreads.map(line),
        // Asks about no effort's threads wait on the user just as much.
        ...model.looseAsks.map((ask) => (
          <AskRow
            key={ask.key}
            ask={ask}
            where={plainBoardText(ask.row.desk.name)}
            actions={actions}
            flush
          />
        )),
      ],
    },
    {
      id: "failed",
      label: gt({ context: "workstreams group" })`Failed`,
      rows: pressing("failed").map(row),
    },
    {
      id: "working",
      label: gt({ context: "workstreams group" })`Working`,
      rows: efforts("working").map(row),
    },
    {
      id: "waiting",
      label: gt({ context: "workstreams group" })`Waiting`,
      rows: efforts("waiting").map(row),
    },
    {
      id: "done",
      label: gt({ context: "workstreams group" })`Finished`,
      rows: efforts("done")
        .filter((stream) => !folded(stream))
        .map(row),
      rest: efforts("done").filter(folded).map(row),
    },
    {
      id: "one-offs",
      label: gt({ context: "workstreams group of the threads with nothing under them" })`One-offs`,
      rows: calm(model.oneOffs)
        .filter((stream) => oneOffKeys.has(stream.key) && !folded(stream))
        .map(line),
      rest: calm(model.oneOffs).filter(folded).map(line),
    },
    ...model.unlinked.map(({ projectKey, streams: members }) => ({
      id: `unlinked:${projectKey}`,
      label: gt({
        context: "workstreams group of a project's agent threads no launcher is known for",
      })`Unlinked in ${{ project: actions.projectOf(members[0]!.thread) }}`,
      rows: calm(members)
        .filter((stream) => !folded(stream))
        .map((stream) => (stream.crew.length > 0 ? row(stream) : line(stream))),
      rest: calm(members).filter(folded).map(line),
    })),
  ];
  const shown = groups.filter((group) => group.rows.length + (group.rest?.length ?? 0) > 0);
  const results = streams.length + model.looseThreads.length + model.looseAsks.length;
  const empty = shown.length === 0;

  const clearSearch = () => {
    setInboxSearch(inboxSearchKey(spaceKey, "workstreams"), null);
    leaveSearch();
  };
  const leaveSearch = () => {
    // focusInboxList leaves focus in a text field.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    focusInboxList(listRef.current);
  };
  const focusable = props.ready && !empty;
  const focusList = useStableCallback((list: HTMLElement, keepScroll: boolean) => {
    // Beside something open the list leaves focus to it.
    if (openKey === null) focusInboxList(list, keepScroll);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves DOM focus onto the list as it opens, or as its rows first load, so its keys work without a click; after a Space switch, at the list's scroll then
  useEffect(() => {
    const list = listRef.current;
    if (!focusable || list === null) return;
    const top = takeInboxScroll(inboxScrollPlace({ tab: "workstreams" }));
    if (top !== null) restoreInboxScroll(list, spaceKey, "workstreams", top);
    focusList(list, top !== null);
  }, [focusList, focusable, spaceKey]);
  const listProps = useInboxListProps({
    ref: listRef,
    tab: "workstreams",
    label: props.label,
    search: props.search,
    clearSearch,
  });

  // An open ask beside the list has the key.
  useOpenLastAnswerKey(null, () => (openKey === null ? undefined : null));

  const running = inboxTabCount(inbox, "running");
  return (
    <InboxListBody
      listProps={listProps}
      field={
        <InboxSearchField
          tab="workstreams"
          query={props.search ?? ""}
          results={results}
          onLeave={leaveSearch}
        />
      }
      toolbar={props.toolbar}
      pills={null}
      notice={props.notice}
    >
      {!props.ready ? (
        <PullRequestListGhost rows={5} caption={gt`Loading workstreams…`} />
      ) : empty && query !== "" ? (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyTitle>{gt`Nothing matches your search`}</EmptyTitle>
            <EmptyDescription>
              {gt`Try fewer words, or the name of a thread or a pull request's number.`}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" variant="outline" onClick={clearSearch}>
              {gt`Clear search`}
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <InboxSearchQuery query={query}>
          <div className="flex flex-col gap-5">
            {empty ? (
              <Empty size="compact">
                <EmptyMedia variant="icon">
                  <ListTreeIcon />
                </EmptyMedia>
                <EmptyHeader>
                  <EmptyTitle>{gt`Nothing underway`}</EmptyTitle>
                  <EmptyDescription>
                    {gt`Start a thread, and it shows here with everything its agents run.`}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              shown.map((group) => (
                <OverviewGroup
                  key={group.id}
                  label={group.label}
                  count={group.count}
                  rows={group.rows}
                  rest={group.rest ?? []}
                />
              ))
            )}
          </div>
        </InboxSearchQuery>
      )}
      {model.placing === 0 || !props.ready ? null : (
        <p role="status" className="px-3 text-2xs text-muted-foreground">
          {gt`Finding who started ${{ count: model.placing }} more…`}
        </p>
      )}
      {!props.ready || query !== "" ? null : (
        <nav
          aria-label={gt`More of the Inbox`}
          className="flex flex-wrap items-center gap-1 px-1.5"
        >
          {running === 0 ? null : (
            <FootLink
              icon={<BotIcon />}
              label={gt({
                context: "link to the desks' jobs and the answered asks bots work on",
              })`Jobs and sent answers`}
              count={running}
              onClick={() => void navigate({ to: INBOX_PATH, search: inboxTabSearch("running") })}
            />
          )}
          <FootLink
            icon={<ArchiveIcon />}
            label={gt({ context: "link to the asks closed in the last 7 days" })`Recently closed`}
            count={inbox.closed.length}
            onClick={() => void navigate({ to: INBOX_PATH, search: inboxTabSearch("closed") })}
          />
        </nav>
      )}
    </InboxListBody>
  );
}

function FootLink(props: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly count: number;
  readonly onClick: () => void;
}) {
  return (
    <Button size="xs" variant="ghost-muted" onClick={props.onClick}>
      {props.icon}
      {props.label}
      {props.count === 0 ? null : <span className="tabular-nums">{props.count}</span>}
    </Button>
  );
}

/** A group with the rows that can wait folded under it. */
function OverviewGroup(props: {
  readonly label: string;
  readonly count: number | undefined;
  readonly rows: ReadonlyArray<ReactElement>;
  readonly rest: ReadonlyArray<ReactElement>;
}) {
  const gt = useGT();
  const { label, rows, rest } = props;
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col items-start gap-0.5">
      <InboxGroup
        label={label}
        count={props.count ?? rows.length + rest.length}
        rows={open ? [...rows, ...rest] : rows}
      />
      {rest.length === 0 ? null : (
        <Button
          size="xs"
          variant="ghost-muted"
          className="ms-1.5"
          aria-expanded={open}
          aria-label={
            open
              ? gt`Hide the finished ones: ${{ label }}`
              : gt`${{ count: rest.length }} finished earlier: ${{ label }}`
          }
          onClick={() => setOpen(!open)}
        >
          <ChevronDownIcon className={cn(!open && "-rotate-90")} />
          {open ? gt`Hide the finished ones` : gt`${{ count: rest.length }} finished earlier`}
        </Button>
      )}
    </div>
  );
}

/** Its line already reads Offline. */
const saysOffline = (thread: WorkThread) => thread.state === "waiting" && !thread.snoozed;

/** A pull request that can't move without a fix, named ahead of the others. */
const isBlocked = ({ link }: WorkPullRequest) =>
  ["failing", "conflicts", "changes"].includes(pullRequestVerdict(link));

/** An effort: where it stands and its pull requests, then what under it is worth naming. */
function WorkstreamRow(props: {
  readonly stream: Workstream;
  readonly index: number;
  readonly actions: OverviewActions;
  /** Under a search, everything that matched is named. */
  readonly all: boolean;
  /** Beside its project: that nothing is known to have started it. */
  readonly note: string | null;
}) {
  const gt = useGT();
  const { stream, actions } = props;
  const { thread } = stream;
  const [open, setOpen] = useState(false);
  const title = inboxThreadTitle(thread.title, gt);
  // A search lists what matched, the finished ones too.
  const members: ReadonlyArray<CrewMember> = props.all
    ? [...stream.crew, ...stream.putAway]
    : stream.crew.filter((member) => member.state !== "done");
  const titles = trimSharedPrefix(
    members.map((member) => member.thread.title),
    thread.title,
  );
  const pressing = (member: CrewMember) => member.state === "needs" || member.state === "failed";
  const urgent = stream.asks.length + members.filter(pressing).length;
  // What waits on the user or failed is always named; what is at work stays in the state line.
  const named = (member: CrewMember, at: number) =>
    props.all || open || pressing(member) || (urgent === 0 && at < LANES_SHOWN);
  const folded =
    members.length - members.filter(pressing).length - (urgent === 0 ? LANES_SHOWN : 0);
  const folds = !props.all && folded > 0;
  const lanes = [
    ...stream.asks.map((ask) => <AskRow key={ask.key} ask={ask} actions={actions} />),
    ...members.flatMap((member, at) =>
      named(member, at)
        ? [
            <LaneRow
              key={member.key}
              member={member}
              title={titles[at] ?? null}
              where={
                member.thread.environmentId === thread.environmentId
                  ? null
                  : actions.machineOf(member.thread)
              }
              actions={actions}
            />,
          ]
        : [],
    ),
  ];
  const openPullRequests = stream.pullRequests
    .filter(({ link }) => (link.snapshot?.state ?? "open") === "open")
    .toSorted((a, b) => Number(isBlocked(b)) - Number(isBlocked(a)));
  const pullRequests =
    openPullRequests.length > 0 ? openPullRequests : stream.pullRequests.slice(0, 1);
  const source = [actions.projectOf(thread), props.note].filter(Boolean).join(" · ");
  return (
    <>
      <InboxListRow
        entryKey={stream.key}
        title={title}
        index={props.index}
        shown={actions.openKey !== null && actions.openKey.startsWith(`${stream.key}:`)}
        onOpen={() => actions.openThread(stream)}
        aside={
          <>
            {folds ? (
              <Button
                size="icon-xs"
                variant="ghost-muted"
                // Where the state's dot sits, whose color it keeps.
                className="absolute top-2 left-2"
                aria-expanded={open}
                aria-label={
                  open
                    ? gt`Show fewer under ${{ title }}`
                    : gt`${{ count: folded }} more under ${{ title }}`
                }
                onClick={() => setOpen(!open)}
              >
                <ChevronDownIcon
                  className={cn(WORK_TEXT_CLASS[stream.state], !open && "-rotate-90")}
                />
              </Button>
            ) : null}
            <InboxRowActions
              menu={<ThreadMenu stream={stream} title={title} actions={actions} />}
            />
          </>
        }
      >
        {stream.unread ? (
          <span className="absolute top-[1.0625rem] left-[3px] flex">
            <UnreadMark />
          </span>
        ) : null}
        <span className="mt-1.5 flex w-4 shrink-0 justify-center self-start">
          {folds ? null : <WorkDot state={stream.state} className="size-2" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-start gap-2">
            <span
              data-inbox-row-title
              className={cn(
                "min-w-0 flex-1 truncate font-medium text-sm @max-md/inbox:line-clamp-2 @max-md/inbox:whitespace-normal @max-md/inbox:wrap-anywhere",
                stream.unread && "font-semibold",
              )}
            >
              <SearchHighlight text={title} />
            </span>
            <RowAge at={stream.at} />
          </span>
          <span className="flex min-w-0 items-center gap-x-1 overflow-hidden text-2xs text-muted-foreground">
            <span data-workstream-facts className="shrink-0">
              <WorkFacts stream={stream} />
              {stream.offline &&
              (stream.crew.length + stream.asks.length > 0 || !saysOffline(stream))
                ? ` · ${gt({ context: "a thread whose machine isn't connected" })`Offline`}`
                : null}
            </span>
            <span className="min-w-0 truncate @max-md/inbox:hidden">
              {source === "" ? null : `· ${source}`}
            </span>
            {pullRequests.length === 0 ? null : (
              <span className="ml-auto flex min-w-0 shrink-0 items-center gap-3 pl-2">
                {pullRequests.slice(0, PULL_REQUESTS_SHOWN).map((entry) => (
                  <PullRequestNote key={entry.key} entry={entry} />
                ))}
                {pullRequests.length > PULL_REQUESTS_SHOWN ? (
                  <span className="tabular-nums">+{pullRequests.length - PULL_REQUESTS_SHOWN}</span>
                ) : null}
              </span>
            )}
          </span>
        </span>
      </InboxListRow>
      {lanes.length === 0 ? null : (
        <div role="listitem" className="pb-1">
          <div role="list" aria-label={gt`Under ${{ title }}`} className="flex flex-col">
            {lanes}
          </div>
        </div>
      )}
    </>
  );
}

/** A row's age, which its actions stand in for while they show (InboxRowActions). */
function RowAge(props: { readonly at: number; readonly className?: string }) {
  return (
    <span
      data-inbox-row-meta
      className={cn(
        "flex h-5 w-14 shrink-0 items-center justify-end whitespace-nowrap text-2xs text-muted-foreground tabular-nums not-any-pointer-coarse:group-hover/row:invisible not-any-pointer-coarse:group-has-data-popup-open/row:invisible not-any-pointer-coarse:group-has-[[data-inbox-row-action]:focus-visible]/row:invisible",
        props.className,
      )}
    >
      {props.at === 0 ? null : (
        <span>
          <Age at={new Date(props.at).toISOString()} />
        </span>
      )}
    </span>
  );
}

function ThreadMenu(props: {
  readonly stream: WorkThread;
  readonly title: string;
  readonly actions: OverviewActions;
}) {
  const gt = useGT();
  const { thread } = props.stream;
  const openThread = useOpenThread();
  return (
    <InboxRowMenu more icon={EllipsisIcon} label={gt`More for ${{ ask: props.title }}`}>
      <MenuItem
        onClick={() =>
          void openThread({ environmentId: thread.environmentId, threadId: thread.id })
        }
      >{gt`Open thread`}</MenuItem>
      {thread.settledOverride === "settled" ? null : (
        <MenuItem onClick={() => props.actions.settle(thread)}>
          {gt({ context: "puts a finished thread away" })`Settle`}
        </MenuItem>
      )}
    </InboxRowMenu>
  );
}

/** In a narrow list a lane's age leaves its room to the title, all but what its menu takes. */
const AGE_AS_GUTTER = "@max-md/inbox:w-5 @max-md/inbox:*:hidden";
const LANE_ROW_CLASS =
  "group/row relative flex h-7 items-center rounded-md hover:bg-accent/60 has-aria-current:bg-accent";
const LANE_BUTTON_CLASS =
  "flex min-w-0 flex-1 cursor-pointer items-center gap-2 self-stretch pe-3 text-left text-xs outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-1 focus-visible:after:ring-ring focus-visible:after:ring-inset";

/** One thread in a line: under its effort, or `flush` as a list's own row. */
function LaneRow(props: {
  readonly member: WorkThread;
  /** Its title without what its neighbors share; null for the whole of it. */
  readonly title: string | null;
  /** Its project, or its machine when that isn't its effort's. */
  readonly where: string | null;
  readonly actions: OverviewActions;
  readonly flush?: boolean;
}) {
  const gt = useGT();
  const label = useWorkLabel();
  const { member, actions } = props;
  const whole = inboxThreadTitle(member.thread.title, gt);
  const title = props.title ?? whole;
  const review = "role" in member && member.role === "review";
  return (
    <div
      role="listitem"
      className={LANE_ROW_CLASS}
      onContextMenu={(event) => {
        const menu = event.currentTarget.querySelector<HTMLElement>("[data-inbox-row-menu]");
        if (menu === null) return;
        event.preventDefault();
        menu.click();
      }}
    >
      <button
        type="button"
        data-inbox-row
        data-inbox-key={`lane:${member.key}`}
        aria-current={
          actions.openKey !== null && actions.openKey.startsWith(`${member.key}:`)
            ? true
            : undefined
        }
        onClick={() => actions.openThread(member)}
        className={cn(LANE_BUTTON_CLASS, props.flush ? "ps-3" : "ps-9")}
      >
        <span className={cn("flex shrink-0 justify-center", props.flush ? "w-4" : "w-3")}>
          <WorkDot state={member.state} />
        </span>
        <span
          className={cn(
            "min-w-0 truncate",
            member.state === "done" && !member.unread
              ? "text-muted-foreground"
              : "text-foreground/90",
            member.unread && "font-semibold",
          )}
        >
          <SearchHighlight text={title} />
        </span>
        {review ? (
          <span className="shrink-0 text-2xs text-muted-foreground @max-md/inbox:hidden">
            {gt({ context: "a thread that reviews a pull request" })`Review`}
          </span>
        ) : null}
        {props.where ? (
          <span className="max-w-40 shrink-0 truncate text-2xs text-muted-foreground @max-md/inbox:hidden">
            {props.where}
          </span>
        ) : null}
        {member.offline && !saysOffline(member) ? (
          <span className="shrink-0 text-2xs text-muted-foreground">
            {gt({ context: "a thread whose machine isn't connected" })`Offline`}
          </span>
        ) : null}
        <span
          className={cn(
            "ms-auto shrink-0 whitespace-nowrap ps-2 text-2xs",
            WORK_TEXT_CLASS[member.state],
          )}
        >
          {label(member)}
        </span>
        <RowAge at={member.at} className={AGE_AS_GUTTER} />
      </button>
      <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100 has-focus-visible:pointer-events-auto has-focus-visible:opacity-100 has-data-popup-open:pointer-events-auto has-data-popup-open:opacity-100 any-pointer-coarse:pointer-events-auto any-pointer-coarse:opacity-100">
        <ThreadMenu stream={member} title={whole} actions={actions} />
      </span>
    </div>
  );
}

/** A Board ask about an effort's threads, in a line under it. */
function AskRow(props: {
  readonly ask: InboxItemEntry;
  readonly actions: OverviewActions;
  /** Its desk, where no effort above it says what it is about. */
  readonly where?: string;
  readonly flush?: boolean;
}) {
  const gt = useGT();
  const { ask, actions } = props;
  return (
    <div role="listitem" className={LANE_ROW_CLASS}>
      <button
        type="button"
        data-inbox-row
        data-inbox-key={ask.key}
        aria-current={actions.openKey === ask.key ? true : undefined}
        onClick={() => actions.openAsk(ask)}
        className={cn(LANE_BUTTON_CLASS, props.flush ? "ps-3" : "ps-9")}
      >
        <span className={cn("flex shrink-0 justify-center", props.flush ? "w-4" : "w-3")}>
          <WorkDot state="needs" />
        </span>
        <span className="min-w-0 truncate text-foreground/90">
          <SearchHighlight text={askText(ask)} />
        </span>
        {props.where === undefined ? null : (
          <span className="max-w-40 shrink-0 truncate text-2xs text-muted-foreground @max-md/inbox:hidden">
            {props.where}
          </span>
        )}
        <span className="ms-auto shrink-0 whitespace-nowrap ps-2 text-2xs text-warning-foreground">
          {gt({ context: "a question on the board waiting on the user's answer" })`Your answer`}
        </span>
        <span className="flex w-14 shrink-0 justify-end whitespace-nowrap text-2xs text-muted-foreground tabular-nums @max-md/inbox:w-5 @max-md/inbox:*:hidden">
          {ask.at === null ? (
            <ArrowRightIcon aria-hidden className="size-3" />
          ) : (
            <span>
              <Age at={ask.at} />
            </span>
          )}
        </span>
      </button>
    </div>
  );
}
