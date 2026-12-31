import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Atom from "effect/reactivity/Atom";

type Shell = OrchestrationV2ThreadShell;
type Task = OrchestrationV2PendingBackgroundTask;

/** Left running like a dev server: it neither asks for the user nor holds the thread at Working. */
function asPlainWork(task: Task): Task {
  const { needsUserAction: _, needsUserActionAt: _at, awaited: _awaited, ...rest } = task;
  return rest.kind === "background_task" ? { ...rest, kind: "command" } : rest;
}

/**
 * The tasks without the "waits on you" marks that are spent: the user wrote after the mark and the
 * latest run started after that. A row names no message's run, so one still queued, taken back or
 * steered into a run leaves the mark, as a missing time does.
 */
function unspentTasks(
  tasks: readonly Task[],
  wroteAt: number | null,
  lastStartAt: number | null,
): readonly Task[] {
  if (wroteAt === null || lastStartAt === null || lastStartAt < wroteAt) return tasks;
  const spent = ({ needsUserAction, needsUserActionAt }: Task) =>
    needsUserAction === true &&
    needsUserActionAt !== undefined &&
    Date.parse(needsUserActionAt) < wroteAt;
  return tasks.some(spent) ? tasks.map((task) => (spent(task) ? asPlainWork(task) : task)) : tasks;
}

const isoMillis = (at: string | null | undefined) => (at == null ? null : Date.parse(at));

/** `unspentTasks` for the open thread, whose own projection lists them while it runs. */
export const unspentThreadTasks = (
  shell: Pick<EnvironmentThreadShell, "latestUserAuthoredMessageAt" | "latestRun"> | null,
  tasks: readonly Task[],
): readonly Task[] =>
  unspentTasks(
    tasks,
    isoMillis(shell?.latestUserAuthoredMessageAt),
    isoMillis(shell?.latestRun?.startedAt),
  );

const millis = (at: DateTime.Utc | null | undefined) =>
  at == null ? null : DateTime.toEpochMillis(at);

const rows = new WeakMap<Shell, Shell>();
const lists = new WeakMap<readonly Shell[], readonly Shell[]>();

/** The threads without their spent marks. */
export function withoutSpentUserActions(threads: readonly Shell[]): readonly Shell[] {
  const known = lists.get(threads);
  if (known !== undefined) return known;
  let changed = false;
  const next = threads.map((thread) => {
    const tasks = thread.pendingBackgroundTasks ?? [];
    const pendingBackgroundTasks = unspentTasks(
      tasks,
      millis(thread.latestUserAuthoredMessageAt),
      millis(thread.latestRunStartedAt),
    );
    if (pendingBackgroundTasks === tasks) return thread;
    changed = true;
    const row = rows.get(thread) ?? { ...thread, pendingBackgroundTasks };
    rows.set(thread, row);
    return row;
  });
  const result = changed ? next : threads;
  lists.set(threads, result);
  return result;
}

type SnapshotAtom = Atom.Atom<OrchestrationV2ShellSnapshot | null>;

/** Snapshots without spent marks. */
export const unspentUserActionSnapshots = (
  snapshotAtom: (environmentId: EnvironmentId) => SnapshotAtom,
): ((environmentId: EnvironmentId) => SnapshotAtom) =>
  Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const snapshot = get(snapshotAtom(environmentId));
      if (snapshot === null) return null;
      const threads = withoutSpentUserActions(snapshot.threads);
      return threads === snapshot.threads ? snapshot : { ...snapshot, threads };
    }).pipe(Atom.withLabel(`fork-unspent-user-action-snapshot:${environmentId}`)),
  );
