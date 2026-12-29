import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { ArrowLeftIcon, ArrowUpRightIcon, BotIcon, ChevronDownIcon } from "lucide-react";
import { useState, type MouseEvent, type ReactNode } from "react";

import { ThreadSubagentsPanel } from "~/components/chat/ThreadSubagentsPanel";
import { Button } from "~/components/ui/button";
import { ScrollArea } from "~/components/ui/scroll-area";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { canOpenThreadInPanel } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { useQuietThreadProjection, useQuietThreadShell } from "~/state/entities";
import { useEnvironments } from "~/state/environments";

import { Age, inboxThreadTitle } from "./InboxSidebar";
import { useOpenThread } from "./useInbox";
import { useCrew } from "./useWorkstreams";
import { PullRequestNote, useWorkLabel, WORK_TEXT_CLASS, WorkDot } from "./workLook";
import {
  rollUpPullRequests,
  trimSharedPrefix,
  type Crew,
  type CrewMember,
  type WorkPullRequest,
  type WorkState,
} from "./workstreams.logic";

/** How many finished threads open at once; an effort can have hundreds. */
const DONE_STEP = 40;

/**
 * The Subagents tab while Workstreams is on: everything under the thread, on any machine, by where
 * it stands. The provider's own subagents, which are no threads of their own, are one press away.
 */
export function CrewPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const crew = useCrew(scopedThreadKey(threadRef));
  const [agents, setAgents] = useState(false);
  const members = [...crew.crew, ...crew.putAway];
  const subagents = useQuietThreadProjection(threadRef)?.projection.subagents ?? [];
  const threads = new Set<string>(members.map((member) => member.thread.id));
  const native = subagents.filter(
    (subagent) => subagent.childThreadId === null || !threads.has(subagent.childThreadId),
  ).length;
  if (members.length === 0) return <ThreadSubagentsPanel threadRef={threadRef} />;
  if (agents) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="shrink-0 border-b border-border/60 px-1.5 py-1">
          <Button size="xs" variant="ghost-muted" onClick={() => setAgents(false)}>
            <ArrowLeftIcon />
            {gt({ context: "the threads working for this one" })`Crew`}
          </Button>
        </div>
        <div className="min-h-0 flex-1">
          <ThreadSubagentsPanel threadRef={threadRef} />
        </div>
      </div>
    );
  }
  return (
    <CrewList
      threadRef={threadRef}
      crew={crew}
      foot={
        native === 0 ? null : (
          <Button size="xs" variant="ghost-muted" onClick={() => setAgents(true)}>
            <BotIcon />
            {gt({ context: "the provider's own subagents in this thread" })`Subagents`}
            <span className="tabular-nums">{native}</span>
          </Button>
        )
      }
    />
  );
}

