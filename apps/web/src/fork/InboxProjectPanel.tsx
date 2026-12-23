import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useRef, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";

import { plainBoardText } from "./board.logic";
import type { BoardChunkState, BoardProjectChunk, BoardProjectWaiting } from "./boardData";
import { projectMilestones, waitedFor } from "./homeProjects.logic";
import type { InboxProjectEntry } from "./inbox.logic";
import { InboxSequenceSteps, useInboxSequenceKeys } from "./InboxClosedAsk";
import { InboxDetailToolbar, InboxDetailView, InboxOpenThreadButton } from "./InboxDetailToolbar";
import {
  nowMs,
  ProjectDueDate,
  ProjectPill,
  useOpenInboxProject,
  useProjectLinks,
  useProjectName,
} from "./InboxProjects";
import { InboxPanelNotice } from "./InboxRuns";
import { systemTimeZone } from "./inboxZero.logic";
import { ProjectRing } from "./ProjectRing";
import { useOpenThread } from "./useInbox";

const SECTION_TITLE = "font-semibold text-xs";
const LINK_ROW =
  "flex min-w-0 cursor-pointer items-center gap-2.5 border-border border-t py-2 text-left text-sm outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent";

// Its keys act from the main column, and a sidebar widget that opened it would keep focus.
const focusOnOpen = (view: HTMLElement | null) => view?.focus({ preventScroll: true });

/**
 * A project open from Projects: its ring, name and desk, its pill, due date and thread, what's
 * next, its milestones, what it waits on, and what its lineage has open. ↑↓ step through Projects,
 * Escape goes back to it.
 */
