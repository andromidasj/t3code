import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { PencilIcon, PlayIcon } from "lucide-react";
import { Fragment, useState } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { scheduleLabel } from "~/components/settings/scheduledTasksSettings.logic";
import { Badge } from "~/components/ui/badge";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { usePrimarySettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { environmentAtomList, environmentIdsKey } from "~/state/environmentAtomList";
import { serverEnvironment } from "~/state/server";
import { readEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import { IconAction } from "./boardPanels";
import {
  boardJobHealth,
  buildBoardJobs,
  countFailedBoardJobs,
  type BoardJobHealth,
  type BoardJobRow,
  type BoardJobsSource,
} from "./boardJobs";
import { BoardFoldButton, BoardSectionTitle, ROW_LIST_CLASS } from "./boardRows";
import { RUNNING_DOT_CLASS } from "./runningLook";
import { ScheduledTaskDeliverySelect } from "./ScheduledDeliveryControl";

const boardScheduledTasksAtom = environmentAtomList("fork-board-scheduled-tasks", (environmentId) =>
  serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);

/**
 * Scheduled jobs across the connected environments, failed first, limited to the desk filter's
 * projects when it has them.
 */
export function useBoardScheduledJobs(
  connectedIds: ReadonlyArray<EnvironmentId>,
  projectNames: ReadonlyMap<string, string>,
  filterProjectKeys: ReadonlySet<string> | null,
): { readonly rows: ReadonlyArray<BoardJobRow>; readonly total: number } {
  const queries = useAtomValue(boardScheduledTasksAtom(environmentIdsKey(connectedIds)));
  const sources: BoardJobsSource[] = [];
  for (const [index, query] of queries.entries()) {
    const data = AsyncResult.getOrElse(query, () => null);
    const environmentId = connectedIds[index];
    if (data === null || environmentId === undefined) continue;
    sources.push({ environmentId, tasks: data.tasks, timeZone: data.timeZone });
  }
  return {
    rows: buildBoardJobs(sources, projectNames, filterProjectKeys),
    total: sources.reduce((sum, source) => sum + source.tasks.length, 0),
  };
}

/**
 * The Board's scheduled jobs: a strip at the bottom of All (open on its own while a job is
 * failing) or the whole Jobs view.
 */
export function BoardScheduledJobsSection(props: {
  readonly rows: ReadonlyArray<BoardJobRow>;
  readonly collapsible: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState<boolean | null>(null);
  const failed = countFailedBoardJobs(props.rows);
  if (props.collapsible && props.rows.length === 0) return null;
  const title = gt`Scheduled jobs`;
  const expanded = !props.collapsible || (open ?? failed > 0);
  const failedBadge =
    failed > 0 ? (
      <Badge size="sm" variant="error">
        {gt`${{ count: failed }} failed`}
      </Badge>
    ) : null;
  return (
    <section
      className="@container/rows flex min-w-0 flex-col gap-2"
      aria-label={title}
      data-testid="board-jobs-section"
    >
      {props.collapsible ? (
        <h2 className="px-1">
          <BoardFoldButton
            title={title}
            count={props.rows.length}
            expanded={expanded}
            accessory={failedBadge}
            onClick={() => setOpen(!expanded)}
          />
        </h2>
      ) : (
        <div className="px-3">
          <BoardSectionTitle title={title} count={props.rows.length}>
            {failedBadge}
          </BoardSectionTitle>
        </div>
      )}
      {!expanded ? null : props.rows.length === 0 ? (
        <p className="px-3 text-muted-foreground text-sm">
          <T>No scheduled jobs for this filter.</T>
        </p>
      ) : (
        <div className={ROW_LIST_CLASS}>
          {props.rows.map((row) => (
            <BoardJobListRow key={row.key} row={row} />
          ))}
        </div>
      )}
    </section>
  );
}

const DOT_CLASS: Record<BoardJobHealth, string> = {
  failed: "bg-destructive",
  running: RUNNING_DOT_CLASS,
  succeeded: "bg-success",
  idle: "bg-muted-foreground/40",
};

function BoardJobListRow({ row }: { row: BoardJobRow }) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const navigate = useNavigate();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const environmentId = EnvironmentId.make(row.environmentId);
  const { task } = row;
  const health = boardJobHealth(task);
  const healthLabel = {
    failed: task.lastRunError
      ? gt`Last run failed: ${{ error: task.lastRunError }}`
      : gt`Last run failed`,
    running: gt({ context: "scheduled task run status" })`Running`,
    succeeded: gt`Last run succeeded`,
    idle: task.enabled ? gt`Never run` : gt`Paused`,
  }[health];
  const details = [
    row.projectName === null ? null : { key: "project", node: row.projectName },
    {
      key: "schedule",
      node: scheduleLabel(
        task.schedule,
        timestampFormat,
        row.timeZone,
        task.nextRunAt,
        messages,
        locale,
      ),
    },
    task.gateScript ? { key: "gate", node: gt`Gated` } : null,
    task.lastRunAt === null
      ? null
      : {
          key: "ran",
          node: (
            <T>
              ran <RelativeTime timestamp={task.lastRunAt} />
            </T>
          ),
        },
  ].filter((detail) => detail !== null);
  return (
    <div data-testid="board-job-row">
      <div className="flex min-w-0 items-start gap-2 rounded-md px-3 py-2.5 hover:bg-accent/60">
        <SharedTooltipTrigger
          side="bottom"
          className="max-w-96 whitespace-pre-wrap"
          label={healthLabel}
          render={
            <span
              role="img"
              aria-label={healthLabel}
              className="flex h-5 w-4 shrink-0 items-center justify-center"
            />
          }
        >
          <span className={cn("size-2 rounded-full", DOT_CLASS[health])} />
        </SharedTooltipTrigger>
        <span className="flex min-w-0 flex-1 flex-col gap-1 @md/rows:flex-row @md/rows:gap-2">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className={cn("line-clamp-2 text-sm leading-5", !task.enabled && "opacity-64")}>
              {task.title}
            </span>
            <span className="wrap-anywhere text-2xs text-muted-foreground">
              {details.map((detail, index) => (
                <Fragment key={detail.key}>
                  {index === 0 ? null : " · "}
                  <span className="inline-block max-w-full">{detail.node}</span>
                </Fragment>
              ))}
            </span>
          </span>
          <span className="-ms-3 flex shrink-0 items-center gap-1 @md/rows:ms-0">
            <ScheduledTaskDeliverySelect environmentId={environmentId} task={task} />
            <RunJobNowButton environmentId={environmentId} task={task} />
            <IconAction
              label={gt`Edit ${{ title: task.title }} in Settings`}
              onClick={() =>
                void navigate({
                  to: "/settings/scheduled-tasks",
                  search: { environmentId, taskId: task.id },
                })
              }
            >
              <PencilIcon />
            </IconAction>
          </span>
        </span>
      </div>
    </div>
  );
}

function RunJobNowButton(props: { environmentId: EnvironmentId; task: ScheduledTask }) {
  const gt = useGT();
  const { environmentId, task } = props;
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const run = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "board scheduled task run now",
  });
  const [busy, setBusy] = useState(false);
  if (task.schedule.type === "webhook") return null;
  const runNow = async () => {
    if (busy || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    setBusy(true);
    const result = await run({ environmentId, input: { id: task.id } });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not run scheduled task`,
          description: String(squashAtomCommandFailure(result)),
        }),
      );
    }
  };
  return (
    <IconAction
      data-acts
      label={
        task.gateScript
          ? gt`Run ${{ title: task.title }} now without checking the gate`
          : gt`Run ${{ title: task.title }} now`
      }
      disabled={busy || !canOperate || task.lastRunStatus === "running"}
      onClick={() => void runNow()}
    >
      <PlayIcon />
    </IconAction>
  );
}
