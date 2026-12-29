import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { WorkflowQuestion } from "@t3tools/contracts/workflow";

import { useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { nextFileRevealRequestId } from "~/rightPanelStore";
import { readProject, useQuietThreadShellSelector } from "~/state/entities";

import { WorkflowFileDialog, type WorkflowFile } from "./WorkflowFileDialog";

// The server reads a whole path without looking at the thread that must come with it.
const NO_THREAD = ThreadId.make("workflow-run");

const folderOf = (shell: EnvironmentThreadShell | null) =>
  shell === null
    ? undefined
    : (shell.worktreePath ??
      readProject({ environmentId: shell.environmentId, projectId: shell.projectId })
        ?.workspaceRoot);

/** The question's thread, when it is on the machine of its run, where the run's files are. */
export const workflowThreadHere = ({ thread }: Pick<WorkflowQuestion, "thread">): string | null =>
  thread === null || thread.environmentId !== null ? null : thread.threadId;

/** What a workflow's question or agent says, with its files read from the machine they are on. */
export function WorkflowText(props: {
  readonly text: string;
  readonly environmentId: EnvironmentId;
  /** The thread it comes from, when that is on the same machine. */
  readonly threadId: string | null;
  readonly className: string;
}) {
  const threadRef = scopeThreadRef(
    props.environmentId,
    props.threadId === null ? NO_THREAD : ThreadId.make(props.threadId),
  );
  const folder = useQuietThreadShellSelector(threadRef, folderOf);
  const [file, setFile] = useState<WorkflowFile | null>(null);
  return (
    <>
      <ChatMarkdown
        text={props.text}
        cwd={folder}
        filesEnvironmentId={props.environmentId}
        mediaThreadRef={threadRef}
        onOpenFileInPanel={(path, line) =>
          setFile({ path, line, revealRequestId: nextFileRevealRequestId() })
        }
        className={props.className}
      />
      <WorkflowFileDialog threadRef={threadRef} folder={folder} file={file} onChange={setFile} />
    </>
  );
}
