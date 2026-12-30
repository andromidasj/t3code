import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, useMessages } from "gt-react";

import { planAdvanceToNextThread } from "~/advanceToNextThread";
import { useStableCallback } from "~/hooks/useStableCallback";
import { newMessageId } from "~/lib/utils";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "~/types";

import { askPanelKey, setAskProblem } from "./askPanelStore";
import { takeAskPicks } from "./askPicks";
import { startCheckedTurn } from "./checkedTurn";
import { showMoment } from "./threadsInboxAdvance";

/** How the thread's composer is set to run its next message. */
export interface AskTurnSettings {
  readonly runtimeMode: RuntimeMode;
  /** Saves it to the thread, as an ordinary send does first. */
  readonly save: (createdAt: string) => Promise<AtomCommandResult<void, unknown>>;
}

/**
 * Sends the thread's picked answers as one message of their own, behind whatever its bot is
 * doing, then goes on to the next thread that needs the user, unless they left meanwhile or have
 * something in the message box, which never goes along.
 */
export function useSendAskPicks(
  ref: ScopedThreadRef,
  settings: AskTurnSettings,
  isShown: () => boolean,
  isBoxInUse: () => boolean,
): () => void {
  const messages = useMessages();
  const startTurn = useOrchestrationCommand(startCheckedTurn, { reportFailure: false });
  return useStableCallback(() => {
    const picks = takeAskPicks(ref);
    if (picks === null) return;
    const advance = planAdvanceToNextThread(ref);
    showMoment({ kind: "sending" });
    const fail = (result: AsyncResult.Failure<unknown, unknown>) => {
      const reason = isAtomCommandInterrupted(result)
        ? messages(
            msg(
              "The connection dropped, so your answer may not have arrived. Try again: it won't go out twice.",
            ),
          )
        : thrownErrorMessage(squashAtomCommandFailure(result), messages);
      setAskProblem(
        askPanelKey(ref),
        reason ?? messages(msg("The answer couldn't be sent. Try again.")),
      );
      return false;
    };
    const send = async () => {
      const createdAt = new Date().toISOString();
      const saved = await settings.save(createdAt);
      if (saved._tag === "Failure") return fail(saved);
      const attachments = await picks.attachments(messages).catch(() => null);
      if (attachments === null) return false;
      const messageId = newMessageId();
      picks.going(messageId);
      const result = await startTurn({
        environmentId: ref.environmentId,
        input: {
          check: picks.check,
          turn: {
            threadId: ref.threadId,
            message: { messageId, role: "user", text: picks.text(), attachments },
            createdAt,
            runtimeMode: settings.runtimeMode,
            interactionMode: DEFAULT_INTERACTION_MODE,
            dispatchMode: "queue",
            // Checked just now, so it goes out now or not at all.
            resendAfterSocketLoss: false,
          },
        },
      });
      if (result._tag === "Success" && !result.value) return false;
      if (result._tag === "Failure" && !(await picks.landed(messageId))) return fail(result);
      picks.sent(messageId);
      return true;
    };
    void send()
      .finally(picks.end)
      .then((sent) => {
        // "Sent" beside a message still in the box would read as said of that.
        if (!sent || (isShown() && isBoxInUse())) showMoment(null);
        else if (advance !== null && isShown()) advance();
        else showMoment({ kind: "sent" });
      });
  });
}
