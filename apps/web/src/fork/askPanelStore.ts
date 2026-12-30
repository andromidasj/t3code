import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg } from "gt-react";
import { create } from "zustand";

import { usePreparingComposerImageStore } from "~/components/chat/preparingComposerImages";
import { useComposerDraftStore } from "~/composerDraftStore";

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
  type AskWords,
  type UnsentPick,
} from "./askPanel.logic";
import { discardAskFiles, readAskFiles, releaseAskFiles, type Discarded } from "./askFiles";
import { onEnvironmentRemoved } from "./environmentRemoved";
import { sidebarThreadKey } from "./sidebarHierarchy";
import { readAsksToAnswer, readHeldAsks, threadAskCache } from "./threadAskStore";
import { askOutcomes, askVersion, isReadBy, openAsks, type ThreadAsk } from "./threadAsks.logic";

const SAVED_PREFIX = "t3code:fork:ask-drafts:1:";

const FILE_LOST = msg("A file beside your answer wasn't kept. Add it again before you send.");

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

/** The drafts whose answer a bot has read, or that were empty as their ask ended. */
function spentDrafts(key: string, state: AskPanelState): readonly string[] {
  const log = threadAskCache.log(key);
  if (log === null) return [];
  const outcomes = askOutcomes(log);
  const unsent = unsentPicks(openAsks(log), state, undefined, outcomes, fileRevisions(key));
  return askDrafts(state).filter((version) => {
    const outcome = outcomes.get(version);
    if (outcome === undefined || outcome.state === "open") return false;
    if (outcome.state === "answered" && !isReadBy(log, outcome.messageId)) return false;
    return unsent.every((pick) => pick.version !== version);
  });
}

/** What outlasts a reload of one ask, which its name has as asked, so it fits no other. */
interface SavedDraft {
  readonly pick: AskPick | undefined;
  readonly words: AskWords | undefined;
  readonly tried: AskTry | undefined;
  readonly writing: boolean;
  /** Left for later: none of it is an answer until the user says so. */
  readonly skipped: boolean;
}

const draftOf = (state: AskPanelState | undefined, version: string): SavedDraft => ({
  pick: state?.picks[version],
  words: state?.words[version],
  tried: state?.tried[version],
  writing: state?.writing.has(version) === true,
  skipped: state?.skipped.has(version) === true,
});

/** The ids of the files each draft was last saved with, to miss one that a reload loses. */
const savedFiles = new Map<string, string>();
const fileIds = (key: string, version: string) => readAskFiles(key, version).map(({ id }) => id);

/** Each ask apart, so a window that has another one open writes over nothing of this. */
function save(key: string, version: string, draft: SavedDraft): void {
  const name = `${SAVED_PREFIX}${key}\n${version}`;
  const files = fileIds(key, version);
  savedFiles.set(name, files.join());
  try {
    // Gone first: where the new one has no room, what it replaced must not come back as the answer.
    localStorage.removeItem(name);
    if (draft.pick !== undefined || draft.words !== undefined) {
      localStorage.setItem(name, JSON.stringify({ ...draft, files }));
    }
  } catch {
    // Blocked or full storage: it lasts until the app closes.
  }
}

function readSaved(): Readonly<Record<string, AskPanelState>> {
  const states: Record<string, AskPanelState> = {};
  for (let index = 0; index < localStorage.length; index += 1) {
    const name = localStorage.key(index);
    if (name?.startsWith(SAVED_PREFIX) !== true) continue;
    const [key = "", ...rest] = name.slice(SAVED_PREFIX.length).split("\n");
    const version = rest.join("\n");
    const { pick, words, tried, writing, skipped, files } = JSON.parse(
      localStorage.getItem(name) ?? "{}",
    ) as Partial<SavedDraft & { readonly files: readonly string[] }> & {
      /** Up to 09af004f820 the files were named here, and nothing said an ask was skipped. */
      readonly pick?: { readonly files?: readonly string[] };
    };
    const state = states[key] ?? NEW_ASK_PANEL;
    // Words whose file wasn't kept answer nothing until the user has looked at them again, a
    // closed field's too, once it is opened. A choice picked beside those still stands.
    const held = fileIds(key, version);
    const inWords = writing === true || pick?.choice === null;
    const kept = files ?? pick?.files;
    const lost = kept?.every((id) => held.includes(id)) === false;
    const unsettled = writing === true || (words?.text ?? "").trim() !== "";
    const maybeSkipped = files === undefined && unsettled && pick?.choice !== null;
    const waits = skipped === true || lost || maybeSkipped;
    const stands = pick !== undefined && (!waits || pick.choice !== null);
    savedFiles.set(name, (kept ?? held).join());
    states[key] = {
      ...state,
      picks: stands ? { ...state.picks, [version]: pick } : state.picks,
      words: words === undefined ? state.words : { ...state.words, [version]: words },
      tried: tried === undefined ? state.tried : { ...state.tried, [version]: tried },
      writing: inWords ? new Set(state.writing).add(version) : state.writing,
      skipped: waits ? new Set(state.skipped).add(version) : state.skipped,
      opened: lost || maybeSkipped ? version : state.opened,
      problem: lost ? FILE_LOST : state.problem,
    };
  }
  return states;
}

function withoutSpent(key: string, state: AskPanelState): AskPanelState {
  const spent = spentDrafts(key, state);
  if (spent.length === 0) return state;
  for (const version of spent) {
    discardAskFiles(key, version).forget();
    save(key, version, draftOf(undefined, version));
  }
  return withoutDrafts(state, spent);
}

