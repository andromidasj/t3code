import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { readWorkflowQuestion, type WorkflowRunNode } from "@t3tools/client-runtime/workflows";
import type { WorkflowRun, WorkflowRunsSnapshot } from "@t3tools/contracts/workflow";

import type { OutsideWork } from "./outsideWork.logic";
import type { ResolvedSpaces, SidebarSpace } from "./spaces.logic";
import type { ThreadWait } from "./threadWaits.logic";

const TAG_PREFIX = "space:";
const THREAD_PREFIX = "thread:";
/** A run that only serves another one, such as a check it started. */
const HELPER_TAG = "helper";
/** A run that only waits for someone or something outside the app, which its title names. */
const WAITING_TAG = "waiting";

/** What of a run says whose it is and whether it waits. */
type ListedRun = Pick<
  WorkflowRun,
  "runId" | "parentRunId" | "tags" | "status" | "resumesAt" | "title"
>;

interface ListedQuestion {
  readonly runId: string;
  readonly name: string;
  readonly title: string;
}

export interface WorkflowList {
  readonly runs: readonly ListedRun[];
  readonly questions: readonly ListedQuestion[];
  readonly unlisted?: WorkflowRunsSnapshot["unlisted"];
}

const pausedForPerson = (run: ListedRun) => run.status === "paused" && run.resumesAt === null;

/** The list's waiting runs and questions, with the runs above them, whose tags say whose they are. */
export function waitingWorkflows(list: WorkflowRunsSnapshot): WorkflowList {
  const byId = new Map(list.runs.map((run) => [run.runId, run]));
  const kept = new Set<string>();
  const keep = (runId: string | null) => {
    for (let id = runId; id !== null && !kept.has(id); id = byId.get(id)?.parentRunId ?? null) {
      kept.add(id);
    }
  };
  for (const { runId } of list.questions) keep(runId);
  for (const run of list.runs) if (pausedForPerson(run)) keep(run.runId);
  return {
    runs: list.runs
      .filter((run) => kept.has(run.runId))
      .map(({ runId, parentRunId, tags, status, resumesAt, title }) => ({
        runId,
        parentRunId,
        ...(tags === undefined ? {} : { tags }),
        status,
        resumesAt,
        title,
      })),
    questions: list.questions.map((question) => ({
      runId: question.runId,
      name: question.name,
      title: readWorkflowQuestion(question).title,
    })),
    ...(list.unlisted === undefined ? {} : { unlisted: list.unlisted }),
  };
}

const slug = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");

/** What a Space's runs are tagged with after `space:`: the tag in its settings, else its name's slug. */
export const spaceWorkflowSlug = (space: Pick<SidebarSpace, "name" | "workflowTag">): string =>
  slug((space.workflowTag ?? "").replace(/^space:/i, "")) || slug(space.name);

/**
 * The Space each of `runs` belongs to: the one its tag names, or the run that invoked it. One
 * without a tag, or with one no Space has, is the default Space's, so none goes unseen.
 */
function workflowRunSpaces(
  runs: readonly ListedRun[],
  resolved: Pick<ResolvedSpaces, "spaces" | "defaultSpace">,
): (runId: string) => string {
  const spaceBySlug = new Map<string, string>();
  for (const space of resolved.spaces) {
    const name = spaceWorkflowSlug(space);
    if (name !== "" && !spaceBySlug.has(name)) spaceBySlug.set(name, space.id);
  }
  const tagsOf = nearestTags(runs, (tag) => tag.toLowerCase().startsWith(TAG_PREFIX));
  return (runId) => {
    const named = tagsOf(runId).map((tag) => spaceBySlug.get(slug(tag.slice(TAG_PREFIX.length))));
    return named.find((id) => id !== undefined) ?? resolved.defaultSpace.id;
  };
}

