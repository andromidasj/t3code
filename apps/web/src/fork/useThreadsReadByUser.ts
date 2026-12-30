import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { environmentAtomList, environmentIdsKey } from "~/state/environmentAtomList";
import { orchestrationEnvironment } from "~/state/orchestration";
import { serverEnvironment } from "~/state/server";

import { useForkSettings } from "./forkSettings";
import { isScheduleOpened } from "./launchedLanes";
import { sidebarThreadKey } from "./sidebarHierarchy";
import { threadsInboxSpaces } from "./threadsInboxMode";
import {
  threadsReadByUser,
  unlistedLaunchers,
  type ScheduledTasksByEnvironment,
} from "./threadsReadByUser.logic";
import { useForkLauncherSenders } from "./useLaunchedLanes";

const NO_THREADS: readonly EnvironmentThreadShell[] = [];

const scheduledTasksAtom = environmentAtomList("fork-threads-inbox-tasks", (environmentId) =>
  serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);

type LaunchersByMachine = readonly (readonly [EnvironmentId, readonly ThreadId[]])[];

const launcherTitlesAtom = Atom.family((key: string) =>
  Atom.make((get): ReadonlyMap<string, string> => {
    const titles = new Map<string, string>();
    for (const [environmentId, launchers] of JSON.parse(key) as LaunchersByMachine) {
      for (const id of launchers) {
        // One at a time: asked together, a new launcher would make the others unknown again.
        const read = get(
          orchestrationEnvironment.threadTitles({ environmentId, input: { threadIds: [id] } }),
        );
        const title = AsyncResult.getOrElse(read, () => null)?.[id];
        if (title !== undefined) titles.set(sidebarThreadKey({ environmentId, id }), title);
      }
    }
    return titles;
  }).pipe(Atom.setIdleTTL("5 minutes"), Atom.withLabel(`fork-threads-inbox-launchers:${key}`)),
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
  const launchers: LaunchersByMachine = [...unlistedLaunchers(threads, senders)];
  const titles = useAtomValue(launcherTitlesAtom(JSON.stringify(launchers)));
  return threadsReadByUser(threads, senders, tasks, titles);
}
