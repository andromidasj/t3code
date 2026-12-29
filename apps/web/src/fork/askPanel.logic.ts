import {
  answerAsRead,
  askVersion,
  type AskAnswer,
  type AskOutcome,
  type ThreadAsk,
} from "./threadAsks.logic";

/** What the user means to answer, kept until it is sent. */
export interface AskPick {
  readonly answer: string;
  /** The choice picked; null for an answer in the user's words. */
  readonly choice: number | null;
  /** False while the user is still writing it, which no send takes along. */
  readonly done: boolean;
  /** The question it answers, to name it once that is no longer open. */
  readonly question: string;
}

/** A thread's panel: picks and skips are of one ask as asked (askVersion), so a new one is open. */
export interface AskPanelState {
  readonly picks: Readonly<Record<string, AskPick>>;
  readonly skipped: ReadonlySet<string>;
  /** The ask the user opened, or null to show the first one left. */
  readonly opened: string | null;
  readonly folded: boolean;
  /** Why the last answer didn't go out; null once one is on its way again. */
  readonly problem: string | null;
}

export const NEW_ASK_PANEL: AskPanelState = {
  picks: {},
  skipped: new Set(),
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
}

export interface AskPanelModel {
  readonly rows: readonly AskPanelRow[];
  /** The open ask's place in the rows; null once every one is picked or skipped. */
  readonly current: number | null;
  /** The answers to send, in the order asked. */
  readonly answers: ReadonlyArray<AskAnswer & { readonly ask: ThreadAsk }>;
  /** How many still want a pick or a skip. */
  readonly left: number;
}

export function askPanelModel(
  asks: readonly ThreadAsk[],
  state: AskPanelState = NEW_ASK_PANEL,
): AskPanelModel {
  const rows = asks.map((ask): AskPanelRow => {
    const version = askVersion(ask);
    const pick = state.picks[version] ?? null;
    const picked = pick !== null && pick.done && pick.answer.trim() !== "";
    return {
      ask,
      version,
      pick,
      state: picked ? "picked" : state.skipped.has(version) ? "skipped" : "left",
    };
  });
  const opened = rows.findIndex((row) => row.version === state.opened);
  const firstLeft = rows.findIndex((row) => row.state === "left");
  return {
    rows,
    current: opened >= 0 ? opened : firstLeft >= 0 ? firstLeft : null,
    answers: rows.flatMap(({ ask, pick, state: rowState }) =>
      pick !== null && rowState === "picked" ? [{ ask, answer: pick.answer }] : [],
    ),
    left: rows.filter((row) => row.state === "left").length,
  };
}

export interface UnsentPick extends AskPick {
  readonly version: string;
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
): readonly UnsentPick[] => {
  const open = new Set(asks.map(askVersion));
  const arrived = (version: string, answer: string) => {
    const outcome = outcomes.get(version);
    return outcome?.state === "answered" && outcome.answer === answerAsRead(answer);
  };
  return Object.entries(state.picks).flatMap(([version, pick]) =>
    pick.answer.trim() === "" ||
    open.has(version) ||
    sending?.has(version) === true ||
    arrived(version, pick.answer)
      ? []
      : [{ ...pick, version }],
  );
};

/** The next ask to open after `version` is picked or skipped: the next one left, from the top again. */
export function askAfter(model: AskPanelModel, version: string): string | null {
  const at = model.rows.findIndex((row) => row.version === version);
  const order = [...model.rows.slice(at + 1), ...model.rows.slice(0, Math.max(at, 0))];
  return order.find((row) => row.state === "left")?.version ?? null;
}
