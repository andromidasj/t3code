import { boardThreadLinkRef, type HeldThread } from "./boardAnswer.logic";
import { deskSourceSlug } from "./boardDiscovery";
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
  /** Its desk's own Board, that Board's slug for the desk, and the run id (inboxRunKey). */
  readonly key: string;
  readonly desk: BoardDesk;
  readonly run: BoardRun;
  /** Its last event, else its last update. */
  readonly at: string | null;
  /** The Projects entry whose lineage holds it (buildInbox), else its id's prefix. */
  readonly project: string;
}

/** How an ended run finished: the run file's own final status when last seen, else Ended. */
export type InboxEndedRunStatus = "ended" | "done" | "failed" | "stopped";

/** A run status that says the run is over, which ends it while its feed still lists it. */
const finalRunStatus = (status: string): Exclude<InboxEndedRunStatus, "ended"> | null =>
  status === "done" || status === "failed" || status === "stopped" ? status : null;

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

type RunDesk = Pick<BoardDesk, "slug" | "sourceSlug" | "source">;

/**
 * A desk as its runs are kept and routed: its Board and the slug that Board gives it, since the
 * merged slug (mergeBoards) changes with which other Boards loaded.
 */
const runDeskKey = (desk: RunDesk) => `${desk.source ?? ""}|${deskSourceSlug(desk)}`;

const inboxRunKey = (desk: RunDesk, runId: string) => `${runDeskKey(desk)}/${runId}`;

/** Whether a run's key names its Board; builds before that used the merged slug alone. */
export const isRunKey = (key: string): boolean => key.includes("|");

