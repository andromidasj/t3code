import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";

import { usePreparingComposerImageStore } from "~/components/chat/preparingComposerImages";
import { useComposerDraftStore } from "~/composerDraftStore";
import { discardComposerDraft } from "~/lib/discardComposerDraft";

import { askPanelKey, discardAskDrafts, readAskDrafts, useAskPanelStore } from "./askPanelStore";
import { useForkSettings } from "./forkSettings";
import { useSidebarSpaceId } from "./sidebarSpace";
import { threadAskCache, useSendingAsksStore } from "./threadAskStore";
import { threadsInboxSpace } from "./threadsInboxMode";

const draftedThreads = () =>
  Object.keys(useAskPanelStore.getState()).filter((key) => readAskDrafts(key).length > 0);

// Changes only as a thread's panel comes to hold an answer or none, so typing wakes no row.
const useDraftedThreads = create<{ readonly keys: ReadonlySet<string> }>(() => ({
  keys: new Set(draftedThreads()),
}));

function sync(): void {
  const { keys } = useDraftedThreads.getState();
  const next = draftedThreads();
  if (next.length === keys.size && next.every((key) => keys.has(key))) return;
  useDraftedThreads.setState({ keys: new Set(next) });
}

useAskPanelStore.subscribe(sync);
useSendingAsksStore.subscribe(sync);
threadAskCache.subscribe(sync);
usePreparingComposerImageStore.subscribe(sync);
useComposerDraftStore.subscribe((next, previous) => {
  if (next.draftsByThreadKey !== previous.draftsByThreadKey) sync();
});

/**
 * Whether the thread's panel holds an answer to an open ask that hasn't been sent, in a list of a
 * Space that shows the panel.
 */
export function useThreadHasAskDraft(ref: ScopedThreadRef | null): boolean {
  const key = ref === null ? null : askPanelKey(ref);
  const held = useDraftedThreads(({ keys }) => key !== null && keys.has(key));
  const settings = useForkSettings();
  const spaceId = useSidebarSpaceId();
  return held && threadsInboxSpace(settings, spaceId) !== null;
}

/** Discards the thread's unsent message, and its answers where the row shows them, with one Undo. */
export const discardThreadDraft = (ref: ScopedThreadRef, answers: boolean): void =>
  discardComposerDraft(ref, answers ? discardAskDrafts(askPanelKey(ref)) : null);
