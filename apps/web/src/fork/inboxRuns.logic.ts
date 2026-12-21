import { boardThreadLinkRef, type HeldThread } from "./boardAnswer.logic";
import type {
  BoardDataSnapshot,
  BoardDesk,
  BoardRun,
  BoardRunEvent,
  BoardRunState,
  BoardRunStep,
} from "./boardData";

/** One open run a desk's Board lists, as a Running card. */
export interface InboxRunEntry {
  readonly kind: "run";
  /** Its desk and run id. */
  readonly key: string;
  readonly desk: BoardDesk;
  readonly run: BoardRun;
  /** Its last event, else its last update. */
  readonly at: string | null;
}

const STATE_ORDER: Readonly<Record<BoardRunState, number>> = {
  stalled: 0,
  slow: 1,
  offline: 2,
  running: 3,
};

const time = (iso: string | null) => {
  const value = iso === null ? Number.NaN : Date.parse(iso);
  return Number.isNaN(value) ? 0 : value;
};

const inboxRunKey = (desk: Pick<BoardDesk, "slug">, runId: string) => `${desk.slug}/${runId}`;

/** The desks' open runs: stalled, slow, offline, then running, each by when it started. */
export function inboxRuns(desks: ReadonlyArray<BoardDesk>): InboxRunEntry[] {
  return desks
    .flatMap((desk) =>
      (desk.runs ?? []).map((run): InboxRunEntry => ({
        kind: "run",
        key: inboxRunKey(desk, run.id),
        desk,
        run,
        at: run.lastEvent?.at ?? run.updatedAt,
      })),
    )
    .toSorted(
      (a, b) =>
        STATE_ORDER[a.run.state] - STATE_ORDER[b.run.state] ||
        time(a.run.startedAt) - time(b.run.startedAt),
    );
}

/** The thread that owns a run, where a nudge or its link goes. */
export function runOwnerRef(
  run: Pick<BoardRun, "environmentId" | "threadId" | "thread">,
  held?: HeldThread,
): { readonly environmentId: string; readonly threadId: string } | null {
  if (run.environmentId !== null && run.threadId !== null) {
    return { environmentId: run.environmentId, threadId: run.threadId };
  }
  return boardThreadLinkRef(run.thread, held);
}

/** The step a run is on: its `current`, else its running one, else null. */
export function runCurrentStep(run: Pick<BoardRun, "steps" | "current">): number | null {
  if (run.current !== null) return run.current;
  const running = run.steps.findIndex((step) => step.status === "running");
  return running === -1 ? null : running;
}

/** What a job view lists for its steps: one step, or the done steps of rounds behind it. */
export type RunStepRow =
  | { readonly kind: "step"; readonly index: number; readonly step: BoardRunStep }
  | {
      readonly kind: "rounds";
      /** The rounds' numbers, first and last. */
      readonly from: number;
      readonly to: number;
      readonly steps: ReadonlyArray<BoardRunStep>;
    };

const roundOf = (step: BoardRunStep) => {
  const match = /\s(\d+)$/.exec(step.name);
  return match === null ? null : Number(match[1]);
};

/**
 * A run's steps as its job view lists them. Steps whose names end in a round number ("Review 2")
 * are rounds; done steps of rounds before the latest one reached fold into one row where the
 * first of them stood. Steps without a number never fold.
 */
export function runStepRows(run: Pick<BoardRun, "steps">): RunStepRow[] {
  const reached = run.steps
    .filter((step) => step.status !== "pending")
    .map(roundOf)
    .filter((round) => round !== null);
  const latest = reached.length === 0 ? null : Math.max(...reached);
  const past = (step: BoardRunStep) => {
    const round = roundOf(step);
    return latest !== null && round !== null && round < latest && step.status === "done";
  };
  const folded = run.steps.filter(past);
  if (folded.length < 2) {
    return run.steps.map((step, index) => ({ kind: "step", index, step }));
  }
  const rounds = folded.map((step) => roundOf(step)!);
  const rows: RunStepRow[] = [];
  run.steps.forEach((step, index) => {
    if (!past(step)) {
      rows.push({ kind: "step", index, step });
      return;
    }
    if (step === folded[0]) {
      rows.push({
        kind: "rounds",
        from: Math.min(...rounds),
        to: Math.max(...rounds),
        steps: folded,
      });
    }
  });
  return rows;
}

/** How many of the current step's events a job view shows before "Show N earlier". */
export const RUN_EVENTS_SHOWN = 4;

/** A step's events, oldest first: those logged in it, else all of them for a run that doesn't say. */
export function runStepEvents(
  run: Pick<BoardRun, "events">,
  step: Pick<BoardRunStep, "name">,
): ReadonlyArray<BoardRunEvent> {
  const tagged = run.events.some((event) => event.step !== null);
  return tagged ? run.events.filter((event) => event.step === step.name) : run.events;
}

/** How many items a long list shows before "N more". */
export const LIST_ITEMS_SHOWN = 5;

/**
 * A step summary that lists several things (one per line, or `; `-separated), as Scope does:
 * its items, or null for plain prose.
 */