function CrewList(props: {
  readonly threadRef: ScopedThreadRef;
  readonly crew: Crew;
  readonly foot: ReactNode;
}) {
  const gt = useGT();
  const { threadRef } = props;
  const { crew, putAway } = props.crew;
  const shell = useQuietThreadShell(threadRef);
  const { environments } = useEnvironments();
  const openThread = useOpenThread();
  const openIds = useRightPanelStore(
    (state) => selectThreadRightPanelState(state.byThreadKey, threadRef).surfaces,
  );
  const shown = new Set(
    openIds.flatMap((surface) =>
      surface.kind === "thread"
        ? [`${surface.environmentId ?? threadRef.environmentId}:${surface.threadId}`]
        : [],
    ),
  );
  const [limit, setLimit] = useState(0);
  const members = [...crew, ...putAway];
  const titles = trimSharedPrefix(
    members.map((member) => member.thread.title),
    shell?.title ?? null,
  );
  const titleOf = new Map(members.map((member, index) => [member.key, titles[index] ?? null]));
  const machineOf = ({ thread }: CrewMember) =>
    thread.environmentId === threadRef.environmentId
      ? null
      : (environments.find((entry) => entry.environmentId === thread.environmentId)?.label ?? null);
  const open = (member: CrewMember, main: boolean) => {
    const { environmentId, id: threadId } = member.thread;
    const ref = scopeThreadRef(environmentId, threadId);
    if (!main && canOpenThreadInPanel(ref, threadRef)) {
      useRightPanelStore.getState().openThread(threadRef, threadId, environmentId);
    } else {
      void openThread(ref);
    }
  };
  const row = (member: CrewMember) => (
    <CrewRow
      key={member.key}
      member={member}
      title={titleOf.get(member.key) ?? null}
      machine={machineOf(member)}
      open={shown.has(member.key)}
      onOpen={(main) => open(member, main)}
    />
  );
  const groups: ReadonlyArray<readonly [Exclude<WorkState, "done">, string]> = [
    ["needs", gt({ context: "workstreams group" })`Needs you`],
    ["failed", gt({ context: "workstreams group" })`Failed`],
    ["working", gt({ context: "workstreams group" })`Working`],
    ["waiting", gt({ context: "workstreams group" })`Waiting`],
  ];
  const done = [...crew.filter((member) => member.state === "done"), ...putAway];
  const pullRequests = rollUpPullRequests([
    ...(shell === null ? [] : [shell]),
    ...members.map((member) => member.thread),
  ]);
  return (
    <div data-crew-panel className="@container/crew flex h-full min-h-0 flex-col">
      <ScrollArea scrollFade className="min-h-0 flex-1">
        <div className="flex flex-col gap-4 px-1.5 py-3">
          {groups.map(([state, label]) => {
            const rows = crew.filter((member) => member.state === state);
            return rows.length === 0 ? null : (
              <CrewGroup key={state} label={label} count={rows.length}>
                {rows.map(row)}
              </CrewGroup>
            );
          })}
          {done.length === 0 ? null : (
            <section>
              <Button
                size="xs"
                variant="ghost-muted"
                aria-expanded={limit > 0}
                onClick={() => setLimit(limit > 0 ? 0 : DONE_STEP)}
              >
                <ChevronDownIcon className={cn(limit === 0 && "-rotate-90")} />
                {gt({ context: "workstreams group" })`Finished`}
                <span className="tabular-nums">{done.length}</span>
              </Button>
              {limit === 0 ? null : (
                <div role="list" aria-label={gt({ context: "workstreams group" })`Finished`}>
                  {done.slice(0, limit).map(row)}
                </div>
              )}
              {limit === 0 || done.length <= limit ? null : (
                <Button size="xs" variant="ghost-muted" onClick={() => setLimit(limit + DONE_STEP)}>
                  {gt`Show ${{ count: Math.min(DONE_STEP, done.length - limit) }} more`}
                </Button>
              )}
            </section>
          )}
          {pullRequests.length === 0 ? null : (
            <CrewGroup label={gt`Pull requests`} count={pullRequests.length}>
              {pullRequests.map((entry) => (
                <PullRequestRow key={entry.key} entry={entry} threadRef={threadRef} />
              ))}
            </CrewGroup>
          )}
        </div>
      </ScrollArea>
      {props.foot === null ? null : (
        <footer className="shrink-0 border-t border-border/60 px-1.5 py-1">{props.foot}</footer>
      )}
    </div>
  );
}

function CrewGroup(props: {
  readonly label: string;
  readonly count: number;
  readonly children: ReactNode;
}) {
  return (
    <section>
      <div className="flex items-center gap-2 px-2 pb-1 font-medium text-muted-foreground text-xs">
        <h3 className="min-w-0 truncate">{props.label}</h3>
        <span className="tabular-nums">{props.count}</span>
      </div>
      <div role="list" aria-label={props.label}>
        {props.children}
      </div>
    </section>
  );
}

const ROW_CLASS =
  "group/crew relative flex min-h-9 items-center rounded-md hover:bg-accent/60 has-aria-current:bg-accent";
const ROW_BUTTON_CLASS =
  "flex min-w-0 flex-1 cursor-pointer items-center gap-2 self-stretch px-2 py-1.5 text-left text-xs outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-1 focus-visible:after:ring-ring focus-visible:after:ring-inset";

