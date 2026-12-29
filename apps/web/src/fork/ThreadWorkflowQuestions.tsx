import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { WorkflowIcon } from "lucide-react";

import { ComposerBanner } from "~/components/chat/ComposerBanner";
import { Button } from "~/components/ui/button";
import { textDirection } from "~/textDirection";

import { useThreadWorkflowQuestions } from "./useSpaceWorkflows";

/**
 * Points to the open workflow questions that belong to the thread, which are answered on the
 * Workflows page. They are no asks: the thread doesn't need the user for them, and no key or send
 * here takes them along.
 */
export function ThreadWorkflowQuestions({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const questions = useThreadWorkflowQuestions(threadRef);
  if (questions.length === 0) return null;
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root data-testid="thread-workflow-questions">
        {questions.map(({ environmentId, runId, name, title, spaceId, reached }) => (
          <ComposerBanner.Row key={`${runId}:${name}`}>
            <ComposerBanner.Icon>
              <WorkflowIcon />
            </ComposerBanner.Icon>
            <ComposerBanner.Content>
              <span className="shrink-0 text-muted-foreground">
                {reached
                  ? gt({ context: "a workflow run's question waits on its page" })`In Workflows`
                  : gt`In Workflows, when last seen`}
              </span>
              <span
                className="line-clamp-2 min-w-0 font-medium text-foreground"
                dir={textDirection(title)}
              >
                {title}
              </span>
            </ComposerBanner.Content>
            <ComposerBanner.Actions>
              <Button
                size="xs"
                variant="outline"
                aria-label={gt`Open in Workflows: ${{ title }}`}
                render={
                  <Link
                    to="/workflows"
                    search={{ view: "queue", env: environmentId, run: runId, space: spaceId }}
                  />
                }
              >
                {gt({ context: "go to the question" })`Open`}
              </Button>
            </ComposerBanner.Actions>
          </ComposerBanner.Row>
        ))}
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}
