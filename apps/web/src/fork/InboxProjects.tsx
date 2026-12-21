import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";

import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";

import { plainBoardText } from "./board.logic";
import type { BoardChunkState, BoardProjectPlan } from "./boardData";
import {
  chunkProgress,
  checkpoints,
  pickProjectWidgets,
  projectHealth,
  projectWidgetLine,
  type ProjectHealth,
  type ProjectPullRequest,
} from "./homeProjects.logic";
import { inboxProjectMatches, type InboxProjectEntry } from "./inbox.logic";
import { useInboxRequestLabels } from "./InboxRequestBar";
import { useInboxPanelRef } from "./InboxRightPanel";
import { useOpenInboxRun } from "./InboxRuns";
import { SearchHighlight } from "./inboxSearch";
import { inboxThreadTitle } from "./InboxSidebar";
import { inboxSearchKey, setInboxSearch, useInboxUiStore } from "./inboxUiStore";
import {
  focusInboxList,
  INBOX_PATH,
  inboxTabSearch,
  readActiveSpaceViewKey,
  rememberInboxFocus,
  useActiveSpaceViewKey,
  useInboxFilter,
} from "./inboxView";
import { systemTimeZone } from "./inboxZero.logic";
import { useOpenInboxEntry, useOpenThread } from "./useInbox";

const nowMs = (minute: string) => Date.parse(`${minute}:00.000Z`);

/** A project's health now, by this Mac's calendar (projectHealth). */
function useProjectHealth(plan: BoardProjectPlan) {
  return projectHealth(plan, nowMs(useNowMinute()), systemTimeZone());
}

const HEALTH_DOT: Readonly<Record<ProjectHealth, string>> = {
  overdue: "bg-destructive",
  dueSoon: "bg-warning",
  waiting: "bg-info",
  stale: "bg-muted-foreground/50",
  onTrack: "bg-success",
};

function useHealthLabels(): Readonly<Record<ProjectHealth, string>> {
  const gt = useGT();
  return {
    overdue: gt({ context: "a project past its due date" })`Overdue`,
    dueSoon: gt({ context: "a project due within 3 days" })`Due soon`,
    waiting: gt({ context: "a project waiting on someone" })`Waiting`,
    stale: gt({ context: "a project unchanged for a week" })`Stale`,
    onTrack: gt({ context: "a project with nothing wrong" })`On track`,
  };
}

/** A project's health as a dot and its word; a long wait is amber. */
function ProjectHealthMark(props: { plan: BoardProjectPlan; dotOnly?: boolean }) {
  const labels = useHealthLabels();
  const { health, amber } = useProjectHealth(props.plan);
  const dot = cn(
    "size-1.5 shrink-0 rounded-full",
    health === "waiting" && amber ? "bg-warning" : HEALTH_DOT[health],
  );
  if (props.dotOnly) {
    return (
      <span
        role="img"
        aria-label={labels[health]}
        data-project-health={health}
        data-project-amber={amber || undefined}
        className={dot}
      />
    );
  }
  return (
    <span
      data-project-health={health}
      data-project-amber={amber || undefined}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 text-xs",
        health === "overdue"
          ? "text-destructive-foreground"
          : health === "dueSoon" || amber
            ? "text-warning-foreground"
            : "text-muted-foreground",
      )}
    >
      <span aria-hidden className={dot} />
      {labels[health]}
    </span>
  );
}

const CHUNK_SEGMENT: Readonly<Record<BoardChunkState, string>> = {
  done: "bg-success/70",
  active: "bg-primary",
  waiting: "bg-warning",
  todo: "bg-muted-foreground/20",
};

const CHUNK_CHIP: Readonly<Record<BoardChunkState, string>> = {
  done: "bg-success/10 text-success-foreground",
  active: "bg-primary/10 text-primary",
  waiting: "bg-warning/12 text-warning-foreground",
  todo: "bg-muted text-muted-foreground",
};

