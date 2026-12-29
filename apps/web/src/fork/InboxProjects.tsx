import { useNavigate } from "@tanstack/react-router";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import {
  ArrowRightIcon,
  CalendarIcon,
  EyeIcon,
  EyeOffIcon,
  MessageCircleQuestionMarkIcon,
  MilestoneIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";

import { plainBoardText } from "./board.logic";
import type { BoardProjectPlan, BoardRunState } from "./boardData";
import {
  projectMilestones,
  projectPill,
  projectSearchHit,
  waitedFor,
  type ProjectHealth,
  type ProjectPullRequest,
} from "./homeProjects.logic";
import { useHiddenProjects } from "./hiddenProjects";
import type { InboxProjectEntry } from "./inbox.logic";
import { useInboxRequestLabels } from "./InboxRequestBar";
import { STATE_DOT, useOpenInboxRun, useRunStateLabels } from "./InboxRuns";
import { SearchHighlight, useInboxRowsQuery } from "./inboxSearch";
import { inboxThreadTitle } from "./InboxSidebar";
import { countSplitOpen } from "./inboxUiStore";
import { INBOX_PATH, inboxTabSearch } from "./inboxView";
import { useInboxRowDrawn } from "./inboxRowDrawing";
import { systemTimeZone } from "./inboxZero.logic";
import { ProjectRing } from "./ProjectRing";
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
      <span className={cn("size-1.75 rounded-full", STATE_DOT[props.state])} />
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
        "group/project relative rounded-lg border border-border transition-colors",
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
      {drawn ? (
        <span className="pointer-events-none absolute top-1.5 right-1.5 flex rounded-md bg-card opacity-0 group-hover/project:pointer-events-auto group-hover/project:opacity-100 has-focus-visible:pointer-events-auto has-focus-visible:opacity-100 any-pointer-coarse:hidden">
          <ProjectHideButton projectKey={entry.key} name={name} />
        </span>
      ) : null}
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

/** Puts a project away on this device, under Projects' Hidden group, or brings it back. */
export function ProjectHideButton(props: { readonly projectKey: string; readonly name: string }) {
  const gt = useGT();
  const { hidden, setHidden } = useHiddenProjects();
  const isHidden = hidden.has(props.projectKey);
  const { name } = props;
  const label = isHidden
    ? gt({ context: "brings a hidden project back" })`Show ${{ project: name }}`
    : gt({ context: "puts a project out of the way" })`Hide ${{ project: name }}`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            data-project-hide
            size="icon-xs"
            variant="ghost-muted"
            aria-label={label}
            onClick={() => setHidden(props.projectKey, !isHidden)}
          />
        }
      >
        {isHidden ? <EyeIcon /> : <EyeOffIcon />}
      </TooltipTrigger>
      <TooltipPopup side="bottom">{label}</TooltipPopup>
    </Tooltip>
  );
}
