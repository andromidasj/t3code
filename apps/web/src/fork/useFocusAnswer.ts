import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";

import { matchDeskProjects, type BoardItemRow } from "./board.logic";
import {
  boardAnswerChoices,
  boardAnswerPlaceGone,
  boardDestinationKey,
  boardItemRouting,
  boardRoutingRefs,
  resolveBoardAnswerTarget,
  type BoardAnswerDestination,
} from "./boardAnswer.logic";
import {
  boardAnswerSending,
  toastBoardSendFailure,
  useSendBoardAnswer,
  type BoardAnswerSendResult,
} from "./boardAnswerSend";
import { catchUpBoard } from "./boardData";
import { readBoardNewThread } from "./boardNewThread";
import {
  boardSentAsk,
  findBoardSentAnswer,
  recordBoardSentAnswer,
  useBoardAnswerRoute,
  useBoardSentAnswers,
} from "./boardSentAnswers";
import { useBoardThreads } from "./boardThreads";
import { holdAnswer, releaseHeldAnswer, useFocusHold } from "./focusHold";
import { focusPageActions, noteFocusSent } from "./focusView";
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
  const gone = boardAnswerPlaceGone(routing);
  const placed = gone ? null : found;
  return {
    target,
    /** Null when the ask names nowhere to send answers, or somewhere that is gone. */
    placed,
    /** Its thread is gone; `instead` is where answers can go once the user says so. */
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
  const sendAnswer = useSendBoardAnswer();
  const [sentAnswers, setSentAnswers] = useBoardSentAnswers();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sent = findBoardSentAnswer(sentAnswers, row.key, row.item);
  const held = useFocusHold((state) => (state.held?.key === row.key ? state.held.answer : null));
  const leaving = useFocusHold((state) => state.going.includes(row.key));
  const open = sent === null && row.item.status !== "working" && held === null && !leaving;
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

  /** Sends the answer held for a moment, as it read at the press; false leaves the ask unanswered. */
  const deliver = async (
    answer: string,
    target: NonNullable<typeof placed>,
    recheck: () => string | null,
    space: string | null,
  ): Promise<boolean> => {
    await catchUpBoard(row.desk.environmentId ?? null);
    const changed = recheck();
    const result: BoardAnswerSendResult =
      changed !== null
        ? { kind: "blocked", message: changed }
        : await sendAnswer({ itemKey: row.key, item: row.item, target, text: answer, recheck });
    if (result.kind !== "sent") {
      toastBoardSendFailure(result, gt);
      return false;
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
    noteFocusSent(row.key, space);
    return true;
  };

  /** Resolves to why nothing is sent, for a surface that shows no `error` of its own. */
  const send = async (answer: string): Promise<string | null> => {
    // Read synchronously: a second press can come before the first one renders.
    if (going.current || pending !== null) return null;
    if (!open || boardAnswerSending(row.key)) {
      const busy = gt`Another answer for this ask is still sending.`;
      setError(busy);
      return busy;
    }
    if (placed === null || !connected) {
      return destination.gone
        ? gt`The thread this answer was for is gone. Pick where it should go.`
        : placed === null
          ? gt`Nowhere to send answers yet`
          : gt`Its machine is offline. Your answer can go once it is back.`;
    }
    going.current = true;
    const space = readActiveSpaceViewKey();
    // The settings a new thread would start with now, which can be changed while the answer is held.
    const setup = () =>
      placed.kind === "new"
        ? JSON.stringify(
            readBoardNewThread(
              row.key,
              EnvironmentId.make(placed.environmentId),
              ProjectId.make(placed.projectId),
            ),
          )
        : null;
    const pressed = setup();
    const unchanged = boardAnswerRecheck(row, environments, gt);
    const recheck = () =>
      setup() === pressed
        ? unchanged()
        : gt`The new thread's settings changed. Check them, then send it again.`;
    setPending(answer);
    setError(null);
    await catchUpBoard(row.desk.environmentId ?? null);
    going.current = false;
    setPending(null);
    const changed = recheck();
    if (changed !== null) {
      if (mounted.current) {
        setError(changed);
        return changed;
      }
      toastBoardSendFailure({ kind: "blocked", message: changed }, gt);
      return null;
    }
    holdAnswer(row.key, answer, () => deliver(answer, placed, recheck, space));
    // Left meanwhile: Undo shows nowhere, so nothing is held for it.
    if (focusPageActions() === null || readActiveSpaceViewKey() !== space) releaseHeldAnswer();
    else onSent();
    return null;
  };
  return { send, sent, held, pending, error, locked, open };
}
