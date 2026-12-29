import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Atom from "effect/reactivity/Atom";

import { readForkSettings, subscribeForkSettings } from "./forkSettings";
import { resolveSpaces } from "./spaces.logic";

type Shell = OrchestrationV2ThreadShell;
type Task = OrchestrationV2PendingBackgroundTask;

/** The marked task behind each plain one, for a Space that still counts it. */
const marked = new WeakMap<Task, Task>();

/** Left running like a dev server: it neither asks for the user nor holds the thread at Working. */
function asPlainWork(task: Task): Task {
  const { needsUserAction: _, needsUserActionAt: _at, awaited: _awaited, ...rest } = task;
  const plain: Task = rest.kind === "background_task" ? { ...rest, kind: "command" } : rest;
  marked.set(plain, task);
  return plain;
}

/** Whether the thread holds a spent mark, which still asks for the user where threads aren't the inbox. */
export const hasSpentMark = (thread: {
  readonly pendingBackgroundTasks?: readonly Task[] | undefined;
}): boolean => thread.pendingBackgroundTasks?.some((task) => marked.has(task)) === true;

/**
 * The tasks without the "waits on you" marks that are spent: the user wrote after the mark and a
 * run that took that up has started since. A message steered into the run that set it leaves the
 * mark, and so do one still queued behind that run and a missing time.
 */
function unspentTasks(
  tasks: readonly Task[],
  wroteAt: number | null,
  lastStartAt: number | null,
): readonly Task[] {
  if (wroteAt === null || lastStartAt === null) return tasks;
  const spent = ({ needsUserAction, needsUserActionAt }: Task) =>
    needsUserAction === true &&
    needsUserActionAt !== undefined &&
    Date.parse(needsUserActionAt) < Math.min(wroteAt, lastStartAt);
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

const threadsAreInbox = () => {
  const settings = readForkSettings();
  return settings.spacesEnabled && resolveSpaces(settings).activeSpace.threadsInbox === true;
};
const threadsAreInboxAtom = Atom.make((get) => {
  get.addFinalizer(subscribeForkSettings(() => get.setSelf(threadsAreInbox())));
  return threadsAreInbox();
}).pipe(Atom.withLabel("fork-threads-are-inbox"));

type SnapshotAtom = Atom.Atom<OrchestrationV2ShellSnapshot | null>;

/** Snapshots without spent marks while the active Space's threads are its inbox. */
export const unspentUserActionSnapshots = (
  snapshotAtom: (environmentId: EnvironmentId) => SnapshotAtom,
): ((environmentId: EnvironmentId) => SnapshotAtom) =>
  Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const snapshot = get(snapshotAtom(environmentId));
      if (snapshot === null || !get(threadsAreInboxAtom)) return snapshot;
      const threads = withoutSpentUserActions(snapshot.threads);
      return threads === snapshot.threads ? snapshot : { ...snapshot, threads };
    }).pipe(Atom.withLabel(`fork-unspent-user-action-snapshot:${environmentId}`)),
  );
