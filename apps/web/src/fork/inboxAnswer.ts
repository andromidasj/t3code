import type { RefObject } from "react";

import { toastManager } from "~/components/ui/toast";

import { boardAnswerMessage } from "./boardAnswer.logic";

/** What the composer needs to answer the open Inbox item instead of sending a plain message. */
export interface ForkBoardAnswer {
  /** The item's Board key (desk/item), which holds its one in-flight send. */
  readonly itemKey: string;
  readonly itemId: string;
  /** A new thread's title: the item's ask. */
  readonly title: string;
  /** Why the composer can't answer the item now, or null. */
  readonly blockedReason: () => string | null;
  /** Runs once the answer went out, with the thread it went to. */
  readonly onSent: (sent: {
    readonly environmentId: string;
    readonly threadId: string;
    readonly answer: string;
    readonly sentAt: string;
  }) => void;
}

export type ForkBoardAnswerRef = RefObject<ForkBoardAnswer | null>;

/**
 * The item the composer answers, or null after saying why it can't. A view that hasn't
 * published its item yet blocks too, so an item's composer never sends a plain message.
 */
export function readForkBoardAnswer(ref: ForkBoardAnswerRef): ForkBoardAnswer | null {
  const answer = ref.current;
  const reason = answer === null ? null : answer.blockedReason();
  if (answer !== null && reason === null) return answer;
  if (reason !== null) toastManager.add({ type: "info", title: reason });
  return null;
}

/** `Board <id>: <text>`; an answer that is only attachments still names the item. */
export function forkBoardAnswerText(answer: ForkBoardAnswer, text: string): string {
  return boardAnswerMessage(answer.itemId, text.trim() === "" ? "(see attached)" : text);
}