/** The desks' open runs: stalled, slow, offline, then running, each by when it started. */
export function inboxRuns(desks: ReadonlyArray<BoardDesk>): InboxRunEntry[] {
  return desks
    .flatMap((desk) =>
      (desk.runs ?? [])
        .filter((run) => finalRunStatus(run.status) === null)
        .map((run): InboxRunEntry => ({
          kind: "run",
          key: inboxRunKey(desk, run.id),
          desk,
          run,
          at: run.lastEvent?.at ?? run.updatedAt,
          project: run.id.includes("/") ? run.id.split("/")[0]! : "",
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
  const rounds = run.steps.map(roundOf);
  const reached = rounds.filter(
    (round, index): round is number => round !== null && run.steps[index]?.status !== "pending",
  );
  const latest = Math.max(...reached);
  const past = run.steps.map((step, index) => {
    const round = rounds[index] ?? null;
    return round !== null && round < latest && step.status === "done";
  });
  const folded = run.steps.filter((_, index) => past[index]);
  const foldedRounds = rounds.filter(
    (round, index): round is number => round !== null && past[index] === true,
  );
  const fold = folded.length >= 2;
  return run.steps.flatMap((step, index): RunStepRow[] =>
    !fold || !past[index]
      ? [{ kind: "step", index, step }]
      : step === folded[0]
        ? [
            {
              kind: "rounds",
              from: Math.min(...foldedRounds),
              to: Math.max(...foldedRounds),
              steps: folded,
            },
          ]
        : [],
  );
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

/** A run's step as this device last saw it. */
export interface SeenRunStep {
  readonly name: string;
  readonly status: BoardRunStep["status"];
  readonly summary: string | null;
}

/** What this device last saw of a desk's run, to tell when it left the feed. */
export interface SeenRun {
  readonly title: string;
  readonly status: string;
  readonly environmentId: string | null;
  readonly threadId: string | null;
  readonly thread: string | null;
  /** When it was first missing from a full read of its desk, or first final; null while open. */
  readonly endedAt: string | null;
  /** Its last steps, bounded. */
  readonly steps: ReadonlyArray<SeenRunStep>;
}

const SEEN_STEPS = 20;
const SEEN_SUMMARY_CHARS = 280;

const seenSteps = (run: BoardRun): ReadonlyArray<SeenRunStep> =>
  run.steps.slice(-SEEN_STEPS).map((step) => ({
    name: step.name,
    status: step.status,
    summary: step.summary === null ? null : step.summary.slice(0, SEEN_SUMMARY_CHARS),
  }));

/** The Board and what its own reads say, whatever a sibling Board's did. */
export type RunBoard = Pick<BoardDataSnapshot, "data" | "boards" | "unasked">;

const deskBoard = (board: RunBoard, desk: BoardDesk) =>
  board.boards.find((status) => status.source === desk.source);

/**
 * Whether the desk's feed is whole, so a run it doesn't list has ended: its own Board's latest
 * read went through, and board.py reported no trouble with the desk's `runs.json`.
 */
function runFeedWhole(board: RunBoard, desk: BoardDesk): boolean {
  const own = deskBoard(board, desk);
  if (desk.runs === undefined || own === undefined || own.error !== null) return false;
  if (own.environmentId !== null && board.unasked.includes(own.environmentId)) return false;
  return !desk.errors.some((error) => error.startsWith("runs.json"));
}

/**
 * Whether the run is listed open, or has ended: its desk's feed is whole and doesn't list it (or
 * lists it as final). "unknown" otherwise.
 */
export function boardRunState(board: RunBoard, key: string): "open" | "gone" | "unknown" {
  const desk = board.data?.desks.find((entry) => key.startsWith(`${runDeskKey(entry)}/`));
  const run = desk?.runs?.find((entry) => inboxRunKey(desk, entry.id) === key);
  if (run !== undefined && finalRunStatus(run.status) === null) return "open";
  return desk !== undefined && runFeedWhole(board, desk) ? "gone" : "unknown";
}

/** One desk's runs by id, and when the Board read that last changed them started. */
export interface SeenDeskRuns {
  readonly readAt: number;
  readonly runs: Readonly<Record<string, SeenRun>>;
}

/** By desk (runDeskKey). */
export type SeenRuns = Readonly<Record<string, SeenDeskRuns>>;

const ENDED_FOR_MS = 7 * 24 * 60 * 60 * 1000;
const SEEN_PER_DESK = 30;

/**
 * The seen runs after a Board read; the same object when nothing changed. A read older than the one
 * behind a desk's record changes nothing there: every window on this device shares the record, and
 * a hidden one keeps an old Board.
 */
export function noteSeenRuns(stored: SeenRuns, board: RunBoard, now: number): SeenRuns {
  const nowIso = new Date(now).toISOString();
  const next: Record<string, SeenDeskRuns> = { ...stored };
  for (const desk of board.data?.desks ?? []) {
    if (desk.runs === undefined) continue;
    const readAt = deskBoard(board, desk)?.readAt ?? null;
    const deskKey = runDeskKey(desk);
    const before = stored[deskKey];
    if (readAt === null || (before !== undefined && readAt < before.readAt)) continue;
    const seen: Record<string, SeenRun> = { ...before?.runs };
    let changed = false;
    const listed = new Set<string>();
    for (const run of desk.runs) {
      listed.add(run.id);
      const known = seen[run.id];
      const entry: SeenRun = {
        title: run.title,
        status: run.status,
        environmentId: run.environmentId,
        threadId: run.threadId,
        thread: run.thread,
        endedAt: finalRunStatus(run.status) === null ? null : (known?.endedAt ?? nowIso),
        steps: seenSteps(run),
      };
      if (known === undefined || JSON.stringify(known) !== JSON.stringify(entry)) {
        seen[run.id] = entry;
        changed = true;
      }
    }
    if (runFeedWhole(board, desk)) {
      for (const [id, entry] of Object.entries(seen)) {
        if (listed.has(id) || entry.endedAt !== null) continue;
        seen[id] = { ...entry, endedAt: nowIso };
        changed = true;
      }
    }
    if (changed) next[deskKey] = { readAt, runs: seen };
  }
  for (const [desk, { readAt, runs }] of Object.entries(next)) {
    const kept = Object.entries(runs)
      .filter(([, entry]) => entry.endedAt === null || now - time(entry.endedAt) <= ENDED_FOR_MS)
      // Listed runs first, then the latest ended.
      .toSorted(
        ([, a], [, b]) =>
          Number(a.endedAt !== null) - Number(b.endedAt !== null) ||
          time(b.endedAt) - time(a.endedAt),
      )
      .slice(0, SEEN_PER_DESK);
    if (kept.length === 0) delete next[desk];
    else if (kept.length !== Object.keys(runs).length) {
      next[desk] = { readAt, runs: Object.fromEntries(kept) };
    }
  }
  const desks = new Set([...Object.keys(stored), ...Object.keys(next)]);
  return [...desks].every((desk) => next[desk] === stored[desk]) ? stored : next;
}

/** A run that ended in the last 7 days, for Recently closed. */
export interface InboxEndedRunEntry {
  readonly kind: "ended";
  /** `run:` and its open key. */
  readonly key: string;
  readonly desk: BoardDesk;
  readonly title: string;
  readonly status: InboxEndedRunStatus;
  readonly thread: { readonly environmentId: string; readonly threadId: string } | null;
  readonly at: string;
  /** Its steps when last seen. */
  readonly steps: ReadonlyArray<SeenRunStep>;
}

/** The Recently closed key of a run's open key. */
export const endedRunKey = (runKey: string) => `run:${runKey}`;

/** The desks' runs that ended in the last 7 days, by what this device saw. */
export function inboxEndedRuns(
  stored: SeenRuns,
  desks: ReadonlyArray<BoardDesk>,
  now: number,
): InboxEndedRunEntry[] {
  return desks.flatMap((desk) =>
    Object.entries(stored[runDeskKey(desk)]?.runs ?? {}).flatMap(
      ([id, seen]): InboxEndedRunEntry[] => {
        if (seen.endedAt === null || now - time(seen.endedAt) > ENDED_FOR_MS) return [];
        // Listed again since, not final: Running has it.
        if (desk.runs?.some((run) => run.id === id && finalRunStatus(run.status) === null)) {
          return [];
        }
        return [
          {
            kind: "ended",
            key: endedRunKey(inboxRunKey(desk, id)),
            desk,
            title: seen.title,
            status: finalRunStatus(seen.status) ?? "ended",
            thread: runOwnerRef(seen),
            at: seen.endedAt,
            steps: seen.steps,
          },
        ];
      },
    ),
  );
}
