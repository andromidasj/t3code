import { useNavigate } from "@tanstack/react-router";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowRightIcon,
  CalendarIcon,
  MessageCircleQuestionMarkIcon,
  MilestoneIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { Badge } from "~/components/ui/badge";
import { SidebarMenuButton, SidebarMenuItem, useSidebar } from "~/components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";

import { plainBoardText } from "./board.logic";
import type { BoardProjectPlan, BoardRunState } from "./boardData";
import {
  pickProjectWidgets,
  projectHealth,
  projectMilestones,
  projectPill,
  projectSearchHit,
  projectWidgetLine,
  waitedFor,
  type ProjectHealth,
  type ProjectPullRequest,
} from "./homeProjects.logic";
import { FORK_SIDEBAR_ICON, FORK_SIDEBAR_TEXT, ForkSidebarMenu } from "./ForkSidebarMenu";
import { inboxProjectMatches, type InboxProjectEntry } from "./inbox.logic";
import { useInboxRequestLabels } from "./InboxRequestBar";
import { STATE_DOT, useOpenInboxRun, useRunStateLabels } from "./InboxRuns";
import { SearchHighlight, useInboxRowsQuery } from "./inboxSearch";
import { inboxThreadTitle } from "./InboxSidebar";
import { countSplitOpen, inboxSearchKey, setInboxSearch, useInboxUiStore } from "./inboxUiStore";
import {
  INBOX_PATH,
  inboxTabSearch,
  readActiveSpaceViewKey,
  useActiveSpaceViewKey,
  useInboxFilter,
} from "./inboxView";
import { useInboxRowDrawn } from "./inboxRowDrawing";
import { systemTimeZone } from "./inboxZero.logic";
import { ProjectRing } from "./ProjectRing";
import { RUNNING_DOT_CLASS } from "./runningLook";
import { useOpenInboxEntry } from "./useInbox";

/** Opens a project in the main panel, or Projects' list with none. */
export function useOpenInboxProject() {
  const navigate = useNavigate();
  return (key: string | null, replace = false) => {
    if (key !== null) countSplitOpen();
    return navigate({
      to: INBOX_PATH,
      search: { ...inboxTabSearch("projects"), ...(key === null ? {} : { inboxProject: key }) },
      replace,
    });
  };
}

export function useProjectName(entry: InboxProjectEntry | null): string {
  const gt = useGT();
  const name = entry?.project.name ?? "";
  return name === "" ? gt`Untitled project` : name;
}

export const nowMs = (minute: string) => Date.parse(`${minute}:00.000Z`);

/** A project's health now, by this Mac's calendar (projectHealth). */
function useProjectHealth(plan: BoardProjectPlan) {
  return projectHealth(plan, nowMs(useNowMinute()), systemTimeZone());
}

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

/**
 * A project's one status (projectPill): who it waits on and for how long, else its health in a
 * word; nothing when there is nothing to flag. Only an overdue one is red.
 */
export function ProjectPill(props: { plan: BoardProjectPlan }) {
  const gt = useGT();
  const labels = useHealthLabels();
  const { plan } = props;
  const now = nowMs(useNowMinute());
  const health = projectPill(plan, now, systemTimeZone());
  if (health === null) return null;
  return (
    <Badge
      size="sm"
      variant={health === "overdue" ? "error" : "secondary"}
      data-project-health={health}
      className="min-w-0 max-w-full shrink"
    >
      <span className="truncate">
        {health === "waiting" && plan.waiting !== null ? (
          <>
            <span className="sr-only">
              {gt({ context: "before the name of who a project waits on" })`Waiting on`}{" "}
            </span>
            {`${plan.waiting.on} · ${waitedFor(plan.waiting, now)}`}
          </>
        ) : (
          labels[health]
        )}
      </span>
    </Badge>
  );
}

/** "Jan 27" for a set due date, by this device's locale; the date itself, never shifted. */
function useDueDate(due: string): string | null {
  const locale = useFormattingLocale();
  if (due === "") return null;
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(Date.parse(`${due}T12:00:00Z`));
}

