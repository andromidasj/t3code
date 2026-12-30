import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";

import {
  askAfter,
  askDrafts,
  askPanelModel,
  holdsDraft,
  NEW_ASK_PANEL,
  unsentPicks,
  type AskPanelModel,
  type AskPanelState,
  type AskPick,
  type AskTry,
  type UnsentPick,
} from "./askPanel.logic";
import { discardAskFiles, readAskFiles, releaseAskFiles, type Discarded } from "./askFiles";
import { onEnvironmentRemoved } from "./environmentRemoved";
import { sidebarThreadKey } from "./sidebarHierarchy";
import { readAsksToAnswer, threadAskCache } from "./threadAskStore";
import { askOutcomes, askVersion, openAsks, type ThreadAsk } from "./threadAsks.logic";

const SAVED_PREFIX = "t3code:fork:ask-drafts:1:";

const fileRevisions = (key: string) => (version: string) =>
  readAskFiles(key, version).map(({ revision }) => revision);

const omit = <T>(record: Readonly<Record<string, T>>, versions: readonly string[]) =>
  Object.fromEntries(Object.entries(record).filter(([version]) => !versions.includes(version)));

const withoutDrafts = (state: AskPanelState, versions: readonly string[]): AskPanelState => ({
  ...state,
  picks: omit(state.picks, versions),
  words: omit(state.words, versions),
  writing: new Set([...state.writing].filter((version) => !versions.includes(version))),
});

/** The drafts that reached a conversation, or were empty as their ask ended. */
function spentDrafts(key: string, state: AskPanelState): readonly string[] {
  const log = threadAskCache.log(key);
  if (log === null) return [];
  const outcomes = askOutcomes(log);
  const unsent = unsentPicks(openAsks(log), state, undefined, outcomes, fileRevisions(key));
  return askDrafts(state).filter((version) => {
    const outcome = outcomes.get(version);
    if (outcome === undefined || outcome.state === "open") return false;
    // Still in the queue, where the user can take it back.
    const queued =
      outcome.state === "answered" &&
      log.some((entry) => entry.messageId === outcome.messageId && entry.queued === true);
    return !queued && unsent.every((pick) => pick.version !== version);
  });
}

function readSaved(value: string | null): AskPanelState | null {
  try {
    const saved: unknown = JSON.parse(value ?? "null");
    if (typeof saved !== "object" || saved === null) return null;
    const { picks, words, tried, writing } = saved as Pick<
      AskPanelState,
      "picks" | "words" | "tried"
    > & { readonly writing: readonly string[] };
    return { ...NEW_ASK_PANEL, picks, words, tried, writing: new Set(writing) };
  } catch {
    return null;
  }
}

/** Keeps the drafts of `state` for a reload; each names its ask as asked, so it fits no other. */
function save(key: string, state: AskPanelState | undefined): void {
  const drafts = state === undefined ? [] : askDrafts(state);
  try {
    if (state === undefined || drafts.length === 0) {
      localStorage.removeItem(SAVED_PREFIX + key);
      return;
    }
    const { picks, words, writing, tried } = state;
    const sent = Object.entries(tried).filter(([version]) => drafts.includes(version));
    localStorage.setItem(
      SAVED_PREFIX + key,
      JSON.stringify({
        picks,
        words,
        writing: [...writing].filter((version) => drafts.includes(version)),
        tried: Object.fromEntries(sent),
      }),
    );
  } catch {
    // Blocked or full storage: they last until the app closes.
  }
}

function loadSaved(): Readonly<Record<string, AskPanelState>> {
  const loaded: Record<string, AskPanelState> = {};
  try {
    const names = Array.from({ length: localStorage.length }, (_, index) =>
      localStorage.key(index),
    );
    for (const name of names) {
      if (name?.startsWith(SAVED_PREFIX) !== true) continue;
      const key = name.slice(SAVED_PREFIX.length);
      const state = readSaved(localStorage.getItem(name));
      if (state === null) continue;
      const spent = spentDrafts(key, state);
      for (const version of spent) discardAskFiles(key, version).forget();
      loaded[key] = withoutDrafts(state, spent);
      if (spent.length > 0) save(key, loaded[key]);
    }
  } catch {
    // Unreadable storage: nothing was kept.
  }
  return loaded;
}

