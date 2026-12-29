import type { RefObject } from "react";

import { toastManager } from "~/components/ui/toast";

import { ATTACHED_ANSWER, boardAnswerMessage } from "./boardAnswer.logic";
import { abandonBoardAnswer, boardAnswerSending, reserveBoardAnswer } from "./boardAnswerSend";
import { enterOutbox, type OutboxTurn } from "./focusOutbox";
import { readFocusTab } from "./focusView";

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
   * answer goes out, past the send's own reservation. `inLine` is for one that took its turn in
   * Focus, over a Board that has to be readable and an ask its bot has not sent back since.
   */
  readonly blockedReason: (options?: {
    readonly ownSend?: boolean;
    readonly inLine?: boolean;
  }) => string | null;
  /** Reads the ask's Board again when its copy is old, for a send in Focus. */
  readonly refresh: () => Promise<void>;
  /** What a send that ran out of time says. */
  readonly lateReason: string;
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

const reserved = new WeakMap<
  ForkBoardAnswer,
  { readonly release: () => void; readonly turn: OutboxTurn | null }
>();

/**
 * Takes the item's one in-flight answer for the composer, in Focus with its place in line; false
 * while one is on its way.
 */
export function reserveForkBoardAnswer(answer: ForkBoardAnswer): boolean {
  const { itemKey } = answer;
  if (boardAnswerSending(itemKey)) return false;
  // The composer keeps its own message until it has gone, and says what became of it.
  const onLate = () => abandonBoardAnswer(itemKey);
  const turn = readFocusTab("needs")
    ? enterOutbox({ key: itemKey, answer: "", slow: true, onLate })
    : null;
  const release = reserveBoardAnswer(itemKey);
  if (release === null) return false;
  reserved.set(answer, { release, turn });
  return true;
}

export function releaseForkBoardAnswer(answer: ForkBoardAnswer): void {
  const held = reserved.get(answer);
  reserved.delete(answer);
  held?.release();
  held?.turn?.end(true);
}

/**
 * Why the answer must not go out after all, after saying so: the ask changed, closed or moved
 * while the send prepared. Null to send. In Focus it waits for its turn first.
 */
export async function forkBoardAnswerBlockedAtDispatch(
  answer: ForkBoardAnswer,
): Promise<string | null> {
  const turn = reserved.get(answer)?.turn ?? null;
  const readReason = () => answer.blockedReason({ ownSend: true, inLine: turn !== null });
  const reason = await (async () => {
    if (turn === null) return readReason();
    if (!(await turn.ready)) return answer.lateReason;
    await answer.refresh();
    return readReason() ?? (turn.start() ? null : answer.lateReason);
  })();
  if (reason !== null) toastManager.add({ type: "info", title: reason });
  return reason;
}

/** `Board <id>: <text>`; an answer that is only attachments still names the item. */
export function forkBoardAnswerText(answer: ForkBoardAnswer, text: string): string {
  return boardAnswerMessage(answer.itemId, text.trim() === "" ? ATTACHED_ANSWER : text);
}
