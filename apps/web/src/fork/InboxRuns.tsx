import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon, MessageSquareTextIcon, RefreshCwIcon } from "lucide-react";
import { useRef, useState, type ReactNode, type RefObject } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import type { BoardRun, BoardRunState, BoardRunStep } from "./boardData";
import type { InboxRunningEntry } from "./inbox.logic";
import { InboxSequenceSteps, useInboxSequenceKeys, useOpenClosedAsk } from "./InboxClosedAsk";
import {
  LIST_ITEMS_SHOWN,
  RUN_EVENTS_SHOWN,
  runCurrentStep,
  runOwnerRef,
  runStepEvents,
  runStepRows,
  summaryItems,
  type InboxEndedRunEntry,
  type InboxEndedRunStatus,
  type InboxRunEntry,
} from "./inboxRuns.logic";
import { SearchHighlight } from "./inboxSearch";
import { Age } from "./InboxSidebar";
import { countSplitOpen } from "./inboxUiStore";
import { INBOX_PATH, inboxTabSearch } from "./inboxView";
import { heldThreadShell, useOpenInboxEntry, useOpenThread } from "./useInbox";

/** Opens a run's job view in the main panel, or Running's list with none. */
export function useOpenInboxRun() {
  const navigate = useNavigate();
  return (key: string | null, replace = false) => {
    if (key !== null) countSplitOpen();
    void navigate({
      to: INBOX_PATH,
      search: { ...inboxTabSearch("running"), ...(key === null ? {} : { inboxRun: key }) },
      replace,
    });
  };
}

export const STATE_DOT: Readonly<Record<BoardRunState, string>> = {
  running: "bg-success",
  slow: "bg-warning",
  stalled: "bg-destructive",
  offline: "bg-muted-foreground/50",
};

export function useRunStateLabels(): Readonly<Record<BoardRunState, string>> {
  const gt = useGT();
  return {
    running: gt({ context: "a long AI job that is running" })`Running`,
    slow: gt({ context: "a long AI job whose step runs long" })`Slow`,
    stalled: gt({ context: "a long AI job that stopped moving" })`Stalled`,
    offline: gt({ context: "a long AI job whose machine doesn't answer" })`Offline`,
  };
}

/** A run's state as a dot and its word, amber for Slow, red for Stalled, muted Offline. */
function RunState(props: { state: BoardRunState }) {
  const labels = useRunStateLabels();
  return (
    <span
      data-inbox-run-state={props.state}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 text-xs",
        props.state === "slow"
          ? "text-warning-foreground"
          : props.state === "stalled"
            ? "text-destructive-foreground"
            : "text-muted-foreground",
      )}
    >
      <span aria-hidden className={cn("size-1.5 rounded-full", STATE_DOT[props.state])} />
      {labels[props.state]}
    </span>
  );
}

const SEGMENT: Readonly<Record<BoardRunStep["status"], string>> = {
  done: "bg-success/70",
  running: "bg-primary",
  failed: "bg-destructive",
  stopped: "bg-muted-foreground",
  pending: "bg-muted-foreground/20",
};

/** One segment per step: done, current, pending, with failed and stopped steps their own. */
function RunStepBar(props: { run: BoardRun }) {
  const gt = useGT();
  const { steps } = props.run;
  if (steps.length === 0) return null;
  const current = runCurrentStep(props.run);
  const position = (current ?? steps.filter((step) => step.status === "done").length - 1) + 1;
  return (
    <span
      role="img"
      aria-label={gt`Step ${{ position: Math.max(1, position) }} of ${{ count: steps.length }}`}
      className="flex h-1 w-full gap-0.5"
    >
      {steps.map((step, index) => (
        <span
          // oxlint-disable-next-line react/no-array-index-key -- a run's steps are its own fixed list
          key={index}
          data-run-step={step.status}
          className={cn(
            "h-full flex-1 rounded-full",
            SEGMENT[index === current && step.status === "pending" ? "running" : step.status],
          )}
        />
      ))}
    </span>
  );
}

