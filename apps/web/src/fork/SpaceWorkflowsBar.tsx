import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";

import { useWorkflowEnvironmentIds } from "~/components/workflows/useWorkflowEnvironmentIds";
import { Button } from "~/components/ui/button";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { useEnvironments } from "~/state/environments";

import { SpaceTag } from "./spaceLook";
import type { SidebarSpace } from "./spaces.logic";
import { useWorkflowWaits } from "./useSpaceWorkflows";

/**
 * Says the Workflows page is narrowed to one Space, with what waits there on each machine, the
 * paused runs Needs you's questions leave out, and the way back to every run.
 */
export function SpaceWorkflowsBar(props: {
  readonly space: SidebarSpace;
  readonly environmentId: EnvironmentId | null;
  readonly runId: string | null;
  readonly onPickMachine: (environmentId: EnvironmentId) => void;
  readonly onOpenRun: (environmentId: EnvironmentId, runId: string) => void;
  readonly onShowAll: () => void;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const workflowIds = useWorkflowEnvironmentIds();
  const { bySpace, unlisted } = useWorkflowWaits();
  const machines = bySpace.get(props.space.id)?.machines ?? [];
  const label = (id: EnvironmentId) =>
    environments.find((environment) => environment.environmentId === id)?.label ?? id;
  const paused = machines.flatMap(({ environmentId, reached, paused: runs }) =>
    reached ? runs.map((run) => ({ environmentId, run })) : [],
  );
  const unreached = machines.filter((machine) => !machine.reached);
  return (
    <div
      data-testid="space-workflows-bar"
      className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-3 py-1.5 text-xs"
    >
      <span className="flex items-center gap-1">
        <SpaceTag space={props.space} />
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Show every Space's workflows`}
          onClick={props.onShowAll}
        >
          <XIcon />
        </Button>
      </span>
      {workflowIds.length > 1 ? (
        <ToggleGroup
          aria-label={gt`Machine`}
          size="sm"
          value={props.environmentId === null ? [] : [props.environmentId]}
          onValueChange={(next) => {
            const picked = workflowIds.find((id) => id === next[0]);
            if (picked !== undefined) props.onPickMachine(picked);
          }}
        >
          {workflowIds.map((id) => {
            const waits = machines.find((machine) => machine.environmentId === id);
            const count = (waits?.questions ?? 0) + (waits?.paused.length ?? 0);
            return (
              <Toggle key={id} value={id}>
                <span className="max-w-40 truncate">{label(id)}</span>
                {count > 0 ? <span className="tabular-nums opacity-70">{count}</span> : null}
              </Toggle>
            );
          })}
        </ToggleGroup>
      ) : null}
      {paused.length === 0 ? null : (
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground">{gt`Paused until you resume:`}</span>
          {paused.map(({ environmentId, run }) => (
            <Button
              key={`${environmentId}:${run.runId}`}
              size="xs"
              variant={props.runId === run.runId ? "secondary" : "outline"}
              className="max-w-64"
              onClick={() => props.onOpenRun(environmentId, run.runId)}
            >
              <span className="truncate">{run.title}</span>
            </Button>
          ))}
        </span>
      )}
      {unreached.map((machine) => (
        <span key={machine.environmentId} className="text-warning-foreground">
          {gt`${{ machine: label(machine.environmentId) }} can't be reached. Waiting there when last seen: ${{ count: machine.questions + machine.paused.length }}.`}
        </span>
      ))}
      {unlisted > 0 ? (
        <span className="text-muted-foreground">
          {gt`${{ count: unlisted }} more waiting in older runs that aren't listed here.`}
        </span>
      ) : null}
    </div>
  );
}
