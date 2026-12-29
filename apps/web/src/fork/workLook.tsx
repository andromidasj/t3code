import { part, plural, useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { resolvePullRequestState } from "~/components/pullRequest/pullRequestPresentation";
import { cn } from "~/lib/utils";

import { useInboxRequestLabels } from "./InboxRequestBar";
import { RUNNING_DOT_CLASS, RUNNING_TEXT_CLASS } from "./runningLook";
import {
  pullRequestVerdict,
  WORK_STATES,
  type PullRequestVerdict,
  type WorkPullRequest,
  type WorkState,
  type Workstream,
  type WorkThread,
} from "./workstreams.logic";

/** The color each state's word takes; the ones that ask nothing of the user stay quiet. */
export const WORK_TEXT_CLASS: Readonly<Record<WorkState, string>> = {
  needs: "text-warning-foreground",
  failed: "text-error-foreground",
  working: RUNNING_TEXT_CLASS,
  waiting: "text-muted-foreground",
  done: "text-muted-foreground",
};

const DOT_CLASS: Readonly<Record<WorkState, string>> = {
  needs: "bg-warning",
  failed: "bg-destructive",
  working: RUNNING_DOT_CLASS,
  waiting: "ring-1 ring-muted-foreground/60 ring-inset",
  done: "bg-muted-foreground/35",
};

/** A state as a dot, always beside its word. */
export function WorkDot(props: { readonly state: WorkState; readonly className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("size-1.5 shrink-0 rounded-full", DOT_CLASS[props.state], props.className)}
    />
  );
}

/** Where one thread stands, in a word or two. */
export function useWorkLabel(): (thread: WorkThread) => string {
  const gt = useGT();
  const requests = useInboxRequestLabels();
  return (thread) => {
    if (thread.request !== null) return requests[thread.request];
    switch (thread.state) {
      case "failed":
        return gt({ context: "thread status" })`Failed`;
      case "working":
        return gt({ context: "thread status" })`Working`;
      case "waiting":
        return thread.snoozed
          ? gt({ context: "thread status" })`Snoozed`
          : thread.offline
            ? gt({ context: "a thread whose machine isn't connected" })`Offline`
            : gt({ context: "a thread that waits for another thread" })`Waiting`;
      default:
        return thread.unread
          ? gt({ context: "a thread that finished with a reply not opened yet" })`New reply`
          : gt({ context: "a thread whose work is over" })`Finished`;
    }
  };
}

/** "2 need you", "1 failed": a state and how many threads are in it. */
export function useWorkCounts(): (state: WorkState, count: number) => string {
  const gt = useGT();
  return (state, count) => {
    switch (state) {
      case "needs":
        return gt`${plural({ count }, { one: part`${{ count }} needs you`, other: part`${{ count }} need you` })}`;
      case "failed":
        return gt`${{ count }} failed`;
      case "working":
        return gt`${{ count }} working`;
      case "waiting":
        return gt`${{ count }} waiting`;
      case "done":
        return gt`${{ count }} finished`;
    }
  };
}

/** An effort's line of facts: "2 need you · 1 failed · 3 working", or its own state when alone. */
export function WorkFacts(props: { readonly stream: Workstream }) {
  const label = useWorkLabel();
  const words = useWorkCounts();
  const { stream } = props;
  const { counts, crew } = stream;
  if (crew.length === 0 && stream.asks.length === 0) {
    return <span className={WORK_TEXT_CLASS[stream.state]}>{label(stream)}</span>;
  }
  const facts = WORK_STATES.flatMap((state) => {
    const count =
      state === "done" ? crew.filter((member) => member.state === "done").length : counts[state];
    return count === 0 ? [] : [{ state, text: words(state, count) }];
  });
  return facts.map(({ state, text }, index) => (
    // A narrow list keeps the room for what isn't finished.
    <span
      key={state}
      className={cn(state === "done" && facts.length > 1 && "@max-md/inbox:hidden")}
    >
      {index === 0 ? null : <span aria-hidden> · </span>}
      <span className={cn("tabular-nums", WORK_TEXT_CLASS[state])}>{text}</span>
    </span>
  ));
}

/** What a pull request waits on, in the pull request list's words. */
export function usePullRequestVerdictLabels(): Readonly<Record<PullRequestVerdict, string>> {
  const gt = useGT();
  return {
    merged: gt({ context: "pull request state" })`Merged`,
    closed: gt({ context: "pull request state" })`Closed`,
    unknown: gt({ context: "pull request state not read yet" })`Not loaded`,
    failing: gt`Checks failing`,
    conflicts: gt`Has conflicts`,
    changes: gt`Changes requested`,
    draft: gt({ context: "pull request state" })`Draft`,
    running: gt`Checks running`,
    review: gt`Review required`,
    ready: gt`Ready to merge`,
    passing: gt`Checks passing`,
    open: gt({ context: "pull request state" })`Open`,
  };
}

const VERDICT_CLASS: Partial<Readonly<Record<PullRequestVerdict, string>>> = {
  failing: "text-error-foreground",
  conflicts: "text-error-foreground",
  changes: "text-warning-foreground",
  ready: "text-success-foreground",
};

/** A pull request in a line: its state's icon, its number and what it waits on. */
export function PullRequestNote(props: {
  readonly entry: WorkPullRequest;
  /** Beside the note where its number alone would be unclear. */
  readonly children?: ReactNode;
}) {
  const messages = useMessages();
  const labels = usePullRequestVerdictLabels();
  const { link } = props.entry;
  const verdict = pullRequestVerdict(link);
  const state = resolvePullRequestState(
    { state: link.snapshot?.state ?? "open", isDraft: link.snapshot?.isDraft === true },
    messages,
  );
  return (
    <span className="flex min-w-0 items-center gap-1">
      <state.Icon aria-hidden className={cn("size-3 shrink-0", state.toneClassName)} />
      <span className="shrink-0 tabular-nums">#{link.number}</span>
      {props.children}
      <span className={cn("truncate @max-md/inbox:hidden", VERDICT_CLASS[verdict])}>
        {labels[verdict]}
      </span>
    </span>
  );
}
