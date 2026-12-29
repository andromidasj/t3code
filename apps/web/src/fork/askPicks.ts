import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg } from "gt-react";

import { askPanelKey, clearSentPicks, readAskPanel, setAskProblem } from "./askPanelStore";
import { holdAsks } from "./askSend";
import { readOpenAsks } from "./threadAskStore";
import { askAnswerMessage } from "./threadAsks.logic";
import { readThreadsInboxSpace } from "./threadsInboxMode";

const BLOCKED = {
  changed: msg("The question changed or was answered elsewhere, so nothing was sent."),
  unread: msg("Couldn't check that the question is still open, so nothing was sent. Try again."),
};
export type AskSendProblem = (typeof BLOCKED)[keyof typeof BLOCKED];

/** The thread's picked answers, taken for one message. */
export interface AskPicksSend {
  /** The message that carries them, with what the user typed along. */
  readonly text: (note: string) => string;
  /** Why they must not go out after all, read from the conversation just before they would. */
  readonly check: () => Promise<AskSendProblem | null>;
  /** Whether they reached the conversation although their send failed. */
  readonly landed: (messageId: string) => Promise<boolean>;
  readonly sent: (messageId: string) => void;
  /** Ends the send: picks that didn't go out show again. */
  readonly end: () => void;
}

const picksOf = (ref: ScopedThreadRef) => {
  if (readThreadsInboxSpace() === null) return [];
  const key = askPanelKey(ref);
  return readAskPanel(key, readOpenAsks().get(key) ?? []).answers;
};

export const hasAskPicks = (ref: ScopedThreadRef | null): boolean =>
  ref !== null && picksOf(ref).length > 0;

/** Takes the thread's picks for one message, or null with none, or while one is on its way. */
export function takeAskPicks(ref: ScopedThreadRef): AskPicksSend | null {
  const answers = picksOf(ref);
  if (answers.length === 0) return null;
  const asks = answers.map(({ ask }) => ask);
  const hold = holdAsks(ref, asks);
  if (hold === null) return null;
  const key = askPanelKey(ref);
  setAskProblem(key, null);
  let out = false;
  return {
    text: (note) => askAnswerMessage(answers, note),
    check: async () => {
      const blocked = await hold.check();
      if (blocked === null) return null;
      setAskProblem(key, BLOCKED[blocked]);
      return BLOCKED[blocked];
    },
    landed: hold.landed,
    sent: (messageId) => {
      out = true;
      clearSentPicks(key, asks);
      void hold.sent(messageId);
    },
    end: () => {
      if (!out) hold.release();
    },
  };
}
