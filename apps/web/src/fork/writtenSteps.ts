import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";

type Shell = OrchestrationV2ThreadShell;

const listed = new WeakMap<Shell, Shell>();
const lists = new WeakMap<readonly Shell[], readonly Shell[]>();

const isWrittenStep = ({ lineage, latestUserAuthoredMessageAt }: Shell) =>
  lineage.workflowStep === true &&
  lineage.sideChat !== true &&
  lineage.relationshipToParent !== "subagent" &&
  latestUserAuthoredMessageAt != null;

/**
 * The threads with each workflow step the user wrote in as an ordinary thread, so every list and
 * search treats it as one; `workflowRun` still names its run. The server counts only messages the
 * user typed, never the workflow's brief, an agent's message or a wake.
 */
export function withWrittenSteps(threads: readonly Shell[]): readonly Shell[] {
  const known = lists.get(threads);
  if (known !== undefined) return known;
  const next = !threads.some(isWrittenStep)
    ? threads
    : threads.map((thread) => {
        if (!isWrittenStep(thread)) return thread;
        const row = listed.get(thread) ?? {
          ...thread,
          lineage: { ...thread.lineage, workflowStep: false },
        };
        listed.set(thread, row);
        return row;
      });
  lists.set(threads, next);
  return next;
}

type SnapshotAtom = Atom.Atom<OrchestrationV2ShellSnapshot | null>;

export const writtenStepSnapshots = (
  snapshotAtom: (environmentId: EnvironmentId) => SnapshotAtom,
): ((environmentId: EnvironmentId) => SnapshotAtom) =>
  Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const snapshot = get(snapshotAtom(environmentId));
      if (snapshot === null) return null;
      const threads = withWrittenSteps(snapshot.threads);
      return threads === snapshot.threads ? snapshot : { ...snapshot, threads };
    }).pipe(Atom.withLabel(`fork-written-step-snapshot:${environmentId}`)),
  );