/** One segment per chunk, else per verified checkpoint for a plan without chunks. */
function ChunkBar(props: { plan: BoardProjectPlan }) {
  const gt = useGT();
  const { chunks, verified } = props.plan;
  const states: ReadonlyArray<BoardChunkState> =
    chunks?.map((chunk) => chunk.state) ??
    (verified === null
      ? []
      : checkpoints.map((step) => (verified.includes(step) ? "done" : "todo")));
  if (states.length === 0) return null;
  const done = states.filter((state) => state === "done").length;
  return (
    <span
      role="img"
      aria-label={gt`${{ done }} of ${{ count: states.length }} done`}
      className="flex h-1 w-full gap-0.5"
    >
      {states.map((state, index) => (
        <span
          // oxlint-disable-next-line react/no-array-index-key -- a plan's chunks are its own fixed list
          key={index}
          data-chunk-state={state}
          className={cn("h-full flex-1 rounded-full", CHUNK_SEGMENT[state])}
        />
      ))}
    </span>
  );
}

/** "Due Jan 27" for a set due date, by this device's locale; the date itself, never shifted. */
function DueDate(props: { due: string }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  if (props.due === "") return null;
  const date = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(Date.parse(`${props.due}T12:00:00Z`));
  return (
    <span className="shrink-0 whitespace-nowrap text-muted-foreground text-xs tabular-nums">
      {gt({ context: "a project's due date" })`Due ${{ date }}`}
    </span>
  );
}

function useChunkStateLabels(): Readonly<Record<BoardChunkState, string>> {
  const gt = useGT();
  return {
    done: gt({ context: "a project chunk that is finished" })`Done`,
    active: gt({ context: "a project chunk being worked on" })`Active`,
    waiting: gt({ context: "a project chunk waiting on someone" })`Waiting`,
    todo: gt({ context: "a project chunk not started" })`To do`,
  };
}

const SECTION_TITLE = "font-medium text-2xs text-muted-foreground uppercase tracking-wide";
const CARD_LINK =
  "flex w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent";

/**
 * A project's card in Projects: its name, health and due date (the row ↑↓ and Enter act on,
 * which opens its thread), its chunks as a bar and a list, what's next, what it waits on and
 * since when, its Linear link, and the open asks, live runs and pull requests of its lineage.
 */