/**
 * Each thread's picks, words, skips and fold: they say what the user means to send, never whether
 * an ask is open. Only what they mean to send outlasts a reload.
 */
export const useAskPanelStore = create<Readonly<Record<string, AskPanelState>>>(loadSaved);

useAskPanelStore.subscribe((all, before) => {
  for (const key of new Set([...Object.keys(all), ...Object.keys(before)])) {
    const [now, was] = [all[key], before[key]];
    if (
      now?.picks !== was?.picks ||
      now?.words !== was?.words ||
      now?.writing !== was?.writing ||
      now?.tried !== was?.tried
    ) {
      save(key, now);
    }
  }
});

onEnvironmentRemoved((environmentId) => {
  const removed = Object.entries(useAskPanelStore.getState()).filter(([key]) =>
    key.startsWith(`${environmentId}:`),
  );
  for (const [key, state] of removed) {
    for (const version of askDrafts(state)) discardAskFiles(key, version).forget();
  }
  useAskPanelStore.setState(
    (all) =>
      omit(
        all,
        removed.map(([key]) => key),
      ),
    true,
  );
});

export const askPanelKey = (ref: ScopedThreadRef) =>
  sidebarThreadKey({ environmentId: ref.environmentId, id: ref.threadId });

const read = (key: string) => useAskPanelStore.getState()[key] ?? NEW_ASK_PANEL;

export const readAskWords = (key: string, version: string): string =>
  read(key).words[version]?.text ?? "";

const patch = (key: string, change: Partial<AskPanelState>) =>
  useAskPanelStore.setState((all) => ({
    ...all,
    [key]: { ...(all[key] ?? NEW_ASK_PANEL), ...change },
  }));

const without = (versions: ReadonlySet<string>, version: string) =>
  new Set([...versions].filter((entry) => entry !== version));

export const readAskPanel = (
  key: string,
  asks: readonly ThreadAsk[],
  state: AskPanelState = read(key),
): AskPanelModel => askPanelModel(asks, state, fileRevisions(key));

/** The asks still to answer that hold a draft, by version. */
export function readAskDrafts(key: string): readonly string[] {
  const state = useAskPanelStore.getState()[key];
  if (state === undefined) return [];
  const { rows } = readAskPanel(key, readAsksToAnswer(key), state);
  return rows.filter(holdsDraft).map(({ version }) => version);
}

/** Takes away what is kept to answer the thread's open asks; null with nothing kept. */
export function discardAskDrafts(key: string): Discarded | null {
  const versions = readAskDrafts(key);
  if (versions.length === 0) return null;
  const { picks, words, writing } = read(key);
  const files = versions.map((version) => discardAskFiles(key, version));
  patch(key, { ...withoutDrafts(read(key), versions), problem: null });
  const own = <T>(record: Readonly<Record<string, T>>) =>
    Object.fromEntries(Object.entries(record).filter(([version]) => versions.includes(version)));
  return {
    replaced: () => {
      const now = read(key);
      return (
        files.some(({ replaced }) => replaced()) ||
        versions.some(
          (version) =>
            now.picks[version] !== undefined || (now.words[version]?.text ?? "").trim() !== "",
        )
      );
    },
    restore: () => {
      const now = read(key);
      patch(key, {
        picks: { ...now.picks, ...own(picks) },
        words: { ...now.words, ...own(words) },
        writing: new Set([...now.writing, ...versions.filter((version) => writing.has(version))]),
      });
      for (const { restore } of files) restore();
    },
    forget: () => {
      for (const { forget } of files) forget();
    },
  };
}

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
  discardAskFiles(key, version).forget();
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
 * The answers went out as `tried` says. Their drafts stay, words set aside for a choice too, and
 * show again should the message be withdrawn before its bot takes it.
 */
export function noteSentAsks(key: string, tried: Readonly<Record<string, AskTry>>): void {
  for (const version of Object.keys(tried)) releaseAskFiles(key, version);
  tryAsks(key, tried);
  patch(key, { opened: null });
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
