import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { HandoffRequestItem } from "@t3tools/client-runtime/handoff-request";
import type { EnvironmentId } from "@t3tools/contracts";
import { create } from "zustand";

import { openPillRequest } from "./statusPill";

interface MoveAttempt {
  readonly sending: boolean;
  readonly error: string | null;
}

const IDLE: MoveAttempt = { sending: false, error: null };

const useMoveAttempts = create<Readonly<Record<string, MoveAttempt>>>(() => ({}));

/** A move under way and why the last one failed, for a card the pill may fold before it ends. */
export function useMoveAttempt(environmentId: EnvironmentId, item: HandoffRequestItem) {
  const threadKey = scopedThreadKey(scopeThreadRef(environmentId, item.threadId));
  const key = `${threadKey}\n${item.id}`;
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
      if (error !== null) openPillRequest(threadKey, item.id);
    },
  };
}
