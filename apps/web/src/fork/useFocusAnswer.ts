import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { useState } from "react";

import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";

import { matchDeskProjects, type BoardItemRow } from "./board.logic";
import {
  boardAnswerChoices,
  boardAnswerNeedsPlace,
  boardDestinationKey,
  boardItemRouting,
  boardRoutingRefs,
  resolveBoardAnswerTarget,
  type BoardAnswerDestination,
} from "./boardAnswer.logic";
import { boardAnswerSending, toastBoardSendFailure, useSendBoardAnswer } from "./boardAnswerSend";
import { catchUpBoard } from "./boardData";
import {
  boardSentAsk,
  findBoardSentAnswer,
  recordBoardSentAnswer,
  useBoardAnswerRoute,
  useBoardSentAnswers,
} from "./boardSentAnswers";
import { useBoardThreads } from "./boardThreads";
import { useOutboxEntry } from "./focusOutbox";
import { sendBoardMessage } from "./focusSend";
import { noteFocusSent } from "./focusView";
import { readActiveSpaceViewKey } from "./inboxView";
import { boardAnswerRecheck } from "./useInbox";

/** Where an ask's answers go now, and a way to send them elsewhere (as BoardItemAnswer has it). */
export function useAskDestination(row: BoardItemRow) {
  const { environments } = useEnvironments();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const connectedIds: ReadonlyArray<string> = useConnectedEnvironmentIds();
  const [override, setOverride] = useBoardAnswerRoute(row.key, row.item.thread);
  const findThread = useBoardThreads(boardRoutingRefs(row, override));
  const routing = boardItemRouting(row, override, { environments, projects, threads, findThread });
  const target = resolveBoardAnswerTarget(routing);
  const usual = resolveBoardAnswerTarget({ ...routing, override: null });
  const found = target.kind === "thread" || target.kind === "new" ? target : null;
  const gone = boardAnswerNeedsPlace(routing);
  const { deskProject } = routing;
  const placed = gone ? null : found;
  return {
    target,
    /** Null when the ask names nowhere to send answers, or somewhere that is gone. */
    placed,
    /** A new thread starts in the desk's own project, so it is named after the desk. */
    inDesk:
      placed?.kind === "new" &&
      deskProject !== null &&
      boardDestinationKey(placed) === boardDestinationKey(deskProject),
    /** Its thread is gone and its desk has no place; `instead` takes answers once the user says so. */
    gone,
    instead: gone ? found : null,
    connected: placed !== null && connectedIds.includes(placed.environmentId),
    environmentId: placed === null ? null : EnvironmentId.make(placed.environmentId),
    overridden: override !== null,
    readChoices: () => boardAnswerChoices(routing, matchDeskProjects(row.desk, projects), threads),
    pick: (destination: BoardAnswerDestination | null) =>
      setOverride(
        destination !== null &&
          !gone &&
          (usual.kind === "thread" || usual.kind === "new") &&
          boardDestinationKey(destination) === boardDestinationKey(usual)
          ? null
          : destination,
      ),
  };
}

/**
 * Sends an ask's option from Focus: in line at the press, as the ask read and where it goes, and
 * held a moment there. One that can't go once its turn comes brings its ask back and says why.
 */
export function useFocusAnswer(
  row: BoardItemRow,
  destination: ReturnType<typeof useAskDestination>,
  onSent: () => void,
) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const sendAnswer = useSendBoardAnswer();
  const [sentAnswers, setSentAnswers] = useBoardSentAnswers();
  const [error, setError] = useState<string | null>(null);
  const sent = findBoardSentAnswer(sentAnswers, row.key, row.item);
  const entry = useOutboxEntry(row.key);
  const given = entry?.left === true ? entry.answer : null;
  const open = sent === null && row.item.status !== "working" && given === null;
  const { placed, connected } = destination;

  /** Why it wasn't taken, for a surface that shows no `error` of its own; null once it was. */
  const send = (answer: string): string | null => {
    const refuse = (reason: string) => {
      setError(reason);
      return reason;
    };
    // Read now: a second press can come before the first one renders, or from another card.
    if (boardAnswerSending(row.key)) return null;
    if (!open) return refuse(gt`This ask is already answered.`);
    if (placed === null) return refuse(gt`Nowhere to send answers yet`);
    if (!connected) return refuse(gt`Its machine is offline. Your answer can go once it is back.`);
    const recheck = boardAnswerRecheck(row, environments, gt);
    const blocked = recheck();
    if (blocked !== null) {
      void catchUpBoard(row.desk.environmentId ?? null);
      return refuse(blocked);
    }
    setError(null);
    const space = readActiveSpaceViewKey();
    const slow = placed.kind === "new";
    const line = { row, answer, recheck, gt, hold: true, slow };
    void sendBoardMessage(line, async (turn) => {
      const input = { itemKey: row.key, item: row.item, target: placed, text: answer };
      const result = await sendAnswer({ ...input, ...turn });
      if (result.kind === "sent") {
        setSentAnswers((current) =>
          recordBoardSentAnswer(current, row.key, {
            answer,
            ...boardSentAsk(row.item),
            sentAt: result.sentAt,
            environmentId: result.environmentId,
            threadId: result.threadId,
            messageId: result.messageId,
          }),
        );
        noteFocusSent(row.key, space);
      }
      return result;
    }).then((result) => {
      if (result.kind !== "sent") toastBoardSendFailure(result, gt);
    });
    onSent();
    return null;
  };
  return {
    send,
    sent,
    /** The option given here that is still on its way. */
    given,
    held: entry?.stage === "held",
    /** A reply or a move of this ask is on its way. */
    pending: entry !== null && given === null,
    error,
    locked: !open || entry !== null || !connected,
    open,
  };
}
