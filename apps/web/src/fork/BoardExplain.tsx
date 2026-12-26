import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { MessageCircleQuestionIcon } from "lucide-react";
import { useState } from "react";
import { useSideChat } from "~/components/chat/useSideChat";
import { Button } from "~/components/ui/button";
import { useQuietThreadShell } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { DEFAULT_RUNTIME_MODE } from "~/types";
import { plainBoardText, type BoardThreadRef } from "./board.logic";
import type { BoardItem } from "./boardData";

export function BoardExplain({
  target,
  item,
  panelRef,
}: {
  target: BoardThreadRef;
  item: BoardItem;
  panelRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const parent = scopeThreadRef(
    EnvironmentId.make(target.environmentId),
    ThreadId.make(target.threadId),
  );
  const thread = useQuietThreadShell(parent);
  const env = useEnvironment(parent.environmentId);
  const canOperate = useEnvironmentScope(parent.environmentId, AuthOrchestrationOperateScope);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const available =
    canOperate &&
    env?.serverConfig?.environment.capabilities.sideChats === true &&
    thread &&
    !thread.lineage.sideChat &&
    thread.lineage.relationshipToParent !== "subagent" &&
    !thread.source.delegatedFrom &&
    !thread.deletedAt &&
    !thread.archivedAt;
  const chat = useSideChat({
    threadRef: available ? parent : null,
    readSettings: () => ({
      runtimeMode: thread?.runtimeMode ?? DEFAULT_RUNTIME_MODE,
      modelSelection: thread?.modelSelection ?? undefined,
    }),
    onError: setError,
    panelRef: panelRef ?? undefined,
  });
  if (!available || !panelRef) return null;
  const explain = async () => {
    setError(null);
    setPending(true);
    const question = gt`Explain this Board item in plain language. What is the goal, what decision do I need to make, and what changes with each choice? Only explain. I am not giving approval or asking for changes.`;
    const draft = [
      question,
      item.id,
      plainBoardText(item.ask),
      plainBoardText(item.summary),
      ...item.options.map((option) => option.label),
    ]
      .filter(Boolean)
      .join("\n");
    await chat.openDraftAsync(draft);
    setPending(false);
  };
  return (
    <>
      <Button
        size="xs"
        variant="outline"
        disabled={pending}
        onClick={() => void explain()}
        title={gt`Draft a question in a side chat`}
      >
        <MessageCircleQuestionIcon />
        {gt`Explain this`}
      </Button>
      {error && (
        <span role="alert" className="text-destructive-foreground text-xs">
          {error}
        </span>
      )}
    </>
  );
}
