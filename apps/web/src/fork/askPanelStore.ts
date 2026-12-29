import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";

import {
  askAfter,
  askPanelModel,
  NEW_ASK_PANEL,
  type AskPanelModel,
  type AskPanelState,
  type AskPick,
} from "./askPanel.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";
import type { OpenAsksByThread } from "./threadAskCache";
import { askVersion, type ThreadAsk } from "./threadAsks.logic";

/**
 * Each thread's picks, skips and fold, for this session only: they say what the user means to
 * send, never whether an ask is open.
 */
export const useAskPanelStore = create<Readonly<Record<string, AskPanelState>>>(() => ({}));

export const askPanelKey = (ref: ScopedThreadRef) =>
  sidebarThreadKey({ environmentId: ref.environmentId, id: ref.threadId });

const read = (key: string) => useAskPanelStore.getState()[key] ?? NEW_ASK_PANEL;

const patch = (key: string, change: Partial<AskPanelState>) =>
  useAskPanelStore.setState((all) => ({
    ...all,
    [key]: { ...(all[key] ?? NEW_ASK_PANEL), ...change },
  }));

export const openAsk = (key: string, version: string): void =>
  patch(key, { opened: version, folded: false });

export const foldAsks = (key: string, folded: boolean): void => patch(key, { folded });

/** Keeps the answer to `ask` and opens the next one left. Returns the panel as it then is. */
export function pickAsk(
  key: string,
  asks: readonly ThreadAsk[],
  ask: ThreadAsk,
  { answer, choice }: Pick<AskPick, "answer" | "choice">,
): AskPanelModel {
  const state = read(key);
  const version = askVersion(ask);
  const pick = { answer, choice, done: true, question: ask.question };
  const skipped = new Set(state.skipped);
  skipped.delete(version);
  const picks = { ...state.picks, [version]: pick };
  const opened = askAfter(askPanelModel(asks, { ...state, picks, skipped }), version);
  const next = { ...state, picks, skipped, opened };
  patch(key, next);
  return askPanelModel(asks, next);
}

/** Keeps what the user is writing to answer `ask`, and the ask open under it. */
export function writeAsk(key: string, ask: ThreadAsk, answer: string): void {
  const state = read(key);
  const version = askVersion(ask);
  const skipped = new Set(state.skipped);
  skipped.delete(version);
  const pick = { answer, choice: null, done: false, question: ask.question };
  const picks = { ...state.picks, [version]: pick };
  patch(key, { picks, skipped, opened: version });
}

export const setAskProblem = (key: string, problem: string | null): void => patch(key, { problem });

/** Drops an answer that never went out. */
export function dropPick(key: string, version: string): void {
  const { [version]: _pick, ...picks } = read(key).picks;
  patch(key, { picks });
}

/**
 * Leaves the ask open for later, with any words begun, and opens the next one left. Returns the
 * panel as it then is.
 */
export function skipAsk(key: string, asks: readonly ThreadAsk[], version: string): AskPanelModel {
  const state = read(key);
  const { [version]: was, ...others } = state.picks;
  const picks = was?.choice === null ? { ...others, [version]: { ...was, done: false } } : others;
  const skipped = new Set(state.skipped).add(version);
  const opened = askAfter(askPanelModel(asks, { ...state, picks, skipped }), version);
  const next = { ...state, picks, skipped, opened };
  patch(key, next);
  return askPanelModel(asks, next);
}

/** Forgets the picks an answer took along. */
export function clearSentPicks(key: string, asks: readonly ThreadAsk[]): void {
  const picks = { ...read(key).picks };
  for (const ask of asks) delete picks[askVersion(ask)];
  patch(key, { picks, opened: null });
}

export const readAskPanel = (key: string, asks: readonly ThreadAsk[]): AskPanelModel =>
  askPanelModel(asks, read(key));

/** The threads whose every open ask was skipped, which moving on passes over. */
export const readSkippedThreads = (asks: OpenAsksByThread): ReadonlySet<string> =>
  new Set(
    [...asks].flatMap(([key, open]) => {
      const { skipped } = read(key);
      return open.every((ask) => skipped.has(askVersion(ask))) ? [key] : [];
    }),
  );
