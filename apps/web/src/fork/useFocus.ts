import { useEffect } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";

import { boardAskState } from "./board.logic";
import { useBoardData } from "./boardData";
import {
  EMPTY_FOCUS_QUEUE,
  focusReason,
  focusWaiting,
  reconcileFocusQueue,
  splitFocus,
  type FocusRow,
} from "./focus.logic";
import { useFocusOutbox } from "./focusOutbox";
import { useFocusStore, writeFocusQueue } from "./focusView";
import { inboxClosedDay, isClosedAsk, type InboxModel } from "./inbox.logic";
import { useActiveSpaceViewKey } from "./inboxView";
import { sharedResult } from "./sharedResult";
import { useInbox } from "./useInbox";

const splitShown = sharedResult((model: InboxModel, now: number, kept: string) =>
  splitFocus(model, now, kept === "" ? [] : kept.split("\n")),
);

/** An answered request its thread still lists after this is asked again: the answer didn't take. */
const ACTED_MS = 60_000;

/**
 * The shown Space's Focus: today's rows in the order its sitting keeps them, what can wait, and
 * the replies to read. Before the Inbox's picks, so a filter left on hides no decision. The page,
 * the sidebar's count and the end state all read this one.
 */
export function useFocus(active: boolean) {
  const { all, data, space } = useInbox(active);
  const board = useBoardData(active);
  const { environments } = useEnvironments();
  const connected: ReadonlyArray<string> = useConnectedEnvironmentIds();
  const spaceKey = useActiveSpaceViewKey() ?? "";
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const stored = useFocusStore((state) => state.queues[spaceKey]) ?? EMPTY_FOCUS_QUEUE;
  const acted = useFocusStore((state) => state.acted);
  const split = splitShown(all, now, focusWaiting(stored).join("\n"));
  const { wait } = split;
  // A request answered here is over, though its thread takes a moment to say so.
  const entries = useFocusOutbox((state) => state.entries);
  const given = new Set(entries.flatMap((entry) => (entry.left ? [entry.key] : [])));
  const today = split.today.filter(
    (row) => !given.has(row.key) && !(now - (acted[row.key] ?? 0) < ACTED_MS),
  );
  const unsure = (key: string) => {
    // A request's key starts with its thread's environment (inboxRequestKey), an ask's never does.
    const environmentId = key.slice(0, Math.max(0, key.indexOf(":")));
    return environments.some((entry) => entry.environmentId === environmentId)
      ? !connected.includes(environmentId)
      : boardAskState(board, key) === "unknown";
  };
  const queue = reconcileFocusQueue(stored, today, unsure);
  // Until every Board has answered once, asks still arrive in no order of their own. A slow one is
  // waited for only so long (FocusPage).
  const started = useFocusStore((state) => state.started);
  // The app also lists its threads a moment before it may read a Board, and a sitting begun then
  // would put every request ahead of the urgent asks.
  const early = board.machines === 0 && board.data === null && stored.order.length === 0;
  const pending =
    early ||
    board.unanswered.length > 0 ||
    (board.data === null &&
      board.loading &&
      board.lastFetchedAt === null &&
      board.failed.length === 0);
  const startable = early || board.data !== null;
  const ready = active && (!pending || (started && startable));
  const changed = ready && queue !== stored;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the sitting's order, which the next read of the Inbox is laid over
  useEffect(() => {
    if (changed) writeFocusQueue(spaceKey, queue);
  }, [changed, queue, spaceKey]);
  const rows = new Map<string, FocusRow>([...split.today, ...wait].map((row) => [row.key, row]));
  const waiting = focusWaiting(queue).flatMap((key) => rows.get(key) ?? []);
  return {
    all,
    data,
    space,
    board,
    now,
    spaceKey,
    queue,
    rows,
    ready,
    /** Waiting on a machine, with something to show if it takes too long. */
    slow: active && !ready && startable,
    /** Today's rows still to do, in order. */
    today: waiting,
    wait,
    replies: all.replies,
    urgent: waiting.filter((row) => focusReason(row, now) === "urgent"),
  };
}

export type FocusModel = ReturnType<typeof useFocus>;

/**
 * How many decisions were made today: asks that closed, answers a bot is still acting on, and what
 * this sitting is done with, less what it only snoozed. A request leaves no answer behind, so the
 * ones answered here count by when they went out.
 */
export function focusClearedToday(
  focus: FocusModel,
  acted: Readonly<Record<string, number>>,
  now: Date,
): number {
  const { all, queue, space } = focus;
  const today = (at: string | null) => at !== null && inboxClosedDay(at, now) === "today";
  const actedToday = (key: string) => today(new Date(acted[key]!).toISOString());
  const snoozed = new Set(all.snoozed.map((entry) => entry.key));
  return new Set([
    ...all.closed.flatMap((entry) => (isClosedAsk(entry) && today(entry.at) ? [entry.key] : [])),
    ...[...all.inflight.acting, ...all.inflight.stuck].flatMap((entry) =>
      today(entry.sent?.sentAt ?? null) ? [entry.key] : [],
    ),
    ...queue.done.filter(
      (key) => !snoozed.has(key) && (acted[key] === undefined || actedToday(key)),
    ),
    ...Object.keys(acted).filter(
      (key) =>
        actedToday(key) &&
        (space === null ||
          [...space.requestThreadKeys].some((thread) => key.startsWith(`${thread}:`))),
    ),
  ]).size;
}
