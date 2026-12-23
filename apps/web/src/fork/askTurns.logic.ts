import { boardItemKey, plainBoardText } from "./board.logic";
import { boardThreadLinkRef, readableBoardAnswer } from "./boardAnswer.logic";
import type { BoardData, BoardItem, BoardTurnEntry } from "./boardData";
import { deskSourceSlug } from "./boardDiscovery";
import type { BoardLinkTarget } from "./boardLinks";
import type { BoardSentMessage } from "./boardSentAnswers";

/**
 * Reads an ask's history (`turns`), which the bots' machine keeps for desks that opted in
 * (bot-desk BOARD.md, "Ask histories"). `turn` alone says whose move it is; the history says
 * what brought it there.
 */

/** Messages that move an ask in time, which never change whose turn it is (ask_turns.py MOVE). */
const MOVE = /^(?:snooze(?: until .*)?|park|unpark|reopen)\W*$/i;

const isMessage = (entry: BoardTurnEntry) => entry.by === "josh" && !MOVE.test(entry.text);
const isReturn = (entry: BoardTurnEntry) =>
  entry.by === "bot" && (entry.kind === "reply" || entry.kind === "changed");

/** The entry as a message of the user's, for its link; null when no thread was recorded. */
export const askSentMessage = (entry: BoardTurnEntry): BoardSentMessage | null =>
  entry.environmentId === undefined || entry.threadId === undefined
    ? null
    : {
        answer: entry.text,
        sentAt: entry.at,
        environmentId: entry.environmentId,
        threadId: entry.threadId,
        messageId: entry.messageId,
      };

/** What the user sent, and what the bot gave back for it. */
export interface AskRound {
  readonly messages: ReadonlyArray<BoardTurnEntry>;
  /** Its bot's latest line on what's still running. */
  readonly working: BoardTurnEntry | null;
  /** The bot's `reply`, or `changed` for an ask handed back without one; null while it works. */
  readonly end: BoardTurnEntry | null;
}

/** The history as rounds, oldest first; only the last can still be open. */
export function askRounds(turns: ReadonlyArray<BoardTurnEntry>): ReadonlyArray<AskRound> {
  const rounds: AskRound[] = [];
  let messages: BoardTurnEntry[] = [];
  let working: BoardTurnEntry | null = null;
  for (const entry of turns) {
    if (isMessage(entry)) messages.push(entry);
    else if (entry.by === "bot" && entry.kind === "working") working = entry;
    else if (isReturn(entry)) {
      const last = rounds.at(-1);
      // A rewritten ask is often logged as changed just before the reply that explains it.
      if (messages.length === 0 && last?.end?.kind === "changed") {
        rounds[rounds.length - 1] = { ...last, end: entry };
      } else rounds.push({ messages, working, end: entry });
      messages = [];
      working = null;
    }
  }
  if (messages.length > 0) rounds.push({ messages, working, end: null });
  return rounds;
}

type AskTurns = Pick<BoardItem, "turn" | "turns">;

/** An ask back with the user, once its bot gave it back. */
export interface AskReturn {
  readonly entry: BoardTurnEntry;
  /** The last message it follows; null for a bot that wrote first. */
  readonly message: BoardTurnEntry | null;
  readonly earlier: ReadonlyArray<AskRound>;
}

/** What gave the ask back; null on the bot's turn, or before anything was sent on it. */
export function askReturn(item: AskTurns): AskReturn | null {
  if (item.turn !== "josh") return null;
  const rounds = askRounds(item.turns ?? []);
  const last = rounds.at(-1);
  if (last === undefined || last.end === null) return null;
  return {
    entry: last.end,
    message: rounds.flatMap((round) => round.messages).at(-1) ?? null,
    earlier: rounds.slice(0, -1),
  };
}

/** askReturn once it answers something: a bot's reply, or an ask handed back after a message. */
export function askBack(item: AskTurns): AskReturn | null {
  const returned = askReturn(item);
  return returned?.entry.kind === "reply" || returned?.message != null ? returned : null;
}

export const isQuestion = (message: Pick<BoardTurnEntry, "text">) =>
  readableBoardAnswer(message.text).includes("?");

