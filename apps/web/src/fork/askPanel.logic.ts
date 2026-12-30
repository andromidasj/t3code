import { askVersion, type AskAnswer, type AskOutcome, type ThreadAsk } from "./threadAsks.logic";

/** What the user settled on as an answer, kept until it is sent. */
export interface AskPick {
  /** Blank when only its files answer. */
  readonly answer: string;
  /** The choice picked; null for an answer in the user's words, which takes its files along. */
  readonly choice: number | null;
  /** The question it answers, to name it once that is no longer open. */
  readonly question: string;
}

/** What the user writes to answer in words, an answer while its field is open. */
export interface AskWords {
  readonly text: string;
  readonly question: string;
}

/** An ask's draft as it was when its answer went out: what still equals it needs no notice. */
export interface AskTry {
  readonly messageId: string;
  /** The choice sent; null for an answer in words. */
  readonly choice: string | null;
  /** The words sent, or those set aside for the choice, and the files beside them. */
  readonly words: string;
  /** Their revisions, since a file edited or put in place of another is not the one that was. */
  readonly files: readonly string[];
}

/** A thread's panel: picks and skips are of one ask as asked (askVersion), so a new one is open. */
export interface AskPanelState {
  readonly picks: Readonly<Record<string, AskPick>>;
  /** Kept as a draft while their field is closed. */
  readonly words: Readonly<Record<string, AskWords>>;
  /** The asks whose field for words is open beside the choices. */
  readonly writing: ReadonlySet<string>;
  readonly skipped: ReadonlySet<string>;
  readonly tried: Readonly<Record<string, AskTry>>;
  /** The ask the user opened, or null to show the first one left. */
  readonly opened: string | null;
  readonly folded: boolean;
  /** Why the last answer didn't go out; null once one is on its way again. */
  readonly problem: string | null;
}

export const NEW_ASK_PANEL: AskPanelState = {
  picks: {},
  words: {},
  writing: new Set(),
  skipped: new Set(),
  tried: {},
  opened: null,
  folded: false,
  problem: null,
};

export type AskRowState = "picked" | "skipped" | "left";

export interface AskPanelRow {
  readonly ask: ThreadAsk;
  readonly version: string;
  readonly state: AskRowState;
  readonly pick: AskPick | null;
  /** The field for words shows, holding `words` and `files` attachments. */
  readonly writing: boolean;
  readonly words: string;
  readonly files: number;
}

/** The revisions of the files the field for words of an ask holds. */
export type AskFileRevisions = (version: string) => readonly string[];
const NO_FILES: AskFileRevisions = () => [];

/** Whether the open field holds an answer, settled or not. */
export const hasWritten = (row: AskPanelRow): boolean =>
  row.writing && (row.words.trim() !== "" || row.files > 0);

/** Whether anything is kept to answer it, settled on or not, in an open field or a closed one. */
export const holdsDraft = (row: AskPanelRow): boolean =>
  row.state === "picked" || row.words.trim() !== "" || row.files > 0;

export interface AskPanelModel {
  readonly rows: readonly AskPanelRow[];
  /** The open ask's place in the rows: the one opened, else the first left, else the first. */
  readonly current: number;
  /** The answers a send takes, in the order asked. Every way to send reads them here. */
  readonly answers: ReadonlyArray<
    AskAnswer & {
      readonly ask: ThreadAsk;
      /** Said in words, so the field's files go along. */
      readonly inWords: boolean;
    }
  >;
  /** How many still want an answer or a skip. */
  readonly left: number;
  /** Every ask was left for later. */
  readonly allSkipped: boolean;
  /** So the panel folds, until one is asked or the user opens one to look at it. */
  readonly rests: boolean;
}

export function askPanelModel(
  asks: readonly ThreadAsk[],
  state: AskPanelState = NEW_ASK_PANEL,
  filesOf: AskFileRevisions = NO_FILES,
): AskPanelModel {
  const rows = asks.map((ask): AskPanelRow => {
    const version = askVersion(ask);
    const words = state.words[version]?.text ?? "";
    const writing = ask.choices.length === 0 || state.writing.has(version);
    const files = filesOf(version).length;
    const settled = state.picks[version] ?? null;
    // What the open field holds is the answer, so a choice picked before waits behind it.
    const written = writing && (words.trim() !== "" || files > 0);
    const pick = settled !== null && settled.choice !== null && written ? null : settled;
    const skipped = state.skipped.has(version);
    const answered = pick !== null && pick.choice !== null ? true : written && !skipped;
    return {
      ask,
      version,
      pick,
      writing,
      words,
      files,
      state: answered ? "picked" : skipped ? "skipped" : "left",
    };
  });
  const opened = rows.findIndex((row) => row.version === state.opened);
  const firstLeft = rows.findIndex((row) => row.state === "left");
  const allSkipped = rows.length > 0 && rows.every((row) => row.state === "skipped");
  return {
    rows,
    current: opened >= 0 ? opened : Math.max(firstLeft, 0),
    answers: rows.flatMap(({ ask, pick, state: rowState, words }) => {
      if (rowState !== "picked") return [];
      const chosen = pick !== null && pick.choice !== null;
      return [{ ask, answer: chosen ? pick.answer : words, inWords: !chosen }];
    }),
    left: rows.filter((row) => row.state === "left").length,
    allSkipped,
    rests: allSkipped && opened < 0,
  };
}

