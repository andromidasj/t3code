import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";

import {
  askAfter,
  askPanelModel,
  NEW_ASK_PANEL,
  type AskPanelModel,
  type AskPanelState,
  type AskPick,
  type AskTry,
  type UnsentPick,
} from "./askPanel.logic";
import { dropAskFiles, readAskFiles, releaseAskFiles } from "./askFiles";
import { sidebarThreadKey } from "./sidebarHierarchy";
import { readAsksToAnswer } from "./threadAskStore";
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

const without = (versions: ReadonlySet<string>, version: string) =>
  new Set([...versions].filter((entry) => entry !== version));

const omit = <T>(record: Readonly<Record<string, T>>, versions: readonly string[]) =>
  Object.fromEntries(Object.entries(record).filter(([version]) => !versions.includes(version)));

export const readAskPanel = (
  key: string,
  asks: readonly ThreadAsk[],
  state: AskPanelState = read(key),
): AskPanelModel =>
  askPanelModel(asks, state, (version) =>
    readAskFiles(key, version).map(({ revision }) => revision),
  );

/** Keeps the change to `version`, and opens the next ask left, or stays on it when none is. */
function goOn(
  key: string,
  asks: readonly ThreadAsk[],
  version: string,
  state: AskPanelState,
): AskPanelModel {
  const next = { ...state, opened: askAfter(readAskPanel(key, asks, state), version) ?? version };
  patch(key, next);
  return readAskPanel(key, asks, next);
}

export const openAsk = (key: string, version: string): void =>
  patch(key, { opened: version, folded: false });

/** Folds the panel, or opens it: asks all left for later are then there to answer again. */
export const foldAsks = (key: string, asks: readonly ThreadAsk[], folded: boolean): void =>
  patch(
    key,
    !folded && readAskPanel(key, asks).allSkipped
      ? { folded, skipped: new Set(), opened: null }
      : { folded },
  );

/** Keeps the answer to `ask` and opens the next one left. Returns the panel as it then is. */
export function pickAsk(
  key: string,
  asks: readonly ThreadAsk[],
  ask: ThreadAsk,
  { answer, choice }: Pick<AskPick, "answer" | "choice">,
): AskPanelModel {
  const state = read(key);
  const version = askVersion(ask);
  return goOn(key, asks, version, {
    ...state,
    picks: { ...state.picks, [version]: { answer, choice, question: ask.question } },
    writing:
      choice === null ? new Set(state.writing).add(version) : without(state.writing, version),
    skipped: without(state.skipped, version),
  });
}

/** Opens the field for words of `ask`, with any written before. */
export function openWords(key: string, ask: ThreadAsk): void {
  const state = read(key);
  const version = askVersion(ask);
  const words = state.words[version] ?? { text: "", question: ask.question };
  patch(key, {
    words: { ...state.words, [version]: words },
    writing: new Set(state.writing).add(version),
    opened: version,
  });
}

/** Closes that field: its words and files stay for when it opens again, and answer nothing. */
export function closeWords(key: string, version: string): void {
  const { picks, writing } = read(key);
  patch(key, {
    picks: picks[version]?.choice === null ? omit(picks, [version]) : picks,
    writing: without(writing, version),
    opened: version,
  });
}

/** Keeps what the user is writing to answer `ask`, no answer until it is picked. */
export function writeAsk(key: string, ask: ThreadAsk, text: string): void {
  openWords(key, ask);
  const { picks, words, skipped } = read(key);
  const version = askVersion(ask);
  patch(key, {
    picks: omit(picks, [version]),
    words: { ...words, [version]: { text, question: ask.question } },
    skipped: without(skipped, version),
  });
}

export const setAskProblem = (key: string, problem: string | null): void => patch(key, { problem });

/** Notes what a message carried for each ask. */
export const tryAsks = (key: string, tried: Readonly<Record<string, AskTry>>): void =>
  patch(key, { tried: { ...read(key).tried, ...tried } });

/** Drops an answer that never went out: the choice picked, or the words and their files. */
export function dropUnsent(key: string, { version, part }: UnsentPick): void {
  const { picks, words, writing } = read(key);
  if (part === "choice") return patch(key, { picks: omit(picks, [version]) });
  dropAskFiles(key, version);
  patch(key, {
    picks: picks[version]?.choice === null ? omit(picks, [version]) : picks,
    words: omit(words, [version]),
    writing: without(writing, version),
  });
}

/**
 * Leaves the ask open for later, with any words begun, and opens the next one left. Returns the
 * panel as it then is.
 */
export function skipAsk(key: string, asks: readonly ThreadAsk[], version: string): AskPanelModel {
  const state = read(key);
  const next = goOn(key, asks, version, {
    ...state,
    picks: omit(state.picks, [version]),
    skipped: new Set(state.skipped).add(version),
  });
  // Folded now, so one asked later is the one it opens on.
  if (next.allSkipped) patch(key, { opened: null });
  return next;
}

/**
 * The answers went out as `tried` says. Their drafts stay, and show again should the message be
 * withdrawn before its bot takes it; words set aside for a `chosen` answer go.
 */
export function noteSentAsks(
  key: string,
  tried: Readonly<Record<string, AskTry>>,
  chosen: readonly string[],
): void {
  for (const version of Object.keys(tried)) {
    if (chosen.includes(version)) dropAskFiles(key, version);
    else releaseAskFiles(key, version);
  }
  tryAsks(key, tried);
  patch(key, { words: omit(read(key).words, chosen), opened: null });
}

/**
 * The threads whose open asks moving on passes over: each was `skipped` or has its answer on its
 * way, or all of them do (`sent`).
 */
export function readPassedOver(keys: readonly string[]): {
  readonly skipped: ReadonlySet<string>;
  readonly sent: ReadonlySet<string>;
} {
  const skipped = new Set<string>();
  const sent = new Set<string>();
  for (const key of keys) {
    const asks = readAsksToAnswer(key);
    if (asks.length === 0) sent.add(key);
    else if (asks.every((ask) => read(key).skipped.has(askVersion(ask)))) skipped.add(key);
  }
  return { skipped, sent };
}
