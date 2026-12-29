import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";

import { useRightPanelStore } from "~/rightPanelStore";

import { readAskPanel, readSkippedThreads } from "./askPanelStore";
import { readOpenAsks } from "./threadAskStore";
import { nextNeedingKey, type ThreadNeeds } from "./threadsInbox.logic";

type InboxMomentKind =
  | { readonly kind: "sending" }
  | { readonly kind: "sent" }
  /** Nothing else needs the user; `skipped` threads have questions they left for later. */
  | { readonly kind: "clear"; readonly skipped: number };
/** What the chat shows for a moment around a send. */
export type InboxMoment = InboxMomentKind & { readonly id: number };

export const useInboxMomentStore = create<{ readonly moment: InboxMoment | null }>(() => ({
  moment: null,
}));

let moments = 0;

export const showMoment = (moment: InboxMomentKind | null): void =>
  useInboxMomentStore.setState({
    moment: moment === null ? null : { ...moment, id: (moments += 1) },
  });

export const endMoment = (id: number): void =>
  useInboxMomentStore.setState((state) => (state.moment?.id === id ? { moment: null } : state));

/**
 * Leaves `ref` for the next thread that needs the user, by the order shown when this is planned,
 * or says that none does. An ask neither answered nor skipped keeps them in the thread.
 */
export function planThreadsInboxAdvance(input: {
  readonly ref: ScopedThreadRef;
  readonly order: readonly string[];
  /** What needs the user as the send lands, not as it was planned. */
  readonly readNeeds: () => ThreadNeeds;
  readonly open: (ref: ScopedThreadRef) => void;
}): () => void {
  return () => {
    const key = scopedThreadKey(input.ref);
    const asks = readOpenAsks();
    if (readAskPanel(key, asks.get(key) ?? []).left > 0) {
      showMoment({ kind: "sent" });
      return;
    }
    const needs = input.readNeeds();
    const passedOver = readSkippedThreads(asks);
    const next = nextNeedingKey({ order: input.order, current: key, needs, passedOver });
    const nextRef = next === null ? null : parseScopedThreadKey(next);
    if (nextRef === null) {
      showMoment({
        kind: "clear",
        skipped: input.order.filter((entry) => needs.has(entry) && passedOver.has(entry)).length,
      });
      return;
    }
    const { close } = useRightPanelStore.getState();
    close(input.ref);
    close(nextRef);
    showMoment({ kind: "sent" });
    input.open(nextRef);
  };
}