export function summaryItems(summary: string): ReadonlyArray<string> | null {
  const lines = summary
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+\.)\s+/, "").trim())
    .filter((line) => line !== "");
  const items = lines.length > 1 ? lines : summary.split(/;\s+/).map((part) => part.trim());
  return items.length > 1 ? items.filter((item) => item !== "") : null;
}

/** What this device last saw of a desk's run, to tell when it left the feed. */
export interface SeenRun {
  readonly title: string;
  readonly status: string;
  readonly environmentId: string | null;
  readonly threadId: string | null;
  readonly thread: string | null;
  /** When it was first missing from a full read of its desk; null while listed. */
  readonly endedAt: string | null;
}

/** By desk slug, then run id. */
export type SeenRuns = Readonly<Record<string, Readonly<Record<string, SeenRun>>>>;

const ENDED_FOR_MS = 7 * 24 * 60 * 60 * 1000;
const SEEN_PER_DESK = 30;

/**
 * The seen runs after a Board read: each listed run is recorded (back from ended if it was), and
 * one gone from a desk whose read answered in full is ended now. A desk whose read failed or
 * hasn't answered, or a Board without a runs feed, proves nothing. Ended runs go after 7 days;
 * each desk keeps its newest 30. The same object when nothing changed.
 */
export function noteSeenRuns(
  stored: SeenRuns,
  board: Pick<BoardDataSnapshot, "data" | "failed" | "unanswered">,
  now: number,
): SeenRuns {
  const nowIso = new Date(now).toISOString();
  let changed = false;
  const next: Record<string, Record<string, SeenRun>> = {};
  for (const [slug, runs] of Object.entries(stored)) next[slug] = { ...runs };
  for (const desk of board.data?.desks ?? []) {
    if (desk.runs === undefined) continue;
    const environmentId = desk.environmentId ?? null;
    const judged =
      environmentId !== null &&
      !board.failed.includes(environmentId) &&
      !board.unanswered.includes(environmentId);
    if (!judged) continue;
    const seen = (next[desk.slug] ??= {});
    const listed = new Set<string>();
    for (const run of desk.runs) {
      listed.add(run.id);
      const entry: SeenRun = {
        title: run.title,
        status: run.status,
        environmentId: run.environmentId,
        threadId: run.threadId,
        thread: run.thread,
        endedAt: null,
      };
      const before = seen[run.id];
      if (before === undefined || JSON.stringify(before) !== JSON.stringify(entry)) {
        seen[run.id] = entry;
        changed = true;
      }
    }
    for (const [id, entry] of Object.entries(seen)) {
      if (listed.has(id) || entry.endedAt !== null) continue;
      seen[id] = { ...entry, endedAt: nowIso };
      changed = true;
    }
  }
  for (const [slug, runs] of Object.entries(next)) {
    const kept = Object.entries(runs)
      .filter(([, entry]) => entry.endedAt === null || now - time(entry.endedAt) <= ENDED_FOR_MS)
      // Listed runs first, then the latest ended.
      .toSorted(
        ([, a], [, b]) =>
          Number(a.endedAt !== null) - Number(b.endedAt !== null) ||
          time(b.endedAt) - time(a.endedAt),
      )
      .slice(0, SEEN_PER_DESK);
    if (kept.length !== Object.keys(runs).length) changed = true;
    if (kept.length === 0) delete next[slug];
    else next[slug] = Object.fromEntries(kept);
  }
  return changed ? next : stored;
}

/** How an ended run finished: the run file's own final status when last seen, else Ended. */
export type InboxEndedRunStatus = "ended" | "done" | "failed" | "stopped";

/** A run that left its desk's feed in the last 7 days, for Recently closed. */
export interface InboxEndedRunEntry {
  readonly kind: "ended";
  readonly key: string;
  readonly desk: BoardDesk;
  readonly title: string;
  readonly status: InboxEndedRunStatus;
  readonly thread: { readonly environmentId: string; readonly threadId: string } | null;
  readonly at: string;
}

/** The desks' runs that ended in the last 7 days, by what this device saw. */
export function inboxEndedRuns(
  stored: SeenRuns,
  desks: ReadonlyArray<BoardDesk>,
  now: number,
): InboxEndedRunEntry[] {
  return desks.flatMap((desk) =>
    Object.entries(stored[desk.slug] ?? {}).flatMap(([id, seen]): InboxEndedRunEntry[] => {
      if (seen.endedAt === null || now - time(seen.endedAt) > ENDED_FOR_MS) return [];
      // Listed again since: Running has it.
      if (desk.runs?.some((run) => run.id === id)) return [];
      const status =
        seen.status === "done" || seen.status === "failed" || seen.status === "stopped"
          ? seen.status
          : "ended";
      return [
        {
          kind: "ended",
          key: `run:${inboxRunKey(desk, id)}`,
          desk,
          title: seen.title,
          status,
          thread: runOwnerRef(seen),
          at: seen.endedAt,
        },
      ];
    }),
  );
}