/** askReturn when the bot wrote a reply, which then opens the ask. */
export function askReply(item: AskTurns): AskReturn | null {
  const returned = askReturn(item);
  return returned?.entry.kind === "reply" ? returned : null;
}

/** The round its bot is on and the ones before it; null on the user's turn. */
export function askOpenRound(
  item: AskTurns,
): { readonly round: AskRound; readonly earlier: ReadonlyArray<AskRound> } | null {
  if (item.turn !== "bot") return null;
  const rounds = askRounds(item.turns ?? []);
  const last = rounds.at(-1);
  return last !== undefined && last.end === null
    ? { round: last, earlier: rounds.slice(0, -1) }
    : { round: { messages: [], working: null, end: null }, earlier: rounds };
}

/** A read mark's part for the history: a new one each time the bot gives the ask back. */
export const askReturnMark = (item: Pick<BoardItem, "turns">): string => {
  const at = item.turns?.findLast(isReturn)?.at;
  return at === undefined ? "" : `@${at}`;
};

/**
 * Whether the history already holds a message this Mac sent, by its id, or (an older build's) by
 * its time. A bot's later reply counts too: it was given with every message sent before it.
 */
export function askTurnsHold(
  turns: ReadonlyArray<BoardTurnEntry>,
  message: { readonly sentAt: string; readonly messageId?: string | undefined },
): boolean {
  const sentAt = Date.parse(message.sentAt);
  return turns.some((entry) =>
    entry.by === "josh"
      ? message.messageId === undefined
        ? Date.parse(entry.at) >= sentAt
        : entry.messageId === message.messageId
      : isReturn(entry) && Date.parse(entry.at) > sentAt,
  );
}

/** Where one of the user's points stands: it needs them, was left out, or is done. */
export type AskPointState = "needs" | "left" | "done";

export interface AskPoint {
  readonly state: AskPointState;
  /** Markdown. */
  readonly text: string;
}

export interface AskReply {
  /** Markdown before the first point. */
  readonly lead: string;
  /** What needs the user first, then what was left out, then what's done. */
  readonly points: ReadonlyArray<AskPoint>;
  /** Markdown after the points that belongs to none of them. */
  readonly rest: string;
}

const POINT = /^ {0,3}[-*+] \[([?xX-])\](?:[ \t]+(.*))?$/;
const POINT_STATE: Readonly<Record<string, AskPointState>> = {
  "?": "needs",
  "-": "left",
  x: "done",
};
const POINT_ORDER: ReadonlyArray<AskPointState> = ["needs", "left", "done"];
const FENCE = /^ {0,3}(`{3,}(?!.*`)|~{3,})/;
/** A line that starts a block of its own, so it doesn't continue the point above it. */
const BLOCK = /^ {0,3}(?:[-*+] |\d+[.)] |#{1,6} |>|`{3}|~{3})/;

const joined = (lines: ReadonlyArray<string>) => lines.join("\n").trim();

/**
 * A reply as its first line, then one list line per point: `- [?]`, `- [-]` or `- [x]`. Text
 * written any other way stays as written, before or after the points.
 */
export function parseAskReply(text: string): AskReply {
  const lead: string[] = [];
  const rest: string[] = [];
  const points: Array<{ readonly state: AskPointState; readonly lines: string[] }> = [];
  let fence: string | null = null;
  let open: { readonly lines: string[] } | null = null;
  let blank = false;
  for (const line of text.split(/\r?\n/)) {
    const point = fence === null ? POINT.exec(line) : null;
    if (point !== null) {
      const first: string = point[2] ?? "";
      const next = { state: POINT_STATE[point[1]!.toLowerCase()]!, lines: [first] };
      points.push(next);
      open = next;
      blank = false;
      fence = FENCE.exec(first)?.[1] ?? null;
      continue;
    }
    // A code block a point opened is the point's to its end, blank and unindented lines too.
    const continues =
      open !== null &&
      (fence !== null || /^(?: {2,}|\t)/.test(line) || (!blank && !BLOCK.test(line)));
    if (line.trim() === "" && fence === null) {
      blank = true;
      (open?.lines ?? (points.length === 0 ? lead : rest)).push("");
      continue;
    }
    const own = continues ? line.replace(/^(?: {2}|\t)/, "") : line;
    if (continues) open!.lines.push(own);
    else {
      open = null;
      (points.length === 0 ? lead : rest).push(line);
    }
    blank = false;
    const mark = FENCE.exec(own)?.[1] ?? null;
    if (mark !== null) {
      if (fence === null) fence = mark;
      else if (mark.startsWith(fence)) fence = null;
    }
  }
  const read = points
    .map(({ state, lines }) => ({ state, text: joined(lines) }))
    .filter((entry) => entry.text !== "");
  return {
    lead: joined(lead),
    points: POINT_ORDER.flatMap((state) => read.filter((entry) => entry.state === state)),
    rest: joined(rest),
  };
}

