import { getMessages, msg } from "gt-react";
import type { RefObject } from "react";

import { toastManager } from "~/components/ui/toast";

import { ATTACHED_ANSWER, boardAnswerMessage } from "./boardAnswer.logic";
import { findBoardItem } from "./board.logic";
import { freshenDesk, readLatestBoardSnapshot } from "./boardData";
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
  /** The user chose Send anyway after its Board couldn't be checked. */
  readonly unchecked?: boolean;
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

/**
 * Workstreams compares a send with the Board as it is now, not as an old or failed read left it.
 * False when the ask's Board couldn't be read, so what it asks now is unknown.
 */
export async function freshBoardForSend(itemKey: string): Promise<boolean> {
  if (!readWorkstreamsMode()) return true;
  const row = findBoardItem(readLatestBoardSnapshot().data, itemKey);
  return row === null || freshenDesk(row.desk);
}

/** Says a send waits because its Board couldn't be checked, with a second press to send it. */
export async function offerSendAnyway(send: () => void): Promise<void> {
  const m = await getMessages();
  toastManager.add({
    id: "fork-board-unchecked",
    type: "warning",
    title: m(msg("The Board couldn't be checked")),
    description: m(msg("Nothing was sent. This ask may have changed since it was last read.")),
    timeout: 0,
    actionProps: {
      children: m(msg("Send anyway")),
      onClick: () => {
        closeSendAnywayOffer();
        send();
      },
    },
  });
}

export const closeSendAnywayOffer = () => toastManager.close("fork-board-unchecked");

/** Send anyway sends what was pressed and nothing else, so a change since sends nothing. */
export async function refuseSendAnyway(): Promise<void> {
  const m = await getMessages();
  toastManager.add({
    type: "info",
    title: m(msg("Nothing was sent. Check your answer, then send it again.")),
  });
}

/**
 * Why the answer must not go out after all: the ask changed, closed or moved while the send
 * prepared, said here, or its Board couldn't be checked. Null to send.
 */
export async function forkBoardAnswerBlockedAtDispatch(
  answer: ForkBoardAnswer,
): Promise<
  { readonly kind: "blocked"; readonly reason: string } | { readonly kind: "unchecked" } | null
> {
  const checked = answer.unchecked === true || (await freshBoardForSend(answer.itemKey));
  const reason = answer.blockedReason({ ownSend: true });
  if (reason !== null) {
    toastManager.add({ type: "info", title: reason });
    return { kind: "blocked", reason };
  }
  return checked ? null : { kind: "unchecked" };
}

/** `Board <id>: <text>`; an answer that is only attachments still names the item. */
export function forkBoardAnswerText(answer: ForkBoardAnswer, text: string): string {
  return boardAnswerMessage(answer.itemId, text.trim() === "" ? ATTACHED_ANSWER : text);
}