/** The note a run's card and view lead with, amber, red while it's stalled. */
function RunNote(props: { run: BoardRun }) {
  if (props.run.note === null) return null;
  return (
    <span
      data-inbox-run-note
      className={cn(
        "rounded-md px-2 py-1 text-xs",
        props.run.state === "stalled"
          ? "bg-destructive/8 text-destructive-foreground"
          : "bg-warning-surface text-warning-foreground",
      )}
    >
      {props.run.note}
    </span>
  );
}

/**
 * A Running card for an open run: its title and project, state, step bar, the step it's on, its
 * last event and how long ago, and its note as an alert strip. It opens the job view.
 */
export function InboxRunCard(props: {
  entry: InboxRunEntry;
  /** The Split layout has it open beside the list. */
  shown: boolean;
  onOpen: () => void;
}) {
  const gt = useGT();
  const { run } = props.entry;
  const current = runCurrentStep(run);
  const step = current === null ? null : (run.steps[current] ?? null);
  const detail = [
    step === null
      ? null
      : gt`Step ${{ position: current! + 1 }} of ${{ count: run.steps.length }}: ${{ step: step.name }}`,
    run.lastEvent?.text ?? null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  return (
    <div role="listitem" className="flex">
      <button
        type="button"
        data-inbox-row
        data-inbox-key={props.entry.key}
        data-inbox-run={run.state}
        aria-current={props.shown || undefined}
        onClick={props.onOpen}
        className="flex w-full min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent not-focus-visible:aria-[current=true]:bg-primary/8"
      >
        <span className="flex w-full min-w-0 items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-sm">
            <span className="font-medium">
              <SearchHighlight text={run.title} />
            </span>
            {props.entry.project === "" ? null : (
              <span className="text-muted-foreground"> · {props.entry.project}</span>
            )}
          </span>
          <RunState state={run.state} />
          <span className="w-14 shrink-0 whitespace-nowrap text-right text-muted-foreground text-xs tabular-nums">
            {props.entry.at === null ? null : <Age at={props.entry.at} />}
          </span>
        </span>
        <RunStepBar run={run} />
        {detail === "" ? null : (
          <span className="truncate text-muted-foreground text-xs">
            <SearchHighlight text={detail} />
          </span>
        )}
        <RunNote run={run} />
      </button>
    </div>
  );
}

/** How a run in Recently closed ended. */
export function EndedRunLabel(props: { status: InboxEndedRunStatus }) {
  const gt = useGT();
  const label = {
    ended: gt({ context: "a long AI job that left the Running feed" })`Ended`,
    done: gt({ context: "a long AI job that finished" })`Done`,
    failed: gt({ context: "a long AI job that failed" })`Failed`,
    stopped: gt({ context: "a long AI job that was stopped" })`Stopped`,
  }[props.status];
  return (
    <span data-inbox-ended-run={props.status} className="text-muted-foreground">
      {label}
    </span>
  );
}

function OwnerThreadButton(props: {
  owner: { readonly environmentId: string; readonly threadId: string } | null;
}) {
  const gt = useGT();
  const openThread = useOpenThread();
  const { owner } = props;
  return (
    <Button
      size="xs"
      variant="outline"
      disabled={owner === null}
      onClick={() => {
        if (owner !== null) void openThread(owner);
      }}
    >
      <MessageSquareTextIcon />
      {gt`Open owner thread`}
    </Button>
  );
}

/** A panel's one line and its way back, while it has no job or project to show. */
export function InboxPanelNotice({
  ref,
  text,
  children,
}: {
  ref: RefObject<HTMLDivElement | null>;
  text: string;
  children?: ReactNode;
}) {
  return (
    <div ref={ref} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto px-4 outline-none">
      <div className="chat-content-lane flex flex-col items-start gap-2 py-4">
        <p className="text-muted-foreground text-sm">{text}</p>
        {children === undefined ? null : (
          <div className="flex flex-wrap items-center gap-1">{children}</div>
        )}
      </div>
    </div>
  );
}

/**
 * A run's job view; ↑↓ step through Running's list, jobs and asks, Escape goes back to it. A job
 * a full read of its desk no longer lists shows what was last seen of it; one whose desk can't
 * be read says so, with Try again, and keeps its place.
 */
export function InboxRunPanel(props: {
  readonly entry: InboxRunEntry | null;
  readonly ended: InboxEndedRunEntry | null;
  readonly sequence: ReadonlyArray<InboxRunningEntry>;
  /** Whether a full read of the job's desk lists it (boardRunState). */
  readonly state: "open" | "gone" | "unknown";
  readonly pending: boolean;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const { entry, sequence } = props;
  const openRun = useOpenInboxRun();
  const openEntry = useOpenInboxEntry();
  const ref = useRef<HTMLDivElement>(null);
  const open = (next: InboxRunningEntry) =>
    next.kind === "run" ? openRun(next.key, true) : void openEntry(next, "running");
  const { index, step } = useInboxSequenceKeys({
    tab: "running",
    entryKey: entry?.key ?? null,
    sequence,
    open,
    back: () => openRun(null),
    ref,
  });
  const backButton = (
    <Button size="xs" variant="outline" onClick={() => openRun(null)}>
      <ArrowLeftIcon />
      {gt`Back to Running`}
    </Button>
  );

  if (entry === null) {
    if (props.state === "gone") {
      return props.ended === null ? (
        <InboxPanelNotice ref={ref} text={gt`This job is no longer running.`}>
          {backButton}
        </InboxPanelNotice>
      ) : (
        <EndedRunArticle ref={ref} entry={props.ended} controls={backButton} />
      );
    }
    if (props.pending) return <InboxPanelNotice ref={ref} text={gt`Loading the board…`} />;
    return (
      <InboxPanelNotice ref={ref} text={gt`Couldn't read this job's board.`}>
        <Button size="xs" variant="outline" onClick={props.onRetry}>
          <RefreshCwIcon />
          {gt`Try again`}
        </Button>
        {backButton}
      </InboxPanelNotice>
    );
  }
  const { run } = entry;
  const position = index + 1;
  return (
    <div ref={ref} className="min-h-0 flex-1 overflow-y-auto px-4">
      <article
        data-inbox-run-view
        tabIndex={-1}
        aria-label={gt`Job`}
        className="chat-content-lane flex flex-col gap-3 py-4 outline-none"
      >
        <header className="flex min-w-0 flex-col gap-1">
          <h2 className="font-semibold text-base leading-snug">{run.title}</h2>
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-muted-foreground text-xs">
            <RunState state={run.state} />
            {run.stateSince === null ? null : (
              <>
                <span aria-hidden>·</span>
                <span>
                  <Age at={run.stateSince} />
                </span>
              </>
            )}
            {run.host === null ? null : (
              <>
                <span aria-hidden>·</span>
                <span>{gt({
                  context: "the machine a job runs on",
                })`on ${{ host: run.host }}`}</span>
              </>
            )}
            {entry.project === "" ? null : (
              <>
                <span aria-hidden>·</span>
                <span className="truncate">{entry.project}</span>
              </>
            )}
          </div>
        </header>
        <div className="flex flex-wrap items-center gap-1">
          <OwnerThreadButton owner={runOwnerRef(run, heldThreadShell)} />
          <InboxSequenceSteps
            index={index}
            step={step}
            open={open}
            positionLabel={gt({ context: "an open job's place in its list" })`${{ position }} of ${{
              count: sequence.length,
            }}`}
            previousLabel={gt`Previous job`}
            nextLabel={gt`Next job`}
          />
        </div>
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-xs/5">
          <RunNote run={run} />
          {run.goal === null ? null : <p className="text-sm leading-relaxed">{run.goal}</p>}
          <RunStepBar run={run} />
          {/* Keyed so a step to another run starts with its earlier events folded. */}
          <RunSteps key={entry.key} run={run} />
        </div>
      </article>
    </div>
  );
}

/**
 * A job that ended, read-only: how it ended and when, its owner thread, and its steps as this
 * device last saw them, which may still read as running.
 */
function EndedRunArticle({
  ref,
  entry,
  controls,
}: {
  ref: RefObject<HTMLDivElement | null>;
  entry: InboxEndedRunEntry;
  controls: ReactNode;
}) {
  const gt = useGT();
  return (
    <div ref={ref} className="min-h-0 flex-1 overflow-y-auto px-4">
      <article
        data-inbox-ended-run-view
        tabIndex={-1}
        aria-label={gt`Job`}
        className="chat-content-lane flex flex-col gap-3 py-4 outline-none"
      >
        <header className="flex min-w-0 flex-col gap-1">
          <h2 className="font-semibold text-base leading-snug">{entry.title}</h2>
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-muted-foreground text-xs">
            <EndedRunLabel status={entry.status} />
            <span aria-hidden>·</span>
            <span>
              <Age at={entry.at} />
            </span>
            <span aria-hidden>·</span>
            <span className="truncate">
              {gt({
                context: "inbox item header, followed by the name of the bot desk it came from",
              })`from ${{ desk: entry.desk.name }}`}
            </span>
          </div>
        </header>
        <div className="flex flex-wrap items-center gap-1">
          <OwnerThreadButton owner={entry.thread} />
          {controls}
        </div>
        {entry.steps.length === 0 ? null : (
          <section
            aria-label={gt`Last seen steps`}
            className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3 shadow-xs/5"
          >
            <h3 className="font-medium text-2xs text-muted-foreground uppercase tracking-wide">
              {gt({ context: "a closed job's steps as this device last saw them" })`Last seen`}
            </h3>
            <ol className="flex flex-col gap-2">
              {entry.steps.map((step, index) => (
                <li
                  // oxlint-disable-next-line react/no-array-index-key -- a run's steps are its own fixed list
                  key={index}
                  data-run-step-row={step.status}
                  className="flex min-w-0 gap-2 text-sm"
                >
                  <span
                    aria-hidden
                    className={cn("mt-1.5 size-2 shrink-0 rounded-full", STEP_MARK[step.status])}
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span
                      className={cn(
                        "min-w-0",
                        step.status === "pending" && "text-muted-foreground",
                      )}
                    >
                      {step.name}
                    </span>
                    {step.summary === null ? null : <StepSummary summary={step.summary} />}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}
      </article>
    </div>
  );
}

/** A job that ended, open from Recently closed, whose ↑↓ step through its list. */
export function InboxEndedRunPanel(props: {
  readonly entry: InboxEndedRunEntry;
  readonly sequence: ReadonlyArray<{ readonly key: string }>;
}) {
  const gt = useGT();
  const openClosed = useOpenClosedAsk();
  const ref = useRef<HTMLDivElement>(null);
  const open = (next: { readonly key: string }) => openClosed(next.key, true);
  const { index, step } = useInboxSequenceKeys({
    tab: "closed",
    entryKey: props.entry.key,
    sequence: props.sequence,
    open,
    back: () => openClosed(null),
    ref,
  });
  const position = index + 1;
  return (
    <EndedRunArticle
      ref={ref}
      entry={props.entry}
      controls={
        <InboxSequenceSteps
          index={index}
          step={step}
          open={open}
          positionLabel={gt({ context: "an open job's place in its list" })`${{ position }} of ${{
            count: props.sequence.length,
          }}`}
          previousLabel={gt`Previous`}
          nextLabel={gt`Next`}
        />
      }
    />
  );
}

const STEP_MARK: Readonly<Record<BoardRunStep["status"], string>> = {
  done: "bg-success",
  running: "bg-primary",
  failed: "bg-destructive",
  stopped: "bg-muted-foreground",
  pending: "border border-muted-foreground/40",
};

function RunSteps(props: { run: BoardRun }) {
  const gt = useGT();
  const { run } = props;
  const current = runCurrentStep(run);
  const [earlierShown, setEarlierShown] = useState(false);
  return (
    <ol aria-label={gt`Steps`} className="flex flex-col gap-2 border-border border-t pt-3">
      {runStepRows(run).map((row) => {
        if (row.kind === "rounds") {
          const last = row.steps.at(-1)!;
          return (
            <li key={`rounds-${row.from}`} data-run-rounds className="flex min-w-0 gap-2 text-sm">
              <span
                aria-hidden
                className={cn("mt-1.5 size-2 shrink-0 rounded-full", STEP_MARK.done)}
              />
              <span className="min-w-0 flex-1">
                <span className="font-medium">
                  {row.from === row.to
                    ? gt({ context: "a job's earlier review round folded into one row" })`Round ${{
                        round: row.from,
                      }}`
                    : gt({
                        context: "a job's earlier review rounds folded into one row",
                      })`Rounds ${{
                        from: row.from,
                      }}–${{ to: row.to }}`}
                </span>
                <span className="text-muted-foreground">
                  {" · "}
                  {gt`${{ count: row.steps.length }} steps done`}
                  {last.summary === null ? null : ` · ${last.summary}`}
                </span>
              </span>
            </li>
          );
        }
        const { step, index } = row;
        const isCurrent = index === current;
        return (
          <li
            key={index}
            data-run-step-row={isCurrent ? "current" : step.status}
            className="flex min-w-0 gap-2 text-sm"
          >
            <span
              aria-hidden
              className={cn(
                "mt-1.5 size-2 shrink-0 rounded-full",
                STEP_MARK[isCurrent ? "running" : step.status],
              )}
            />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span
                className={cn(
                  "min-w-0",
                  step.status === "pending" && !isCurrent && "text-muted-foreground",
                )}
              >
                <span className={cn(isCurrent && "font-medium")}>{step.name}</span>
                {step.status === "failed" || step.status === "stopped" ? (
                  <span
                    className={cn(
                      "text-xs",
                      step.status === "failed"
                        ? "text-destructive-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    {" · "}
                    {step.status === "failed"
                      ? gt({ context: "a job step that failed" })`Failed`
                      : gt({ context: "a job step that was stopped" })`Stopped`}
                  </span>
                ) : null}
                {isCurrent && step.startedAt !== null ? (
                  <span className="text-muted-foreground text-xs">
                    {" · "}
                    {gt({
                      context: "when a job step started, before a relative time",
                    })`started`}{" "}
                    <Age at={step.startedAt} />
                  </span>
                ) : null}
              </span>
              {!isCurrent && step.summary !== null ? <StepSummary summary={step.summary} /> : null}
              {isCurrent ? (
                <StepEvents
                  run={run}
                  step={step}
                  earlierShown={earlierShown}
                  onShowEarlier={() => setEarlierShown(true)}
                />
              ) : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** A done step's summary in one line, or a list's first 5 items with "N more". */
function StepSummary(props: { summary: string }) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  const items = summaryItems(props.summary);
  if (items === null) {
    return <span className="truncate text-muted-foreground text-xs">{props.summary}</span>;
  }
  const shown = all ? items : items.slice(0, LIST_ITEMS_SHOWN);
  const more = items.length - shown.length;
  return (
    <span className="flex flex-col gap-0.5 text-muted-foreground text-xs">
      <ul data-run-summary-items className="flex flex-col gap-0.5">
        {shown.map((item, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- a summary's items repeat freely
          <li key={index} className="truncate">
            {item}
          </li>
        ))}
      </ul>
      {more === 0 ? null : (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="self-start text-xs underline-offset-2 hover:underline"
        >
          {gt`${{ count: more }} more`}
        </button>
      )}
    </span>
  );
}

function StepEvents(props: {
  run: BoardRun;
  step: BoardRunStep;
  earlierShown: boolean;
  onShowEarlier: () => void;
}) {
  const gt = useGT();
  const events = runStepEvents(props.run, props.step);
  if (events.length === 0) return null;
  const earlier = props.earlierShown ? 0 : Math.max(0, events.length - RUN_EVENTS_SHOWN);
  return (
    <span className="flex flex-col gap-0.5">
      {earlier === 0 ? null : (
        <button
          type="button"
          onClick={props.onShowEarlier}
          className="self-start text-muted-foreground text-xs underline-offset-2 hover:underline"
        >
          {gt`Show ${{ count: earlier }} earlier`}
        </button>
      )}
      <ul data-run-events className="flex flex-col gap-0.5">
        {events.slice(earlier).map((event) => (
          <li key={`${event.at}-${event.text}`} className="flex min-w-0 gap-2 text-xs">
            <span className="min-w-0 flex-1 truncate">{event.text}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">
              <Age at={event.at} />
            </span>
          </li>
        ))}
      </ul>
    </span>
  );
}