/** A run's own tags `matches` takes, or those of the nearest run above it that has any. */
function nearestTags(runs: readonly ListedRun[], matches: (tag: string) => boolean) {
  const byId = new Map(runs.map((run) => [run.runId, run]));
  return (runId: string): readonly string[] => {
    const seen = new Set<string>();
    let run = byId.get(runId);
    while (run !== undefined && !seen.has(run.runId)) {
      seen.add(run.runId);
      const tags = (run.tags ?? []).filter(matches);
      if (tags.length > 0) return tags;
      run = run.parentRunId === null ? undefined : byId.get(run.parentRunId);
    }
    return [];
  };
}

/** An open workflow question that belongs to a thread, which points to it. */
export interface ThreadWorkflowQuestion extends ListedQuestion {
  readonly environmentId: EnvironmentId;
  readonly spaceId: string;
  /** False while its machine can't be reached: it was open when it last was. */
  readonly reached: boolean;
}

/**
 * The questions of the runs tagged `thread:<its id>` on the thread's own machine, those they
 * invoked included.
 */
export function threadWorkflowQuestions(
  machines: readonly MachineWorkflows[],
  resolved: Pick<ResolvedSpaces, "spaces" | "defaultSpace">,
  thread: { readonly environmentId: EnvironmentId; readonly threadId: string },
): readonly ThreadWorkflowQuestion[] {
  const machine = machines.find((entry) => entry.environmentId === thread.environmentId);
  if (machine?.snapshot == null) return [];
  const { runs, questions } = machine.snapshot;
  const tagsOf = nearestTags(runs, (tag) => tag.startsWith(THREAD_PREFIX));
  const spaceOf = workflowRunSpaces(runs, resolved);
  return questions
    .filter(({ runId }) => tagsOf(runId).includes(THREAD_PREFIX + thread.threadId))
    .map((question) => ({
      ...question,
      environmentId: thread.environmentId,
      spaceId: spaceOf(question.runId),
      reached: machine.reached,
    }));
}

/** A thread's workflow runs. */
export interface ThreadRuns extends OutsideWork {
  readonly runIds: ReadonlySet<string>;
  /** Those that only wait for someone else, which don't count as moving. */
  readonly waits: readonly Omit<ThreadWait, "checkBy">[];
}

/**
 * How the runs tagged `thread:<id>` stand, those they invoked included, by thread id. None while
 * the list leaves out some that wait for a person: one of them could be a thread's.
 */
export function threadRuns(list: WorkflowRunsSnapshot): ReadonlyMap<string, ThreadRuns> {
  if (list.unlisted !== undefined && list.unlisted.runs + list.unlisted.questions > 0) {
    return new Map();
  }
  const byThread = new Map<string, WorkflowRun[]>();
  const threadsOf = nearestTags(list.runs, (tag) => tag.startsWith(THREAD_PREFIX));
  const helps = nearestTags(list.runs, (tag) => tag === HELPER_TAG);
  for (const run of list.runs) {
    for (const tag of threadsOf(run.runId)) {
      const id = tag.slice(THREAD_PREFIX.length);
      // Tags are free text, and a blank one names no thread.
      if (id === "" || id !== id.trim()) continue;
      byThread.set(id, [...(byThread.get(id) ?? []), run]);
    }
  }
  const asking = new Set(list.questions.map((question) => question.runId));
  return new Map(
    [...byThread].map(([id, runs]) => {
      const runIds = new Set(runs.map((run) => run.runId));
      // A run that ends under one of the thread's own goes back to that one.
      const top = runs.filter((run) => run.parentRunId === null || !runIds.has(run.parentRunId));
      const goesOn = (run: WorkflowRun) => run.status === "running" || run.status === "waiting";
      const waits = top.filter((run) => run.tags?.includes(WAITING_TAG) === true);
      const own = top.filter((run) => helps(run.runId).length === 0 && !waits.includes(run));
      const ended = top.flatMap((run) =>
        run.endedAt !== null &&
        (run.status === "stopped" || own.includes(run) || waits.includes(run))
          ? [Date.parse(run.endedAt)]
          : [],
      );
      return [
        id,
        {
          runIds,
          moving: own.some(goesOn),
          waits: waits.filter(goesOn).map((run) => ({
            id: `run:${run.runId}`,
            what: run.title,
            since: Date.parse(run.startedAt),
          })),
          waiting: runs.some(
            (run) =>
              asking.has(run.runId) ||
              run.status === "paused" ||
              (run.retired && run.endedAt === null),
          ),
          endedAt: Math.max(0, ...ended),
        },
      ];
    }),
  );
}

