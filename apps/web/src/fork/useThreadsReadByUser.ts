import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Option from "effect/Option";

import { environmentAtomList, environmentIdsKey } from "~/state/environmentAtomList";
import { orchestrationEnvironment } from "~/state/orchestration";
import { serverEnvironment } from "~/state/server";
import { threadFamilies } from "~/state/threads";

import { useForkSettings } from "./forkSettings";
import { isScheduledThreadId, isScheduleOpened, type LauncherSenders } from "./launchedLanes";
import { sidebarThreadKey } from "./sidebarHierarchy";
import { sharedResult } from "./sharedResult";
import { threadsInboxSpaces } from "./threadsInboxMode";
import {
  threadsReadByUser,
  unlistedLaunchers,
  withListedLaunchers,
  type Launcher,
  type ScheduledTasksByEnvironment,
} from "./threadsReadByUser.logic";
import { useForkLauncherSenders } from "./useLaunchedLanes";

const NO_THREADS: readonly EnvironmentThreadShell[] = [];

const scheduledTasksAtom = environmentAtomList("fork-threads-inbox-tasks", (environmentId) =>
  serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);

/** One launcher the server left out. What was read stays known while it is read again. */
const launcherAtom = Atom.family((key: string) =>
  Atom.make((get): Launcher | undefined => {
    const [environmentId, id] = JSON.parse(key) as [EnvironmentId, ThreadId];
    const known = Option.getOrUndefined(get.self<Launcher | undefined>());
    if (isScheduledThreadId(id)) {
      const family = AsyncResult.getOrElse(
        get(threadFamilies.familyAtom(environmentId, id)),
        () => null,
      );
      if (family === null) return known;
      const shell = family.threads.find((thread) => thread.id === id);
      // One archived or deleted since isn't in its family: nobody reads there.
      return shell === undefined
        ? { title: undefined, written: false }
        : { title: shell.title, written: shell.latestUserAuthoredMessageAt != null };
    }
    const titles = AsyncResult.getOrElse(
      get(orchestrationEnvironment.threadTitles({ environmentId, input: { threadIds: [id] } })),
      () => null,
    );
    return titles === null ? known : { title: titles[id], written: undefined };
  }).pipe(Atom.setIdleTTL("5 minutes"), Atom.withLabel(`fork-threads-inbox-launcher:${key}`)),
);

type LaunchersByMachine = readonly (readonly [EnvironmentId, readonly ThreadId[]])[];

const readLaunchersAtom = Atom.family((key: string) =>
  Atom.make((get): ReadonlyMap<string, Launcher> => {
    const launchers = new Map<string, Launcher>();
    for (const [environmentId, ids] of JSON.parse(key) as LaunchersByMachine) {
      for (const id of ids) {
        const launcher = get(launcherAtom(JSON.stringify([environmentId, id])));
        if (launcher !== undefined)
          launchers.set(sidebarThreadKey({ environmentId, id }), launcher);
      }
    }
    return launchers;
  }).pipe(Atom.setIdleTTL("5 minutes"), Atom.withLabel(`fork-threads-inbox-launchers:${key}`)),
);

let seenLaunchers: ReadonlyMap<string, Launcher> = new Map();
const rememberLaunchers = sharedResult(
  (threads: readonly EnvironmentThreadShell[], senders: LauncherSenders) =>
    (seenLaunchers = withListedLaunchers(seenLaunchers, threads, senders)),
);

/** threadsReadByUser over what the machines that hold such threads say; none while no Space needs it. */
export function useThreadsReadByUser(all: readonly EnvironmentThreadShell[]): ReadonlySet<string> {
  const on = threadsInboxSpaces(useForkSettings()).length > 0;
  const threads = on ? all : NO_THREADS;
  const senders = useForkLauncherSenders();
  const machines: EnvironmentId[] = [
    ...new Set(
      threads
        .filter(
          (thread) =>
            isScheduleOpened(thread) &&
            thread.archivedAt === null &&
            thread.settledOverride !== "settled",
        )
        .map((thread) => thread.environmentId),
    ),
  ].toSorted();
  const results = useAtomValue(scheduledTasksAtom(environmentIdsKey(machines)));
  // Tasks that can't be read stay unknown: a Silent one's thread would show, then leave.
  const tasks: ScheduledTasksByEnvironment = new Map(
    results.flatMap((result, index) => {
      const known = AsyncResult.getOrElse(result, () => null)?.tasks;
      return known === undefined ? [] : [[machines[index]!, known] as const];
    }),
  );
  const seen = rememberLaunchers(threads, senders);
  const unlisted: LaunchersByMachine = [...unlistedLaunchers(threads, senders, seen)];
  const read = useAtomValue(readLaunchersAtom(JSON.stringify(unlisted)));
  return threadsReadByUser(threads, senders, tasks, new Map([...seen, ...read]));
}