function loadSaved(): Readonly<Record<string, AskPanelState>> {
  try {
    return Object.fromEntries(
      Object.entries(readSaved()).map(([key, state]) => [key, withoutSpent(key, state)]),
    );
  } catch {
    // Unreadable storage: nothing was kept.
    return {};
  }
}

/**
 * Each thread's picks, words, skips and fold: they say what the user means to send, never whether
 * an ask is open. Only what they mean to send outlasts a reload.
 */
export const useAskPanelStore = create<Readonly<Record<string, AskPanelState>>>(loadSaved);

// A rewind puts an answer its bot has read in the message box, so by then it is gone from here.
threadAskCache.subscribe(() => {
  const all = useAskPanelStore.getState();
  const changed = Object.entries(all).flatMap(([key, state]) => {
    const left = withoutSpent(key, state);
    return left === state ? [] : [[key, left] as const];
  });
  if (changed.length > 0) useAskPanelStore.setState(Object.fromEntries(changed));
});

useAskPanelStore.subscribe((all, before) => {
  for (const key of new Set([...Object.keys(all), ...Object.keys(before)])) {
    const [now, was] = [all[key], before[key]];
    if (now === was) continue;
    for (const version of new Set([now, was].flatMap((state) => (state ? askDrafts(state) : [])))) {
      const draft = draftOf(now, version);
      const old = draftOf(was, version);
      if (
        draft.pick !== old.pick ||
        draft.words !== old.words ||
        draft.tried !== old.tried ||
        draft.writing !== old.writing ||
        draft.skipped !== old.skipped
      ) {
        save(key, version, draft);
      }
    }
  }
});

/** A file comes or goes in a store of its own, and later than the words beside it. */
function saveFileChanges(): void {
  for (const [key, state] of Object.entries(useAskPanelStore.getState())) {
    for (const version of askDrafts(state)) {
      const saved = savedFiles.get(`${SAVED_PREFIX}${key}\n${version}`);
      if (saved !== undefined && saved !== fileIds(key, version).join()) {
        save(key, version, draftOf(state, version));
      }
    }
  }
}
useComposerDraftStore.subscribe((next, previous) => {
  if (next.draftsByThreadKey !== previous.draftsByThreadKey) saveFileChanges();
});
usePreparingComposerImageStore.subscribe(saveFileChanges);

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

/** What the panel keeps to answer one ask. */
export const readAskDraft = (key: string, version: string): SavedDraft =>
  draftOf(read(key), version);

/** An ask's answer as it stands, to tell whether anything about it changed since. */
export const askDraftMark = (
  state: AskPanelState,
  version: string,
  revisions: readonly string[],
): string => {
  const { pick, words, writing, skipped } = draftOf(state, version);
  // Going on to the next ask settles on the words without changing them.
  const choice = pick?.choice === null ? undefined : pick?.answer;
  return JSON.stringify([choice, words?.text, writing, skipped, revisions]);
};

export const readAskDraftMark = (key: string, version: string): string =>
  askDraftMark(read(key), version, fileRevisions(key)(version));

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
  const { rows } = readAskPanel(key, readHeldAsks(key), state);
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

/**
 * Folds the panel, or opens it. Looking at asks left for later answers none: what was written for
 * them stays out of a send until the user picks, writes or accepts it.
 */
export function foldAsks(key: string, asks: readonly ThreadAsk[], folded: boolean): void {
  const { allSkipped, rows, current } = readAskPanel(key, asks);
  const opened = folded ? null : (rows[current]?.version ?? null);
  // It folds by itself with nothing opened, and so opens by itself for one asked later.
  patch(key, allSkipped ? { folded: false, opened } : { folded });
}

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

/** Opens the field for words of `ask`, with any written before; one left for later stays so. */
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
  const { picks, words, writing, skipped } = read(key);
  const version = askVersion(ask);
  patch(key, {
    picks: omit(picks, [version]),
    words: { ...words, [version]: { text, question: ask.question } },
    writing: new Set(writing).add(version),
    skipped: without(skipped, version),
    opened: version,
  });
}

/** Puts back what readAskDraft read. */
export function putAskDraft(key: string, version: string, draft: SavedDraft): void {
  const { picks, words, writing, skipped } = read(key);
  const put = <T>(record: Readonly<Record<string, T>>, value: T | undefined) =>
    value === undefined ? omit(record, [version]) : { ...record, [version]: value };
  patch(key, {
    picks: put(picks, draft.pick),
    words: put(words, draft.words),
    writing: draft.writing ? new Set(writing).add(version) : without(writing, version),
    skipped: draft.skipped ? new Set(skipped).add(version) : without(skipped, version),
    opened: version,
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
  if (!next.allSkipped) return next;
  patch(key, { opened: null });
  return readAskPanel(key, asks);
}

/**
 * The answers went out as `tried` says. Their drafts stay, words set aside for a choice too, and
 * show again should the message be withdrawn before its bot takes it.
 */
export function noteSentAsks(key: string, tried: Readonly<Record<string, AskTry>>): void {
  // Files set aside for a choice stayed behind, and may have no copy but their upload.
  for (const [version, { choice }] of Object.entries(tried)) {
    if (choice === null) releaseAskFiles(key, version);
  }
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
    else if (readAskPanel(key, asks).allSkipped) skipped.add(key);
  }
  return { skipped, sent };
}