export function InboxProjectPanel(props: {
  readonly entry: InboxProjectEntry | null;
  /** Projects' cards top to bottom, which its steps follow. */
  readonly sequence: ReadonlyArray<{ readonly key: string }>;
  /** The right panel its pull requests open in. */
  readonly panelRef: ScopedThreadRef | null;
  /** Its Board may still list it: a read hasn't answered, or failed. */
  readonly unknown: boolean;
  readonly pending: boolean;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const { entry, sequence } = props;
  const openProject = useOpenInboxProject();
  const openThread = useOpenThread();
  const ref = useRef<HTMLDivElement>(null);
  const name = useProjectName(entry);
  const links = useProjectLinks(entry, props.panelRef);
  const open = (next: { readonly key: string }) => void openProject(next.key, true);
  const { index, step } = useInboxSequenceKeys({
    tab: "projects",
    entryKey: entry?.key ?? null,
    sequence,
    open,
    back: () => void openProject(null),
    ref,
  });

  if (entry === null) {
    if (props.pending) return <InboxPanelNotice ref={ref} text={gt`Loading the board…`} />;
    return (
      <InboxPanelNotice
        ref={ref}
        text={
          props.unknown
            ? gt`Couldn't read this project's board.`
            : gt`This project is no longer listed here.`
        }
      >
        {props.unknown ? (
          <Button size="xs" variant="outline" onClick={props.onRetry}>
            <RefreshCwIcon />
            {gt`Try again`}
          </Button>
        ) : null}
        <Button size="xs" variant="outline" onClick={() => void openProject(null)}>
          <ArrowLeftIcon />
          {gt`Back to Projects`}
        </Button>
      </InboxPanelNotice>
    );
  }
  const { plan, thread, desk } = entry.project;
  const milestones = projectMilestones(plan);
  const position = index + 1;
  return (
    <InboxDetailView
      ref={ref}
      toolbar={
        <InboxDetailToolbar
          tab="projects"
          onBack={() => void openProject(null)}
          steps={
            <InboxSequenceSteps
              index={index}
              step={step}
              open={open}
              positionLabel={gt({
                context: "an open project's place in its list",
              })`${{ position }} of ${{ count: sequence.length }}`}
              previousLabel={gt`Previous project`}
              nextLabel={gt`Next project`}
            />
          }
        >
          <InboxOpenThreadButton onOpen={thread === null ? null : () => void openThread(thread)} />
        </InboxDetailToolbar>
      }
    >
      <article
        ref={focusOnOpen}
        data-inbox-project-view
        tabIndex={-1}
        aria-label={gt`Project`}
        className="chat-content-lane flex flex-col py-4 outline-none"
      >
        <header className="flex min-w-0 items-center gap-3.5">
          <ProjectRing states={milestones.map((entry) => entry.state)} className="size-12" />
          <div className="min-w-0 flex-1">
            <h2 className="wrap-anywhere font-semibold text-base leading-snug tracking-tight">
              {name}
            </h2>
            <p className="truncate text-muted-foreground text-xs">{desk.name}</p>
          </div>
        </header>
        <div className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="flex min-w-0 max-w-full">
            <ProjectPill plan={plan} />
          </span>
          <ProjectDueDate due={plan.due} />
        </div>
        {plan.next === "" ? null : (
          <section
            aria-label={gt({ context: "a project's next step" })`Next`}
            className="mt-4 rounded-lg bg-primary/10 px-3.25 py-2.75"
          >
            <h3 className="font-medium text-2xs text-muted-foreground">
              {gt({ context: "a project's next step" })`Next`}
            </h3>
            <p className="mt-0.5 wrap-anywhere text-sm leading-relaxed">
              {plainBoardText(plan.next)}
            </p>
          </section>
        )}
        {milestones.length === 0 ? null : (
          <Milestones key={entry.key} milestones={milestones} checkpoints={plan.chunks === null} />
        )}
        {plan.waiting === null ? null : <Waiting waiting={plan.waiting} />}
        {links.length === 0 && plan.linear === null ? null : (
          <section aria-labelledby="project-linked" className="mt-5.5 flex flex-col">
            <h3 id="project-linked" className={cn(SECTION_TITLE, "pb-1.5")}>
              {gt({ context: "the jobs, asks and pull requests of a project" })`Linked`}
            </h3>
            {links.map((link) => (
              <button
                key={link.key}
                type="button"
                {...{ [`data-project-${link.kind}`]: link.id }}
                onClick={link.open}
                className={LINK_ROW}
              >
                {link.mark}
                <span className="min-w-0 flex-1 truncate">{link.title}</span>
                <span className="shrink-0 text-muted-foreground text-xs">{link.note}</span>
              </button>
            ))}
            {plan.linear === null ? null : (
              <a
                href={plan.linear}
                target="_blank"
                rel="noreferrer"
                data-project-linear
                className={LINK_ROW}
              >
                <ExternalLinkIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{gt`Linear project`}</span>
              </a>
            )}
          </section>
        )}
      </article>
    </InboxDetailView>
  );
}

function useCheckpointLabels(): Readonly<Record<string, string>> {
  const gt = useGT();
  return {
    scope: gt`Scope`,
    build: gt`Build`,
    qa: gt`QA`,
    rollout: gt`Full production rollout`,
    analytics: gt`Analytics verified`,
  };
}

/** A project's milestones in order, open ones with their notes; finished ones fold to "10 done". */
function Milestones(props: {
  readonly milestones: ReadonlyArray<BoardProjectChunk>;
  /** They are checkpoints, titled by id, not chunks. */
  readonly checkpoints: boolean;
}) {
  const gt = useGT();
  const labels = useCheckpointLabels();
  const { milestones } = props;
  const row = (step: BoardProjectChunk, index: number) => (
    <Milestone
      key={index}
      step={step}
      title={props.checkpoints ? (labels[step.title] ?? step.title) : step.title}
    />
  );
  const done = milestones.filter((step) => step.state === "done");
  const open = milestones.filter((step) => step.state !== "done");
  return (
    <section aria-label={gt`Milestones`} className="mt-5.5">
      <h3 className={SECTION_TITLE}>
        {gt`Milestones`}{" "}
        <span className="ms-1 font-normal text-muted-foreground tabular-nums">
          {gt({ context: "how many of a project's milestones are done" })`${{
            done: done.length,
          }} of ${{ count: milestones.length }}`}
        </span>
      </h3>
      {open.length === 0 ? null : <ol className="mt-2.5 flex flex-col">{open.map(row)}</ol>}
      {done.length === 0 ? null : (
        <details className="group/done mt-3">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-2.75 rounded-md pe-1 text-muted-foreground text-xs outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
            <MilestoneMark state="done" />
            <span className="tabular-nums">
              {gt({ context: "a project's finished milestones, folded" })`${{
                count: done.length,
              }} done`}
            </span>
            <ChevronRightIcon
              aria-hidden
              className="size-3.5 group-open/done:rotate-90 motion-safe:transition-transform"
            />
          </summary>
          <ol className="mt-2.5 flex flex-col">{done.map(row)}</ol>
        </details>
      )}
    </section>
  );
}

function Milestone(props: { readonly step: BoardProjectChunk; readonly title: string }) {
  const gt = useGT();
  const { state, note } = props.step;
  const stateLabel = {
    done: gt({ context: "a project chunk that is finished" })`Done`,
    active: gt({ context: "a project chunk being worked on" })`Active`,
    waiting: gt({ context: "a project chunk waiting on someone" })`Waiting`,
    todo: gt({ context: "a project chunk not started" })`To do`,
  }[state];
  return (
    <li
      data-chunk={state}
      className="relative flex min-w-0 gap-2.75 pb-3.25 text-sm leading-5 before:absolute before:start-2 before:top-5.5 before:-bottom-0.5 before:w-px before:bg-border last:pb-0 last:before:hidden"
    >
      <span className="pt-0.5">
        <MilestoneMark state={state} />
      </span>
      <div className="min-w-0 flex-1">
        <span
          className={cn(
            "wrap-anywhere",
            state === "active" || state === "waiting" ? "font-medium" : "text-muted-foreground",
          )}
        >
          {props.title}
        </span>
        <span className="sr-only"> · {stateLabel}</span>
        {note === "" ? null : (
          <p className="mt-px wrap-anywhere text-muted-foreground text-xs">{note}</p>
        )}
      </div>
    </li>
  );
}

const MARK: Readonly<Record<BoardChunkState, string>> = {
  done: "bg-success/18 text-success",
  active: "border-2 border-primary",
  waiting: "border-2 border-warning",
  todo: "border-2 border-foreground/20",
};

function MilestoneMark(props: { readonly state: BoardChunkState }) {
  const { state } = props;
  const inner: ReactNode =
    state === "done" ? (
      <CheckIcon strokeWidth={3} className="size-2.5" />
    ) : state === "todo" ? null : (
      <span
        className={cn("size-1.5 rounded-full", state === "active" ? "bg-primary" : "bg-warning")}
      />
    );
  return (
    <span
      aria-hidden
      className={cn("grid size-4 shrink-0 place-items-center rounded-full", MARK[state])}
    >
      {inner}
    </span>
  );
}

function Waiting(props: { readonly waiting: BoardProjectWaiting }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const now = nowMs(useNowMinute());
  const { waiting } = props;
  const date = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: systemTimeZone(),
  }).format(Date.parse(waiting.since));
  return (
    <section aria-label={gt`Waiting on`} className="mt-5.5" data-project-waiting>
      <h3 className={SECTION_TITLE}>
        {gt({ context: "before the name of who a project waits on" })`Waiting on`}
      </h3>
      <p className="mt-2 flex min-w-0 items-baseline gap-3 text-sm">
        <span className="min-w-0 flex-1 wrap-anywhere">{waiting.on}</span>
        <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
          {gt({ context: "when a project started waiting, and how long ago" })`since ${{
            date,
          }} · ${{ elapsed: waitedFor(waiting, now) }}`}
        </span>
      </p>
    </section>
  );
}
