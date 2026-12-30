import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { environmentAtomList, environmentIdsKey } from "~/state/environmentAtomList";
import { serverEnvironment } from "~/state/server";

import { isScheduleOpened, type LauncherSenders } from "./launchedLanes";
import { threadsReadByUser, type ScheduledTasksByEnvironment } from "./threadsReadByUser.logic";

const scheduledTasksAtom = environmentAtomList("fork-threads-inbox-tasks", (environmentId) =>
  serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);

/** threadsReadByUser with the tasks of the machines that hold an unsettled thread a schedule opened. */
export function useThreadsReadByUser(
  threads: readonly EnvironmentThreadShell[],
  senders: LauncherSenders,
): ReadonlySet<string> {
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
  const tasks: ScheduledTasksByEnvironment = new Map(
    results.flatMap((result, index) => {
      const known =
        AsyncResult.getOrElse(result, () => null)?.tasks ??
        (AsyncResult.isFailure(result) ? [] : undefined);
      return known === undefined ? [] : [[machines[index]!, known] as const];
    }),
  );
  return threadsReadByUser(threads, senders, tasks);
}
