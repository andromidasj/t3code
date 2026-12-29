import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";

import { matchDeskProjects, type BoardItemRow } from "./board.logic";
import {
  boardAnswerChoices,
  boardDestinationKey,
  boardItemRouting,
  boardRoutingRefs,
  resolveBoardAnswerTarget,
  type BoardAnswerDestination,
} from "./boardAnswer.logic";
import {
  toastBoardSendFailure,
  useSendBoardAnswer,
  type BoardAnswerSendResult,
} from "./boardAnswerSend";
import { useBoardData } from "./boardData";
import {
  boardSentAsk,
  findBoardSentAnswer,
  recordBoardSentAnswer,
  useBoardAnswerRoute,
  useBoardSentAnswers,
} from "./boardSentAnswers";
import { useBoardThreads } from "./boardThreads";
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
  const placed = target.kind === "thread" || target.kind === "new" ? target : null;
  return {
    target,
    /** Null when the ask and its desk name nowhere to send answers. */
    placed,
    connected: placed !== null && connectedIds.includes(placed.environmentId),
    environmentId: placed === null ? null : EnvironmentId.make(placed.environmentId),
    overridden: override !== null,
    readChoices: () => boardAnswerChoices(routing, matchDeskProjects(row.desk, projects), threads),
    pick: (destination: BoardAnswerDestination | null) =>
      setOverride(
        destination !== null &&
          (usual.kind === "thread" || usual.kind === "new") &&
          boardDestinationKey(destination) === boardDestinationKey(usual)
          ? null
          : destination,
      ),
  };
}

/**
 * Sends an ask's option from Focus's tray. The press fixes the ask as it read and where it goes: a
 * Board copy that missed a read is read again first, and an ask that changed, closed or moved
 * meanwhile sends nothing and says why.
 */
export function useFocusAnswer(
  row: BoardItemRow,
  destination: ReturnType<typeof useAskDestination>,
  onSent: () => void,
) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const { catchUp } = useBoardData(true);
  const sendAnswer = useSendBoardAnswer();
  const [sentAnswers, setSentAnswers] = useBoardSentAnswers();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sent = findBoardSentAnswer(sentAnswers, row.key, row.item);
  const open = sent === null && row.item.status !== "working";
  const { placed, connected } = destination;
  const locked = !open || pending !== null || !connected;

  const going = useRef(false);
  const mounted = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a send finishes outside React, maybe after its card closed, which can no longer say what went wrong
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const problem = (result: Exclude<BoardAnswerSendResult, { readonly kind: "sent" }>) => {
    switch (result.kind) {
      case "skipped":
        return gt`Another answer for this ask is still sending.`;
      case "no-model":
        return gt`${{ project: result.projectTitle }} has no model to start a thread with.`;
      case "blocked":
        return result.message;
      case "failed":
        return result.interrupted ? null : (result.message ?? gt`Couldn't send the answer.`);
    }
  };

  const send = async (answer: string) => {
    // Read synchronously: a second press can come before the first one renders.
    if (locked || placed === null || going.current) return;
    going.current = true;
    const recheck = boardAnswerRecheck(row, environments, gt);
    setPending(answer);
    setError(null);
    await catchUp(row.desk.environmentId ?? null);
    const changed = recheck();
    const result: BoardAnswerSendResult =
      changed !== null
        ? { kind: "blocked", message: changed }
        : await sendAnswer({
            itemKey: row.key,
            item: row.item,
            target: placed,
            text: answer,
            recheck,
          });
    going.current = false;
    setPending(null);
    if (result.kind !== "sent") {
      if (mounted.current) setError(problem(result));
      else toastBoardSendFailure(result, gt);
      return;
    }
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
    onSent();
  };
  return { send, sent, pending, error, locked, open };
}