/** One machine's part of what waits on the user in a Space. */
export interface MachineWorkflowWaits {
  readonly environmentId: EnvironmentId;
  readonly questions: number;
  /** Runs paused until a person resumes them, with no question open. */
  readonly paused: readonly ListedRun[];
  /** False while the machine can't be reached: these waited when it last was. */
  readonly reached: boolean;
}

export interface SpaceWorkflowWaits {
  readonly count: number;
  readonly machines: readonly MachineWorkflowWaits[];
}

export interface WorkflowWaits {
  readonly bySpace: ReadonlyMap<string, SpaceWorkflowWaits>;
  /** What waits on machines whose list is full: their Space can't be told. */
  readonly unlisted: number;
}

export interface MachineWorkflows {
  readonly environmentId: EnvironmentId;
  readonly snapshot: WorkflowList | null;
  readonly reached: boolean;
}

export function workflowWaits(
  machines: readonly MachineWorkflows[],
  resolved: Pick<ResolvedSpaces, "spaces" | "defaultSpace">,
): WorkflowWaits {
  const bySpace = new Map<string, { count: number; machines: MachineWorkflowWaits[] }>();
  let unlisted = 0;
  for (const { environmentId, snapshot, reached } of machines) {
    if (snapshot === null) continue;
    // A run can hold several questions, and a question's run is counted in both figures.
    unlisted += Math.max(snapshot.unlisted?.runs ?? 0, snapshot.unlisted?.questions ?? 0);
    const spaceOf = workflowRunSpaces(snapshot.runs, resolved);
    const asking = new Set(snapshot.questions.map((question) => question.runId));
    const here = new Map<string, { questions: number; paused: ListedRun[] }>();
    const of = (runId: string) => {
      const id = spaceOf(runId);
      const known = here.get(id) ?? { questions: 0, paused: [] };
      here.set(id, known);
      return known;
    };
    for (const question of snapshot.questions) of(question.runId).questions += 1;
    for (const run of snapshot.runs) {
      if (pausedForPerson(run) && !asking.has(run.runId)) {
        of(run.runId).paused.push(run);
      }
    }
    for (const [id, waits] of here) {
      const space = bySpace.get(id) ?? { count: 0, machines: [] };
      space.count += waits.questions + waits.paused.length;
      space.machines.push({ environmentId, reached, ...waits });
      bySpace.set(id, space);
    }
  }
  return { bySpace, unlisted };
}

/** A machine's list with only the Space's runs and questions. */
export function spaceWorkflowSnapshot(
  snapshot: WorkflowRunsSnapshot,
  resolved: Pick<ResolvedSpaces, "spaces" | "defaultSpace">,
  spaceId: string,
): WorkflowRunsSnapshot {
  const spaceOf = workflowRunSpaces(snapshot.runs, resolved);
  return {
    ...snapshot,
    runs: snapshot.runs.filter((run) => spaceOf(run.runId) === spaceId),
    questions: snapshot.questions.filter((question) => spaceOf(question.runId) === spaceId),
  };
}

const inTrouble = ({ run, questions, children }: WorkflowRunNode): boolean =>
  questions.length > 0 ||
  run.status === "paused" ||
  run.status === "stopped" ||
  (run.retired && run.endedAt === null) ||
  children.some(inTrouble);

/** Whether All runs leaves the run out until asked: a helper with nothing wrong and nothing to ask. */
export const isQuietHelper = (node: WorkflowRunNode): boolean =>
  (node.run.tags ?? []).includes(HELPER_TAG) && !inTrouble(node);
