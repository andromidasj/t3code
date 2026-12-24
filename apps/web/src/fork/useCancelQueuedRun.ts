import { scopeThreadRef } from "@t3tools/client-runtime/environment";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentThreadDetails, threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";

import { forgetBoardSentMessage } from "./boardSentAnswers";

/** Cancels a queued run. If its message answered an ask, the ask waits on the user again. */
export function useCancelQueuedRun() {
  const cancel = useAtomCommand(threadEnvironment.cancelQueuedRun);
  return async (command: Parameters<typeof cancel>[0]) => {
    const { threadId, runId } = command.input;
    const messageId = appAtomRegistry
      .get(
        environmentThreadDetails.quietThreadAtom(scopeThreadRef(command.environmentId, threadId)),
      )
      ?.projection.runs.find((run) => run.id === runId)?.userMessageId;
    const result = await cancel(command);
    if (result._tag === "Success" && messageId !== undefined) forgetBoardSentMessage(messageId);
    return result;
  };
}