const firstLine = (markdown: string) =>
  markdown
    .split("\n")
    .map((line) => plainBoardText(line.replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/, "")).trim())
    .find((line) => line !== "") ?? "";

/** The reply's first line as plain text: its result in one sentence. */
export function askReplyLine(text: string): string {
  const { lead, points, rest } = parseAskReply(text);
  return firstLine(lead) || firstLine(points[0]?.text ?? "") || firstLine(rest);
}

/** An ask's one line in a list: its bot's reply once it's back, else its summary. */
export function askListLine(item: Pick<BoardItem, "turn" | "turns" | "summary">): string {
  const reply = askReply(item);
  return (reply === null ? "" : askReplyLine(reply.entry.text)) || plainBoardText(item.summary);
}

export interface BoardMessagePart {
  /** The ask it is for; null for text before any `Board <id>:` that names one. */
  readonly itemId: string | null;
  /** `Board <id>: ` as sent. */
  readonly prefix: string;
  readonly text: string;
}

const BOARD_LINE = /^Board ([A-Za-z0-9][\w.-]*):[ \t]*/gm;

/**
 * A sent message split at each `Board <id>:` line `known` names an ask for, as the bots' machine
 * splits it; null for a message that doesn't open with one. An unknown id stays in the text.
 */
export function splitBoardMessage(
  text: string,
  known: (itemId: string) => boolean,
): ReadonlyArray<BoardMessagePart> | null {
  const marks = [...text.matchAll(BOARD_LINE)];
  if (marks[0]?.index !== 0) return null;
  const shown = marks.filter((mark) => known(mark[1]!));
  if (shown.length === 0) return null;
  const before = text.slice(0, shown[0]!.index).trimEnd();
  return [
    ...(before === "" ? [] : [{ itemId: null, prefix: "", text: before }]),
    ...shown.map((mark, index) => ({
      itemId: mark[1]!,
      prefix: mark[0],
      text: text.slice(mark.index + mark[0].length, shown[index + 1]?.index ?? text.length).trim(),
    })),
  ];
}

/** An ask a chat's `Board <id>:` names, open or lately closed. */
export interface MessageAsk {
  readonly key: string;
  readonly ask: string;
  readonly target: BoardLinkTarget;
  readonly environmentId: string | null;
}

/**
 * The ask `itemId` names in a message of the thread `place`. Two desks can use one id, so the one
 * this thread belongs to wins (by its history or its own thread), then one on the same machine.
 */
export function findMessageAsk(
  data: BoardData | null,
  itemId: string,
  place: { readonly environmentId: string | null; readonly threadId: string | null },
): MessageAsk | null {
  const isPlace = (ref: Pick<BoardTurnEntry, "environmentId" | "threadId"> | null) =>
    place.threadId !== null &&
    ref?.threadId === place.threadId &&
    ref.environmentId === place.environmentId;
  const found = (data?.desks ?? []).flatMap((desk) => {
    const listed =
      desk.items.find((item) => item.id === itemId) ?? desk.done.find((item) => item.id === itemId);
    if (listed === undefined) return [];
    const rank =
      listed.turns?.some(isPlace) || isPlace(boardThreadLinkRef(listed.thread ?? desk.thread))
        ? 2
        : desk.environmentId === place.environmentId
          ? 1
          : 0;
    return [{ desk, listed, rank }];
  });
  const best = found.toSorted((a, b) => b.rank - a.rank)[0];
  return best === undefined
    ? null
    : {
        key: boardItemKey(best.desk.slug, itemId),
        ask: best.listed.ask,
        target: { deskSlug: deskSourceSlug(best.desk), itemId },
        environmentId: best.desk.environmentId ?? null,
      };
}
