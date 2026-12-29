import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { WorkflowRun, WorkflowRunsSnapshot } from "@t3tools/contracts/workflow";

import type { ResolvedSpaces, SidebarSpace } from "./spaces.logic";

const TAG_PREFIX = "space:";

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
export function workflowRunSpaces(
  runs: readonly WorkflowRun[],
  resolved: Pick<ResolvedSpaces, "spaces" | "defaultSpace">,
): (runId: string) => string {
  const spaceBySlug = new Map<string, string>();
  for (const space of resolved.spaces) {
    const name = spaceWorkflowSlug(space);
    if (name !== "" && !spaceBySlug.has(name)) spaceBySlug.set(name, space.id);
  }
  const byId = new Map(runs.map((run) => [run.runId, run]));
  return (runId) => {
    const seen = new Set<string>();
    let run = byId.get(runId);
    while (run !== undefined && !seen.has(run.runId)) {
      seen.add(run.runId);
      const tags = (run.tags ?? []).filter((tag) => tag.toLowerCase().startsWith(TAG_PREFIX));
      if (tags.length > 0) {
        const named = tags.map((tag) => spaceBySlug.get(slug(tag.slice(TAG_PREFIX.length))));
        return named.find((id) => id !== undefined) ?? resolved.defaultSpace.id;
      }
      run = run.parentRunId === null ? undefined : byId.get(run.parentRunId);
    }
    return resolved.defaultSpace.id;
  };
}

/** One machine's part of what waits on the user in a Space. */
export interface MachineWorkflowWaits {
  readonly environmentId: EnvironmentId;
  readonly questions: number;
  /** Runs paused until a person resumes them, with no question open. */
  readonly paused: readonly WorkflowRun[];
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
  readonly snapshot: WorkflowRunsSnapshot | null;
}

export function workflowWaits(
  machines: readonly MachineWorkflows[],
  resolved: Pick<ResolvedSpaces, "spaces" | "defaultSpace">,
): WorkflowWaits {
  const bySpace = new Map<string, { count: number; machines: MachineWorkflowWaits[] }>();
  let unlisted = 0;
  for (const { environmentId, snapshot } of machines) {
    if (snapshot === null) continue;
    // A run can hold several questions, and a question's run is counted in both figures.
    unlisted += Math.max(snapshot.unlisted?.runs ?? 0, snapshot.unlisted?.questions ?? 0);
    const spaceOf = workflowRunSpaces(snapshot.runs, resolved);
    const asking = new Set(snapshot.questions.map((question) => question.runId));
    const here = new Map<string, { questions: number; paused: WorkflowRun[] }>();
    const of = (runId: string) => {
      const id = spaceOf(runId);
      const known = here.get(id) ?? { questions: 0, paused: [] };
      here.set(id, known);
      return known;
    };
    for (const question of snapshot.questions) of(question.runId).questions += 1;
    for (const run of snapshot.runs) {
      if (run.status === "paused" && run.resumesAt === null && !asking.has(run.runId)) {
        of(run.runId).paused.push(run);
      }
    }
    for (const [id, waits] of here) {
      const space = bySpace.get(id) ?? { count: 0, machines: [] };
      space.count += waits.questions + waits.paused.length;
      space.machines.push({ environmentId, ...waits });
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