/** A project's due date beside a calendar, which a narrow card drops. */
export function ProjectDueDate(props: { due: string }) {
  const gt = useGT();
  const date = useDueDate(props.due);
  if (date === null) return null;
  return (
    <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-muted-foreground text-xs tabular-nums">
      <CalendarIcon aria-hidden className="size-3.25 @max-md/inbox:hidden" />
      <span className="sr-only">{gt({ context: "a project's due date" })`Due ${{ date }}`}</span>
      <span aria-hidden>{date}</span>
    </span>
  );
}

interface ProjectLink {
  readonly key: string;
  readonly kind: "run" | "ask" | "pr";
  /** Names it in tests and nowhere else: a run's or ask's key, a pull request's label. */
  readonly id: string;
  readonly title: string;
  /** After the title, muted: a run's state, "Needs you", "#6". */
  readonly note: string;
  readonly mark: ReactNode;
  readonly open: () => void;
}

/** A live run's dot, by its state. */
function RunDot(props: { state: BoardRunState }) {
  return (
    <span aria-hidden className="grid size-3.5 shrink-0 place-items-center">
      <span
        className={cn(
          "size-1.75 rounded-full",
          props.state === "running" ? RUNNING_DOT_CLASS : STATE_DOT[props.state],
        )}
      />
    </span>
  );
}

const LINK_ICON = "size-3.5 shrink-0 text-muted-foreground";

/** What a project's lineage has open, in the order its card and panel list it. */
export function useProjectLinks(
  entry: InboxProjectEntry | null,
  /** The right panel its pull requests open in. */
  panelRef: ScopedThreadRef | null,
): ReadonlyArray<ProjectLink> {
  const gt = useGT();
  const openEntry = useOpenInboxEntry();
  const openRun = useOpenInboxRun();
  const requestLabels = useInboxRequestLabels();
  const runLabels = useRunStateLabels();
  if (entry === null) return [];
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
  return [
    ...entry.runs.map(({ key, run }): ProjectLink => ({
      key: `run:${key}`,
      kind: "run",
      id: key,
      title: run.title,
      note: runLabels[run.state],
      mark: <RunDot state={run.state} />,
      open: () => openRun(key),
    })),
    ...entry.asks.map((ask): ProjectLink => ({
      key: `ask:${ask.key}`,
      kind: "ask",
      id: ask.key,
      title:
        ask.kind === "item"
          ? plainBoardText(ask.row.item.ask)
          : `${inboxThreadTitle(ask.thread.title, gt)}: ${requestLabels[ask.request]}`,
      note: gt`Needs you`,
      mark: <MessageCircleQuestionMarkIcon aria-hidden className={LINK_ICON} />,
      open: () => void openEntry(ask, "needs"),
    })),
    ...entry.project.prs.map((pr): ProjectLink => ({
      key: `pr:${pr.key}`,
      kind: "pr",
      id: pr.label,
      title: pr.title,
      note: `#${pr.number}`,
      mark: <PullRequestGlyph.pullRequest aria-hidden className={LINK_ICON} />,
      open: () => openPr(pr),
    })),
  ];
}

const CHIPS_SHOWN = 3;
const CHIP =
  "pointer-events-auto flex h-6 min-w-0 cursor-pointer items-center gap-1.5 rounded-md bg-foreground/5 px-2 text-xs outline-none transition-colors hover:bg-foreground/10 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset";

