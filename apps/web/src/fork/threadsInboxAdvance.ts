import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";

import { useRightPanelStore } from "~/rightPanelStore";

import { readAskPanel, readPassedOver } from "./askPanelStore";
import { readAsksToAnswer } from "./threadAskStore";
import { nextNeedingKey, passesOver, type ThreadNeeds } from "./threadsInbox.logic";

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

/** The shown Space's list as it is when read. */
export interface ThreadsInboxShown {
  readonly spaceId: string;
  /** The rows' keys, top to bottom. */
  readonly order: readonly string[];
  readonly needs: ThreadNeeds;
}

/**
 * Leaves `ref` for the next thread that needs the user in the Space this was planned in, by its
 * list as the send lands, or says that none does. An ask neither sent nor skipped keeps them in
 * the thread, and so does another Space they went to meanwhile.
 */
export function planThreadsInboxAdvance(input: {
  readonly ref: ScopedThreadRef;
  /** Null while the shown Space's threads aren't its inbox. */
  readonly readShown: () => ThreadsInboxShown | null;
  readonly open: (ref: ScopedThreadRef) => void;
}): () => void {
  const from = input.readShown()?.spaceId;
  return () => {
    const key = scopedThreadKey(input.ref);
    const shown = input.readShown();
    if (
      shown === null ||
      shown.spaceId !== from ||
      readAskPanel(key, readAsksToAnswer(key)).rows.some((row) => row.state !== "skipped")
    ) {
      showMoment({ kind: "sent" });
      return;
    }
    const { order, needs } = shown;
    const { skipped, sent } = readPassedOver(order);
    const next = nextNeedingKey({
      order,
      current: key,
      needs,
      skipped: new Set([...skipped, ...sent]),
    });
    const nextRef = next === null ? null : parseScopedThreadKey(next);
    if (nextRef === null) {
      showMoment({
        kind: "clear",
        skipped: order.filter((entry) => passesOver(entry, needs, skipped)).length,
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
