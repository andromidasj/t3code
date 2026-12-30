import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { HandoffRequestItem } from "@t3tools/client-runtime/handoff-request";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { create } from "zustand";

import { setPillOpen } from "./statusPillStore";

interface MoveAttempt {
  readonly sending: boolean;
  readonly error: string | null;
}

const IDLE: MoveAttempt = { sending: false, error: null };

const useMoveAttempts = create<Readonly<Record<string, MoveAttempt>>>(() => ({}));

const attemptKey = (threadKey: string, itemId: string) => `${threadKey}\n${itemId}`;

export function useFailedMoves(threadKey: string) {
  const attempts = useMoveAttempts();
  return (itemId: string) => (attempts[attemptKey(threadKey, itemId)]?.error ?? null) !== null;
}

/** A move under way and why the last one failed, for a card the pill may fold before it ends. */
export function useMoveAttempt(environmentId: EnvironmentId, item: HandoffRequestItem) {
  const threadKey = scopedThreadKey(scopeThreadRef(environmentId, item.threadId));
  const key = attemptKey(threadKey, item.id);
  const attempt = useMoveAttempts((attempts) => attempts[key]) ?? IDLE;
  const set = (next: MoveAttempt) => useMoveAttempts.setState({ [key]: next });
  return {
    ...attempt,
    /** False while one is under way: two clicks can land before a render. */
    begin: () => {
      if (useMoveAttempts.getState()[key]?.sending) return false;
      set({ sending: true, error: null });
      return true;
    },
    end: (error: string | null) => {
      set({ sending: false, error });
      // Opened where it is: another request the user stepped to, and may be answering, stays.
      if (error !== null) setPillOpen(threadKey, item.id, true);
    },
  };
}