/** What the one Send of a thread with open asks takes, which its label says. */
export interface AskSendPlan {
  readonly answers: number;
  readonly message: boolean;
  /** The asks still open after it. */
  readonly staysOpen: number;
  /** The box holds a command, which works only as a message of its own: the answers wait. */
  readonly alone: boolean;
}

/** A provider's or the app's command, not a path such as `/tmp/notes`. */
export const isCommand = (text: string): boolean => /^\s*\/[^\s/]+(?:\s|$)/u.test(text);

export function askSendPlan(
  model: Pick<AskPanelModel, "answers" | "rows">,
  box: { readonly message: boolean; readonly command: boolean },
): AskSendPlan {
  const alone = box.command && model.answers.length > 0;
  const answers = alone ? 0 : model.answers.length;
  return { answers, message: box.message, staysOpen: model.rows.length - answers, alone };
}

/** Whether Enter in the words of `row` goes on to another ask still without an answer. */
export const goesOnFrom = (rows: readonly AskPanelRow[], row: AskPanelRow): boolean =>
  rows.some((other) => other !== row && other.state === "left");

/** Whether the panel shows its one line: folded by hand, or with every open ask left for later. */
export function panelFolded(
  state: AskPanelState | undefined,
  outcomes: ReadonlyMap<string, AskOutcome>,
): boolean {
  if (state === undefined) return false;
  const open = [...outcomes].flatMap(([version, { state: now }]) =>
    now === "open" ? version : [],
  );
  return (
    state.folded ||
    (open.length > 0 &&
      open.every((version) => state.skipped.has(version) && version !== state.opened))
  );
}

/** The asks, as asked, that hold a pick or anything written, in an open field or a closed one. */
export const askDrafts = (state: AskPanelState): readonly string[] => [
  ...new Set([...Object.keys(state.picks), ...Object.keys(state.words)]),
];

export interface UnsentPick {
  readonly version: string;
  /** A choice picked, or words with their files; one ask can hold both. */
  readonly part: "choice" | "words";
  readonly question: string;
  /** Blank when it was only files. */
  readonly answer: string;
  readonly files: number;
}

/**
 * Picks and words for asks that are no longer open, unless they are what was sent: the bot asked
 * anew or closed them, or they were answered elsewhere. They never go to the ask that came instead.
 */
export const unsentPicks = (
  asks: readonly ThreadAsk[],
  state: AskPanelState,
  sending: ReadonlySet<string> | undefined,
  outcomes: ReadonlyMap<string, AskOutcome>,
  filesOf: AskFileRevisions = NO_FILES,
): readonly UnsentPick[] => {
  const open = new Set(asks.map(askVersion));
  const arrived = (version: string): AskTry | undefined => {
    const outcome = outcomes.get(version);
    const tried = state.tried[version];
    // A conversation no longer read this far back says nothing against it.
    return outcome === undefined ||
      (outcome.state === "answered" && outcome.messageId === tried?.messageId)
      ? tried
      : undefined;
  };
  return askDrafts(state).flatMap((version): readonly UnsentPick[] => {
    if (open.has(version) || sending?.has(version) === true) return [];
    const pick = state.picks[version];
    const words = state.words[version];
    const files = filesOf(version);
    const sent = arrived(version);
    const picked = pick !== undefined && pick.choice === null ? pick : undefined;
    const said = picked?.answer ?? words?.text ?? "";
    const written = said.trim() !== "" || files.length > 0;
    // Words in an open field were to be the answer in place of the choice; a closed field's wait
    // beside it.
    const chosen =
      pick !== undefined && pick.choice !== null && !(written && state.writing.has(version))
        ? pick
        : undefined;
    return [
      ...(chosen === undefined || sent?.choice === chosen.answer
        ? []
        : [
            {
              version,
              part: "choice" as const,
              question: chosen.question,
              answer: chosen.answer,
              files: 0,
            },
          ]),
      ...(!written ||
      (sent?.words.trim() === said.trim() &&
        files.length === sent.files.length &&
        files.every((id) => sent.files.includes(id)))
        ? []
        : [
            {
              version,
              part: "words" as const,
              question: (picked ?? words ?? pick)?.question ?? "",
              answer: said,
              files: files.length,
            },
          ]),
    ];
  });
};

/** The next ask to open after `version` is picked or skipped: the next one left, from the top again. */
export function askAfter(model: AskPanelModel, version: string): string | null {
  const at = model.rows.findIndex((row) => row.version === version);
  const order = [...model.rows.slice(at + 1), ...model.rows.slice(0, Math.max(at, 0))];
  return order.find((row) => row.state === "left")?.version ?? null;
}
