import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { useAskFileRevisions } from "./askFiles";
import { askDrafts, askPanelModel, NEW_ASK_PANEL } from "./askPanel.logic";
import { askPanelKey, useAskPanelStore } from "./askPanelStore";
import { useOpenAsks, useSendingAsksStore } from "./threadAskStore";
import { askVersion, type ThreadAsk } from "./threadAsks.logic";

const NO_ASKS: readonly ThreadAsk[] = [];

/** A thread's open asks with what the user filled in for them; of no thread, none. */
export function useAskPanel(ref: ScopedThreadRef | null) {
  const key = ref === null ? "" : askPanelKey(ref);
  const open = useOpenAsks().get(key) ?? NO_ASKS;
  const sending = useSendingAsksStore((all) => all[key]);
  const asks = sending === undefined ? open : open.filter((ask) => !sending.has(askVersion(ask)));
  const state = useAskPanelStore((all) => all[key]) ?? NEW_ASK_PANEL;
  const versions = [...new Set([...asks.map(askVersion), ...askDrafts(state)])];
  const filesOf = useAskFileRevisions(key, versions);
  return { key, open, asks, sending, state, filesOf, model: askPanelModel(asks, state, filesOf) };
}