function CrewRow(props: {
  readonly member: CrewMember;
  readonly title: string | null;
  readonly machine: string | null;
  /** It is a tab of this panel already. */
  readonly open: boolean;
  readonly onOpen: (main: boolean) => void;
}) {
  const gt = useGT();
  const label = useWorkLabel();
  const { member } = props;
  const whole = inboxThreadTitle(member.thread.title, gt);
  const role =
    member.role === "review"
      ? gt({ context: "a thread that reviews a pull request" })`Review`
      : null;
  const where =
    props.machine !== null && member.offline
      ? gt({
          context: "the machine a thread runs on, which isn't connected",
        })`${{ machine: props.machine }}, offline`
      : props.machine;
  // Its group already says "Working" or "Failed".
  const says = member.state === "needs" || member.state === "waiting" || member.unread;
  const quiet = [role, where].filter((text) => text !== null).join(" · ");
  const inMain = (event: MouseEvent) => event.metaKey || event.ctrlKey;
  return (
    <div role="listitem" className={ROW_CLASS}>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              data-crew-row={member.key}
              className={ROW_BUTTON_CLASS}
              onClick={(event) => props.onOpen(inMain(event))}
            />
          }
        >
          <WorkDot state={member.state} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span
              className={cn(
                "truncate",
                member.state === "done" && !member.unread
                  ? "text-muted-foreground"
                  : "text-foreground",
                member.unread && "font-semibold",
              )}
            >
              {props.title ?? whole}
            </span>
            {quiet === "" && !says ? null : (
              <span className="truncate text-2xs text-muted-foreground">
                {says ? (
                  <span className={WORK_TEXT_CLASS[member.state]}>{label(member)}</span>
                ) : null}
                {says && quiet !== "" ? " · " : null}
                {quiet}
              </span>
            )}
          </span>
          <span className="flex w-14 shrink-0 justify-end whitespace-nowrap text-2xs text-muted-foreground tabular-nums not-any-pointer-coarse:group-hover/crew:invisible not-any-pointer-coarse:group-has-[[data-crew-action]:focus-visible]/crew:invisible any-pointer-coarse:me-7">
            {member.at === 0 ? null : <Age at={new Date(member.at).toISOString()} />}
          </span>
        </TooltipTrigger>
        <TooltipPopup side="left">{whole}</TooltipPopup>
      </Tooltip>
      <span className="pointer-events-none absolute right-1 flex opacity-0 group-hover/crew:pointer-events-auto group-hover/crew:opacity-100 has-focus-visible:pointer-events-auto has-focus-visible:opacity-100 any-pointer-coarse:pointer-events-auto any-pointer-coarse:opacity-100">
        <SharedTooltipTrigger
          render={
            <Button
              data-crew-action=""
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Open ${{ title: whole }} in main view`}
              onClick={() => props.onOpen(true)}
            >
              <ArrowUpRightIcon />
            </Button>
          }
          label={gt`Open in main view`}
        />
      </span>
    </div>
  );
}

function PullRequestRow(props: {
  readonly entry: WorkPullRequest;
  readonly threadRef: ScopedThreadRef;
}) {
  const { link, thread } = props.entry;
  const title = link.snapshot?.title ?? `${link.repository}#${link.number}`;
  return (
    <div role="listitem" className={ROW_CLASS}>
      <button
        type="button"
        className={ROW_BUTTON_CLASS}
        onClick={() =>
          useRightPanelStore.getState().openPullRequest(props.threadRef, {
            ...(thread.environmentId === props.threadRef.environmentId
              ? {}
              : { environmentId: thread.environmentId }),
            projectId: thread.projectId,
            host: link.host,
            repository: link.repository,
            number: link.number,
            url: link.url,
          })
        }
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-foreground">{title}</span>
          <span className="flex min-w-0 text-2xs text-muted-foreground">
            <PullRequestNote entry={props.entry} />
          </span>
        </span>
      </button>
    </div>
  );
}