export function InboxProjectCard(props: { entry: InboxProjectEntry; source: string }) {
  const gt = useGT();
  const { entry } = props;
  const { project } = entry;
  const { plan } = project;
  const now = nowMs(useNowMinute());
  const openThread = useOpenThread();
  const openEntry = useOpenInboxEntry();
  const openRun = useOpenInboxRun();
  const panelRef = useInboxPanelRef();
  const chunkLabels = useChunkStateLabels();
  const requestLabels = useInboxRequestLabels();
  const progress = chunkProgress(plan.chunks, plan.waiting, plan.due, now);
  const name = project.name === "" ? gt`Untitled project` : project.name;
  const openPr = (pr: ProjectPullRequest) => {
    if (panelRef === null) return;
    useRightPanelStore.getState().openPullRequest(panelRef, {
      ...(pr.environmentId === panelRef.environmentId ? {} : { environmentId: pr.environmentId }),
      projectId: pr.projectId,
      host: pr.host,
      repository: pr.repository,
      number: pr.number,
      url: pr.url,
    });
  };
  return (
    <div
      role="listitem"
      data-inbox-project={entry.key}
      className="flex flex-col rounded-lg border border-border bg-card"
    >
      <button
        type="button"
        data-inbox-row
        data-inbox-key={entry.key}
        onClick={() => {
          if (project.thread !== null) void openThread(project.thread);
        }}
        className="flex w-full min-w-0 items-baseline gap-2 rounded-t-lg px-3 pt-2 pb-1.5 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent"
      >
        <span className="min-w-0 flex-1 truncate text-sm">
          <span className="font-medium">
            <SearchHighlight text={name} />
          </span>
          {props.source === "" ? null : (
            <span className="text-muted-foreground"> · {props.source}</span>
          )}
        </span>
        <ProjectHealthMark plan={plan} />
        <DueDate due={plan.due} />
      </button>
      <div className="flex flex-col gap-2 px-3 pb-2.5">
        <ChunkBar plan={plan} />
        {plan.chunks === null ? null : (
          <ol aria-label={gt`Chunks`} className="flex max-w-md flex-col gap-0.5 text-xs">
            {plan.chunks.map((chunk, index) => (
              <li
                // oxlint-disable-next-line react/no-array-index-key -- a plan's chunks are its own fixed list
                key={index}
                data-chunk={chunk.state}
                className="flex min-w-0 items-center gap-1.5"
              >
                <span
                  className={cn(
                    "min-w-0 truncate",
                    chunk.state === "done" ? "text-muted-foreground" : "text-foreground",
                  )}
                >
                  <SearchHighlight text={chunk.title} />
                  {chunk.note === "" ? null : (
                    <span className="text-muted-foreground"> · {chunk.note}</span>
                  )}
                </span>
                <span
                  className={cn(
                    "shrink-0 rounded px-1 py-px text-2xs leading-none",
                    CHUNK_CHIP[chunk.state],
                  )}
                >
                  {chunkLabels[chunk.state]}
                </span>
              </li>
            ))}
          </ol>
        )}
        {plan.next === "" ? null : (
          <p className="text-sm">
            <span className="text-muted-foreground">
              {gt({ context: "a project's next step, before it" })`Next:`}{" "}
            </span>
            <SearchHighlight text={plainBoardText(plan.next)} />
          </p>
        )}
        {progress.waiting === null ? null : (
          <p
            data-project-waiting={progress.waiting.level}
            className={cn(
              "text-xs",
              progress.waiting.level === "red"
                ? "text-destructive-foreground"
                : progress.waiting.level === "amber"
                  ? "text-warning-foreground"
                  : "text-muted-foreground",
            )}
          >
            {gt`Waiting on ${{ on: progress.waiting.on }} · ${{ elapsed: progress.waiting.elapsed }}`}
          </p>
        )}
        {entry.asks.length === 0 ? null : (
          <section aria-label={gt`Open asks`} className="flex flex-col">
            <h3 className={SECTION_TITLE}>{gt`Open asks`}</h3>
            {entry.asks.map((ask) => (
              <button
                key={ask.key}
                type="button"
                data-project-ask={ask.key}
                onClick={() => void openEntry(ask, "needs")}
                className={CARD_LINK}
              >
                <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
                <span className="min-w-0 truncate">
                  {ask.kind === "item"
                    ? plainBoardText(ask.row.item.ask)
                    : `${inboxThreadTitle(ask.thread.title, gt)}: ${requestLabels[ask.request]}`}
                </span>
              </button>
            ))}
          </section>
        )}
        {entry.runs.length === 0 ? null : (
          <section aria-label={gt`Live runs`} className="flex flex-col">
            <h3 className={SECTION_TITLE}>{gt`Live runs`}</h3>
            {entry.runs.map((run) => (
              <button
                key={run.key}
                type="button"
                data-project-run={run.key}
                onClick={() => openRun(run.key)}
                className={CARD_LINK}
              >
                <span
                  aria-hidden
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    run.run.state === "stalled"
                      ? "bg-destructive"
                      : run.run.state === "slow"
                        ? "bg-warning"
                        : run.run.state === "offline"
                          ? "bg-muted-foreground/50"
                          : "bg-success",
                  )}
                />
                <span className="min-w-0 truncate">{run.run.title}</span>
              </button>
            ))}
          </section>
        )}
        {project.prs.length === 0 ? null : (
          <section aria-label={gt`Pull requests`} className="flex flex-col">
            <h3 className={SECTION_TITLE}>{gt`Pull requests`}</h3>
            {project.prs.map((pr) => (
              <button
                key={pr.key}
                type="button"
                data-project-pr={pr.label}
                onClick={() => openPr(pr)}
                className={CARD_LINK}
              >
                <PullRequestGlyph.pullRequest
                  aria-hidden
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 truncate">{pr.title}</span>
                <span className="ms-auto shrink-0 text-muted-foreground">{pr.label}</span>
              </button>
            ))}
          </section>
        )}
        {plan.linear === null ? null : (
          <a
            href={plan.linear}
            target="_blank"
            rel="noreferrer"
            data-project-linear
            className="inline-flex items-center gap-1 self-start text-muted-foreground text-xs underline-offset-2 hover:text-foreground hover:underline"
          >
            <ExternalLinkIcon aria-hidden className="size-3" />
            {gt`Linear project`}
          </a>
        )}
      </div>
    </div>
  );
}

