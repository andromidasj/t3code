import type { useGT } from "gt-react";

import { toastManager } from "~/components/ui/toast";

import type { BoardItemRow } from "./board.logic";
import { boardAnswerPreview } from "./boardAnswer.logic";
import {
  abandonBoardAnswer,
  boardAnswerSending,
  type BoardAnswerSendResult,
  type useSendBoardAnswer,
} from "./boardAnswerSend";
import { catchUpBoard } from "./boardData";
import { enterOutbox } from "./focusOutbox";
import { readFocusTab } from "./focusView";
import { hasInboxReply, saveReply } from "./inboxReply";

type SendInput = Parameters<ReturnType<typeof useSendBoardAnswer>>[0];

/**
 * Sends an ask's message. In Focus it takes its place in line at once, as `send` reads it now, and
 * goes out in its turn over a Board just read; the list sends at once. `send` also keeps what was
 * sent, so the ask is never seen as neither on its way nor answered.
 */
export async function sendBoardMessage(
  input: {
    readonly row: BoardItemRow;
    /** As the user gave it; null for a move, whose message is the Board's own wording. */
    readonly answer: string | null;
    /** Why it can't go where it was going any more, or null. */
    readonly recheck: () => string | null;
    readonly gt: ReturnType<typeof useGT>;
    /** Waits its moment first, with its card left behind. */
    readonly hold?: boolean;
    /** It has files, or a new thread to set up. */
    readonly slow?: boolean;
    /** Its time ran out, whatever becomes of it. */
    readonly onLate?: () => void;
  },
  send: (inLine: Pick<SendInput, "turn" | "recheck">) => Promise<BoardAnswerSendResult>,
): Promise<BoardAnswerSendResult> {
  const { row, answer, recheck, gt } = input;
  if (!readFocusTab("needs")) return send({});
  if (boardAnswerSending(row.key)) return { kind: "skipped" };
  const turn = enterOutbox({
    key: row.key,
    answer: answer ?? "",
    hold: input.hold === true,
    slow: input.slow === true,
    onLate: (started) => {
      abandonBoardAnswer(row.key);
      input.onLate?.();
      const draft = answer !== null && input.hold === true && !hasInboxReply(row.key);
      if (draft) saveReply(row.key, answer);
      toastManager.add({
        type: "error",
        title:
          answer === null
            ? gt`Moving this ask took too long`
            : gt`“${{ answer: boardAnswerPreview(answer) }}” took too long to send`,
        description: started
          ? gt`It may still have gone out. Check its thread before you answer again.`
          : draft
            ? gt`Nothing was sent. It is kept as a draft.`
            : gt`Nothing was sent.`,
      });
    },
  });
  if (turn === null) return { kind: "skipped" };
  const refresh = () => catchUpBoard(row.desk.environmentId ?? null);
  let sent = false;
  try {
    const result = await send({ turn: { ...turn, refresh }, recheck });
    sent = result.kind === "sent";
    return result;
  } finally {
    turn.end(sent);
  }
}
