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

/** What the user writes to answer in words, no answer until they say so. */
export interface AskWords {
  readonly text: string;
  readonly question: string;
}

/** An answer whose send seemed to fail, to know it by should it have arrived all the same. */
export interface AskTry {
  readonly messageId: string;
  readonly answer: string;
  /** Their ids, since a file put in place of another is not the one that went. */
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

/** The ids of the files the field for words of an ask holds. */
export type AskFileIds = (version: string) => readonly string[];
const NO_FILES: AskFileIds = () => [];

/** Whether the open field holds an answer, settled or not. */
export const hasWritten = (row: AskPanelRow): boolean =>
  row.writing && (row.words.trim() !== "" || row.files > 0);

export interface AskPanelModel {
  readonly rows: readonly AskPanelRow[];
  /** The open ask's place in the rows; null once every one is picked or skipped. */
  readonly current: number | null;
  /** The answers to send, in the order asked. */
  readonly answers: ReadonlyArray<
    AskAnswer & {
      readonly ask: ThreadAsk;
      /** Said in words, so the field's files go along. */
      readonly inWords: boolean;
    }
  >;
  /** How many still want a pick or a skip. */
  readonly left: number;
  /** Every ask was left for later, which folds the panel until one is asked or it is opened. */
  readonly allSkipped: boolean;
}

export function askPanelModel(
  asks: readonly ThreadAsk[],
  state: AskPanelState = NEW_ASK_PANEL,
  filesOf: AskFileIds = NO_FILES,
): AskPanelModel {
  const rows = asks.map((ask): AskPanelRow => {
    const version = askVersion(ask);
    const words = state.words[version]?.text ?? "";
    const writing = ask.choices.length === 0 || state.writing.has(version);
    const files = filesOf(version).length;
    const settled = state.picks[version] ?? null;
    // What the open field holds is the answer to be, so a choice picked before waits behind it.
    const written = writing && (words.trim() !== "" || files > 0);
    const pick = settled !== null && settled.choice !== null && written ? null : settled;
    const picked =
      pick !== null && (pick.choice !== null || pick.answer.trim() !== "" || files > 0);
    return {
      ask,
      version,
      pick,
      writing,
      words,
      files,
      state: picked ? "picked" : state.skipped.has(version) ? "skipped" : "left",
    };
  });
  const opened = rows.findIndex((row) => row.version === state.opened);
  const firstLeft = rows.findIndex((row) => row.state === "left");
  return {
    rows,
    current: opened >= 0 ? opened : firstLeft >= 0 ? firstLeft : null,
    answers: rows.flatMap(({ ask, pick, state: rowState }) =>
      pick !== null && rowState === "picked"
        ? [{ ask, answer: pick.answer, inWords: pick.choice === null }]
        : [],
    ),
    left: rows.filter((row) => row.state === "left").length,
    allSkipped: rows.length > 0 && rows.every((row) => row.state === "skipped"),
  };
}

/** Whether the words' own button is the one that sends: they count, and no other ask is left. */
export const wordsSend = (model: AskPanelModel, row: AskPanelRow) =>
  row.writing &&
  row.state !== "skipped" &&
  !model.rows.some((other) => other !== row && other.state === "left");

/** The open field's words when Send counts them; null while it sends the settled answers alone. */
export const shownWords = (model: AskPanelModel): AskPanelRow | null => {
  const row = model.current === null ? undefined : model.rows[model.current];
  return row !== undefined && hasWritten(row) && wordsSend(model, row) ? row : null;
};

/** Whether the panel shows a button that sends. */
export const sendsShown = (model: AskPanelModel): boolean =>
  model.answers.length > 0 || shownWords(model) !== null;

/** Whether the panel shows its one line: folded by hand, or with every open ask left for later. */
export function panelFolded(
  state: AskPanelState | undefined,
  outcomes: ReadonlyMap<string, AskOutcome>,
): boolean {
  if (state === undefined) return false;
  const open = [...outcomes].filter(([, outcome]) => outcome.state === "open");
  return state.folded || (open.length > 0 && open.every(([version]) => state.skipped.has(version)));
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
 * Picks and words for asks that are no longer open: the bot asked anew or closed them, or they
 * were answered elsewhere, but not one the conversation holds after a send that seemed to fail.
 * They never go to the ask that came instead.
 */
export const unsentPicks = (
  asks: readonly ThreadAsk[],
  state: AskPanelState,
  sending: ReadonlySet<string> | undefined,
  outcomes: ReadonlyMap<string, AskOutcome>,
  filesOf: AskFileIds = NO_FILES,
): readonly UnsentPick[] => {
  const open = new Set(asks.map(askVersion));
  const arrived = (version: string, answer: string, files: readonly string[]) => {
    const outcome = outcomes.get(version);
    const tried = state.tried[version];
    return (
      outcome?.state === "answered" &&
      tried !== undefined &&
      outcome.messageId === tried.messageId &&
      answer.trim() === tried.answer.trim() &&
      files.length === tried.files.length &&
      files.every((id) => tried.files.includes(id))
    );
  };
  return askDrafts(state).flatMap((version): readonly UnsentPick[] => {
    if (open.has(version) || sending?.has(version) === true) return [];
    const pick = state.picks[version];
    const words = state.words[version];
    const files = filesOf(version);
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
      ...(chosen === undefined || arrived(version, chosen.answer, [])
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
      ...(!written || arrived(version, said, files)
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