/** A widget the sidebar's slot shows; only `project` renders so far, other kinds render nothing. */
export interface InboxWidget {
  readonly kind: string;
  readonly key: string;
}

interface ProjectWidget extends InboxWidget {
  readonly kind: "project";
  readonly entry: InboxProjectEntry;
  readonly index: number;
}

const isProjectWidget = (widget: InboxWidget): widget is ProjectWidget => widget.kind === "project";

/** The Space's sidebar widgets: up to 4 projects (pickProjectWidgets). */
export function inboxWidgets(projects: ReadonlyArray<InboxProjectEntry>): InboxWidget[] {
  return pickProjectWidgets(projects).map((entry): ProjectWidget => ({
    kind: "project",
    key: `project:${entry.key}`,
    entry,
    index: projects.indexOf(entry),
  }));
}

/** The slot under the Inbox's places in the sidebar, one widget per row. */
export function InboxWidgetSlot(props: { widgets: ReadonlyArray<InboxWidget> }) {
  const gt = useGT();
  // A kind this build doesn't draw yet shows nothing, rather than an empty frame.
  const shown = props.widgets.filter(isProjectWidget);
  if (shown.length === 0) return null;
  return (
    <ul aria-label={gt`Widgets`} className="flex flex-col gap-px pt-1">
      {shown.map((widget) => (
        <li key={widget.key}>
          <ProjectWidgetRow widget={widget} />
        </li>
      ))}
    </ul>
  );
}

function ProjectWidgetRow(props: { widget: ProjectWidget }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { entry, index } = props.widget;
  const { plan } = entry.project;
  const line = projectWidgetLine(plan, nowMs(useNowMinute()));
  const name = entry.project.name === "" ? gt`Untitled project` : entry.project.name;
  const [filter, setFilter] = useInboxFilter(useActiveSpaceViewKey());
  const open = async () => {
    // The card shows through a search or desk pick that would hide it.
    const searchKey = inboxSearchKey(readActiveSpaceViewKey(), "projects");
    const query = useInboxUiStore.getState().searches[searchKey];
    if (query !== undefined && !inboxProjectMatches(entry, query)) {
      setInboxSearch(searchKey, null);
    }
    if (filter.desk !== null && filter.desk !== entry.project.desk.slug) {
      setFilter({ ...filter, desk: null });
    }
    rememberInboxFocus("projects", entry.key, index);
    await navigate({ to: INBOX_PATH, search: inboxTabSearch("projects") });
    // A list already shown keeps its focus; this one moves it to the card.
    focusInboxList();
  };
  return (
    <button
      type="button"
      data-project-widget={entry.key}
      onClick={() => void open()}
      className="flex w-full min-w-0 cursor-pointer flex-col gap-1 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:bg-sidebar-row-hover"
    >
      <span className="flex w-full min-w-0 items-center gap-1.5 text-xs">
        <ProjectHealthMark plan={plan} dotOnly />
        <span className="min-w-0 flex-1 truncate font-medium text-sidebar-foreground">{name}</span>
        <DueDate due={plan.due} />
      </span>
      <ChunkBar plan={plan} />
      {line === null ? null : (
        <span className="truncate text-2xs text-sidebar-muted-foreground">
          {line.kind === "waiting"
            ? gt`Waiting on ${{ on: line.on }} · ${{ elapsed: line.elapsed }}`
            : plainBoardText(line.text)}
        </span>
      )}
    </button>
  );
}
