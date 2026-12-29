import type { RefObject } from "react";

import { toastManager } from "~/components/ui/toast";

import { ATTACHED_ANSWER, boardAnswerMessage } from "./boardAnswer.logic";
import { freshenBoards } from "./boardData";
import { readWorkstreamsMode } from "./workstreamsMode";

/** What the composer needs to answer the open Inbox item instead of sending a plain message. */
export interface ForkBoardAnswer {
  /** The item's Board key (desk/item), which holds its one in-flight send. */
  readonly itemKey: string;
  readonly itemId: string;
  /**
   * The ask was answered, or its bot at work on it, when shown: this goes out as a plain message
   * does, steering or queued, where an answer always queues.
   */
  readonly followUp: boolean;
  /**
   * Why the composer can't answer the item now, or null. `ownSend` checks again just before the
   * answer goes out, past the send's own reservation.
   */
  readonly blockedReason: (options?: { readonly ownSend?: boolean }) => string | null;
  /** Runs once the answer went out, with the thread it went to. */
  readonly onSent: (sent: {
    readonly environmentId: string;
    readonly threadId: string;
    readonly answer: string;
    readonly sentAt: string;
    readonly messageId: string;
  }) => void;
}

export type ForkBoardAnswerRef = RefObject<ForkBoardAnswer | null>;

/**
 * The item the composer answers, or null after saying why it can't. A view that hasn't
 * published its item yet blocks too, so an item's composer never sends a plain message.
 */
export function readyForkBoardAnswer(answer: ForkBoardAnswer | null): ForkBoardAnswer | null {
  const reason = answer === null ? null : answer.blockedReason();
  if (answer !== null && reason === null) return answer;
  if (reason !== null) toastManager.add({ type: "info", title: reason });
  return null;
}

/** Workstreams compares a send with the Board as it is now, not as an old or failed read left it. */
export const freshBoardForSend = async (): Promise<void> => {
  if (readWorkstreamsMode()) await freshenBoards();
};

/**
 * Why the answer must not go out after all, after saying so: the ask changed, closed or moved
 * while the send prepared. Null to send.
 */
export async function forkBoardAnswerBlockedAtDispatch(
  answer: ForkBoardAnswer,
): Promise<string | null> {
  await freshBoardForSend();
  const reason = answer.blockedReason({ ownSend: true });
  if (reason !== null) toastManager.add({ type: "info", title: reason });
  return reason;
}

/** `Board <id>: <text>`; an answer that is only attachments still names the item. */
export function forkBoardAnswerText(answer: ForkBoardAnswer, text: string): string {
  return boardAnswerMessage(answer.itemId, text.trim() === "" ? ATTACHED_ANSWER : text);
}
