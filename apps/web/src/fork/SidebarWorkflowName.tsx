import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { WorkflowIcon } from "lucide-react";

import { textDirection } from "~/textDirection";

type StepThread = Pick<EnvironmentThreadShell, "title" | "workflowRun">;

/** A step's title starts with its workflow's name unless the workflow gave it another. */
export const showsWorkflowName = ({ title, workflowRun }: StepThread) =>
  workflowRun != null && !title.startsWith(workflowRun.workflow);

export function SidebarWorkflowName({ thread }: { readonly thread: StepThread }) {
  if (thread.workflowRun == null) return null;
  const { workflow } = thread.workflowRun;
  return (
    <span
      data-row-workflow
      className="flex min-w-0 shrink-[4] items-center gap-1.5 text-secondary-label text-xs"
    >
      <WorkflowIcon aria-hidden className="size-3 shrink-0 text-icon-muted" />
      <span className="min-w-0 truncate" dir={textDirection(workflow)}>
        {workflow}
      </span>
    </span>
  );
}

export function HoverCardWorkflowStep({ thread }: { readonly thread: StepThread }) {
  if (thread.workflowRun == null) return null;
  const step = `${thread.workflowRun.workflow} · ${thread.workflowRun.step}`;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <WorkflowIcon aria-hidden className="size-3 shrink-0 stroke-muted-foreground" />
      <div className="min-w-0 truncate text-foreground/75" dir={textDirection(step)}>
        {step}
      </div>
    </div>
  );
}