/** The first few of a project's links on one line, then "+N", which opens the project. */
function ProjectChips(props: {
  readonly entry: InboxProjectEntry;
  /** The right panel its pull requests open in. */
  readonly panelRef: ScopedThreadRef | null;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const links = useProjectLinks(props.entry, props.panelRef);
  const shown = links.slice(0, CHIPS_SHOWN);
  const more = links.length - shown.length;
  if (shown.length === 0) return null;
  return (
    // Between the chips a click is still the card's.
    <div
      data-project-chips
      className="pointer-events-none relative -mt-0.5 flex min-w-0 gap-1.5 ps-16.5 pe-3 pb-3 @max-2xl/inbox:hidden"
    >
      {shown.map((link) => (
        <button
          key={link.key}
          type="button"
          {...{ [`data-project-${link.kind}`]: link.id }}
          onClick={link.open}
          className={CHIP}
        >
          {link.mark}
          <span className="truncate">{link.title}</span>
          <span className="shrink-0 text-foreground/65">{link.note}</span>
        </button>
      ))}
      {more === 0 ? null : (
        <button
          type="button"
          data-project-more
          aria-label={gt`Show ${{ count: more }} more`}
          onClick={props.onOpen}
          className={cn(CHIP, "shrink-0 text-foreground/65 tabular-nums")}
        >
          +{more}
        </button>
      )}
    </div>
  );
}

/**
 * A project's card in Projects: its milestones' ring, name and status, next step, due date and how
 * many milestones are done, then its links as chips. The card opens the project. Beside an open one
 * the chips are left out, and in a narrower list yet the status goes under the name.
 */
export function InboxProjectCard(props: {
  entry: InboxProjectEntry;
  /** Its place from the first row in sight as the list opens (useInboxRowDrawn). */
  index: number;
  /** The Split layout has it open beside the list. */
  shown: boolean;
  /** The right panel its pull requests open in. */
  panelRef: ScopedThreadRef | null;
}) {
  const { entry, shown } = props;
  const name = useProjectName(entry);
  const openProject = useOpenInboxProject();
  const { drawn, ref, onFocus, style } = useInboxRowDrawn(props.index);
  const open = () => void openProject(entry.key);
  return (
    <div
      ref={ref}
      role="listitem"
      style={style}
      data-inbox-project={entry.key}
      className={cn(
        "relative rounded-lg border border-border transition-colors",
        shown ? "bg-accent" : "bg-card hover:bg-accent/50",
      )}
      onFocus={onFocus}
    >
      <button
        type="button"
        data-inbox-row
        data-inbox-key={entry.key}
        aria-label={drawn ? undefined : name}
        aria-current={shown || undefined}
        onClick={open}
        className="flex min-h-16 w-full min-w-0 cursor-pointer items-center gap-3 p-3 text-left outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-1 focus-visible:after:ring-ring focus-visible:after:ring-inset"
      >
        {drawn ? <ProjectCardLines entry={entry} name={name} /> : null}
      </button>
      {drawn ? <ProjectChips entry={entry} panelRef={props.panelRef} onOpen={open} /> : null}
    </div>
  );
}

function ProjectCardLines(props: { readonly entry: InboxProjectEntry; readonly name: string }) {
  const gt = useGT();
  const { project } = props.entry;
  const { plan } = project;
  const hit = projectSearchHit(project, useInboxRowsQuery());
  const states = projectMilestones(plan).map((step) => step.state);
  const line = hit?.kind === "milestone" ? hit.title : plainBoardText(plan.next);
  const LineIcon = hit?.kind === "milestone" ? MilestoneIcon : ArrowRightIcon;
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2 @max-md/inbox:flex-col @max-md/inbox:items-start @max-md/inbox:gap-0.5">
          <span className="min-w-0 max-w-full truncate font-medium text-sm">
            <SearchHighlight text={props.name} />
          </span>
          <span className="flex min-w-0 max-w-1/2 shrink-0 @max-md/inbox:max-w-full">
            <ProjectPill plan={plan} />
          </span>
        </span>
        {line === "" ? null : (
          <span
            data-project-line={hit?.kind ?? "next"}
            className="mt-0.5 flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs"
          >
            <LineIcon aria-hidden className="size-3 shrink-0 opacity-60" />
            <span className="sr-only">
              {hit?.kind === "milestone"
                ? gt({ context: "before a project milestone a search matched" })`Milestone:`
                : gt({ context: "a project's next step, before it" })`Next:`}{" "}
            </span>
            <span className="truncate">
              <SearchHighlight text={line} />
            </span>
          </span>
        )}
      </span>
      {/* First to the eye, after the name for a screen reader. */}
      <ProjectRing states={states} className="order-first size-10" />
      <span className="flex shrink-0 flex-col items-end gap-0.5">
        <ProjectDueDate due={plan.due} />
        {states.length === 0 ? null : (
          <span aria-hidden className="text-muted-foreground text-xs tabular-nums">
            {gt({ context: "how many of a project's milestones are done" })`${{
              done: states.filter((state) => state === "done").length,
            }} of ${{ count: states.length }}`}
          </span>
        )}
      </span>
    </>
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
}

const isProjectWidget = (widget: InboxWidget): widget is ProjectWidget => widget.kind === "project";

/** The Space's sidebar widgets: up to 4 projects (pickProjectWidgets). */
export function inboxWidgets(projects: ReadonlyArray<InboxProjectEntry>): InboxWidget[] {
  return pickProjectWidgets(projects).map((entry): ProjectWidget => ({
    kind: "project",
    key: `project:${entry.key}`,
    entry,
  }));
}

/** The slot under Projects in the sidebar, one widget per row. */
export function InboxWidgetSlot(props: {
  widgets: ReadonlyArray<InboxWidget>;
  /** The project the main panel shows, whose row is the selected one. */
  openKey: string | null;
}) {
  const gt = useGT();
  // A kind this build doesn't draw yet shows nothing, rather than an empty frame.
  const shown = props.widgets.filter(isProjectWidget);
  if (shown.length === 0) return null;
  return (
    <ForkSidebarMenu aria-label={gt`Widgets`} className="mt-1">
      {shown.map((widget) => (
        <SidebarMenuItem key={widget.key}>
          <ProjectWidgetRow entry={widget.entry} open={widget.entry.key === props.openKey} />
        </SidebarMenuItem>
      ))}
    </ForkSidebarMenu>
  );
}

/**
 * A project under Projects, in its rows' columns: its ring where they have an icon, then its name
 * and due date. Its status line (projectWidgetLine) is in its tooltip.
 */
function ProjectWidgetRow(props: { entry: InboxProjectEntry; open: boolean }) {
  const gt = useGT();
  const openProject = useOpenInboxProject();
  const { isMobile, setOpenMobile } = useSidebar();
  const { entry } = props;
  const { plan } = entry.project;
  const run = entry.runs[0]?.run ?? null;
  const line = projectWidgetLine(plan, run?.title ?? null, nowMs(useNowMinute()));
  const name = useProjectName(entry);
  const health = useProjectHealth(plan);
  const healthLabels = useHealthLabels();
  const due = useDueDate(plan.due);
  const [filter, setFilter] = useInboxFilter(useActiveSpaceViewKey());
  const open = () => {
    // The list beside it shows its card, through a search or desk pick that would hide it.
    const searchKey = inboxSearchKey(readActiveSpaceViewKey(), "projects");
    const query = useInboxUiStore.getState().searches[searchKey];
    if (query !== undefined && !inboxProjectMatches(entry, query)) {
      setInboxSearch(searchKey, null);
    }
    if (filter.desk !== null && filter.desk !== entry.project.desk.slug) {
      setFilter({ ...filter, desk: null });
    }
    if (isMobile) setOpenMobile(false);
    void openProject(entry.key);
  };
  // "Waiting on …" already says it waits.
  const word = line?.kind === "waiting" && health === "waiting" ? null : healthLabels[health];
  const status =
    line === null
      ? null
      : line.kind === "waiting"
        ? gt({
            context: "who a project waits on, and for how long",
          })`Waiting on ${{ name: line.on }} · ${{ time: line.elapsed }}`
        : plainBoardText(line.text);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <SidebarMenuButton
            isActive={props.open}
            data-project-widget={entry.key}
            data-project-health={health}
            aria-current={props.open ? "page" : undefined}
            onClick={open}
          />
        }
      >
        <span className={cn("min-w-0 flex-1 truncate", FORK_SIDEBAR_TEXT)}>{name}</span>
        {/* First to the eye, after the name for a screen reader. */}
        <ProjectRing
          small
          states={projectMilestones(plan).map((step) => step.state)}
          className={cn("order-first", FORK_SIDEBAR_ICON)}
        />
        <span className="sr-only">
          {word}
          {status === null ? null : <span data-project-line={line?.kind}> {status}</span>}
        </span>
        {run === null || line?.kind !== "run" ? null : <RunDot state={run.state} />}
        {due === null ? null : (
          <span
            data-project-due
            className={cn(
              "shrink-0 whitespace-nowrap font-normal text-2xs tabular-nums",
              health === "overdue" ? "text-destructive-foreground" : FORK_SIDEBAR_TEXT,
            )}
          >
            <span className="sr-only">
              {gt({ context: "a project's due date" })`Due ${{ date: due }}`}
            </span>
            <span aria-hidden>{due}</span>
          </span>
        )}
      </TooltipTrigger>
      <TooltipPopup side="right">
        <span className="flex max-w-64 flex-col gap-0.5">
          <span>{name}</span>
          <span className="text-muted-foreground">
            {[word, status].filter((part) => part !== null).join(" · ")}
          </span>
        </span>
      </TooltipPopup>
    </Tooltip>
  );
}
