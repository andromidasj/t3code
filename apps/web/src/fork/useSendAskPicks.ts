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
import { useLayoutEffect, useRef } from "react";

import { planAdvanceToNextThread } from "~/advanceToNextThread";
import { useStableCallback } from "~/hooks/useStableCallback";
import { newMessageId } from "~/lib/utils";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "~/types";

import { boxInUse } from "./askFromMessage";
import { askPanelKey, setAskProblem } from "./askPanelStore";
import { hasAskAnswers, takeAskPicks } from "./askPicks";
import { startCheckedTurn } from "./checkedTurn";
import { showMoment } from "./threadsInboxAdvance";

/** How the thread's composer is set to run its next message. */
export interface AskTurnSettings {
  readonly runtimeMode: RuntimeMode;
  /** Saves it to the thread, as an ordinary send does first. */
  readonly save: (createdAt: string) => Promise<AtomCommandResult<void, unknown>>;
}

/**
 * Sends the answers of the thread shown as one message of their own, behind whatever its bot is
 * doing. What the message box holds never goes along. `next` then goes on to the next thread that
 * needs the user, unless they left meanwhile or something they filled in is still here.
 */
export function useSendAskPicks(
  shown: ScopedThreadRef | null,
  settings: AskTurnSettings,
): (next: boolean) => void {
  const messages = useMessages();
  const startTurn = useOrchestrationCommand(startCheckedTurn, { reportFailure: false });
  const shownKey = shown === null ? null : askPanelKey(shown);
  const shownRef = useRef(shownKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells a send that lands later whether its thread still shows
  useLayoutEffect(() => {
    shownRef.current = shownKey;
    return () => {
      shownRef.current = null;
    };
  }, [shownKey]);
  return useStableCallback((next: boolean) => {
    const ref = shown;
    const picks = ref === null ? null : takeAskPicks(ref);
    if (ref === null || picks === null) return;
    const key = askPanelKey(ref);
    const advance = next ? planAdvanceToNextThread(ref) : null;
    showMoment({ kind: "sending" });
    const fail = (reason: string | null) => {
      setAskProblem(key, reason ?? messages(msg("The answer couldn't be sent. Try again.")));
      return false;
    };
    const dropped = () =>
      fail(
        messages(
          msg(
            "The connection dropped, so your answer may not have arrived. Try again: it won't go out twice.",
          ),
        ),
      );
    const failed = (result: AsyncResult.Failure<unknown, unknown>) =>
      isAtomCommandInterrupted(result)
        ? dropped()
        : fail(thrownErrorMessage(squashAtomCommandFailure(result), messages));
    const send = async () => {
      const createdAt = new Date().toISOString();
      const saved = await settings.save(createdAt);
      if (saved._tag === "Failure") return failed(saved);
      const attachments = await picks.attachments(messages).catch(() => null);
      if (attachments === null) return false;
      const messageId = newMessageId();
      const result = await startTurn({
        environmentId: ref.environmentId,
        input: {
          check: () => picks.check(messageId),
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
      if (result._tag === "Failure") {
        const landed = await picks.landed(messageId);
        if (landed === null) return dropped();
        if (!landed) return failed(result);
      }
      picks.sent(messageId);
      return true;
    };
    void send()
      .finally(picks.end)
      .then((sent) => {
        const here = shownRef.current === key;
        const inUse = boxInUse(ref);
        // "Sent" beside a message still in the box would read as said of that.
        if (!sent || (here && inUse)) showMoment(null);
        else if (advance !== null && here && !hasAskAnswers(ref)) advance();
        else showMoment({ kind: "sent" });
      });
  });
}
