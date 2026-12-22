import type { BoardItem } from "./boardData";

/** A follow-up question the user asked about an ask, with its bot's answer. */
export interface AskQuestion {
  readonly question: string;
  /** When it was asked, as the bot wrote it; empty without one. */
  readonly at: string;
  /** Markdown. */
  readonly answer: string;
}

const SECTION = /^ {0,3}##[ \t]+your questions[ \t]*#*[ \t]*$/i;
const SECTION_END = /^ {0,3}#{1,2}(?:[ \t]|$)/;
const ENTRY = /^ {0,3}###[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\\.?";
const DATE = `(?:(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,? )?${MONTH} \\d{1,2}(?:, \\d{4})?|\\d{4}-\\d{2}-\\d{2}|today|yesterday)`;
const CLOCK = "(?:\\d{1,2}:\\d{2}(?: ?[ap]m)?|\\d{1,2} ?[ap]m)(?: [a-z]{2,4})?";
const TIME = new RegExp(`^(?:${DATE}(?:,? (?:at )?${CLOCK})?|${CLOCK})$`, "i");

/** An entry's heading as its question and the time after its last " · ", if that reads as one. */
function entryHeading(heading: string): Pick<AskQuestion, "question" | "at"> {
  const dot = heading.lastIndexOf(" · ");
  const at = dot === -1 ? "" : heading.slice(dot + 3).trim();
  return TIME.test(at)
    ? { question: heading.slice(0, dot).trim(), at }
    : { question: heading.trim(), at: "" };
}

/**
 * An ask's details with their `## Your questions` section taken out, and its entries: a `###`
 * heading each, then the answer. One that reads any other way stays in the details as written.
 */
export function splitAskQuestions(details: string): {
  readonly details: string;
  readonly questions: ReadonlyArray<AskQuestion>;
} {
  const whole = { details, questions: [] };
  if (!/your questions/i.test(details)) return whole;
  const lines = details.split(/\r?\n/);
  const entries: Array<{ heading: string; answer: string[] }> = [];
  let fence: string | null = null;
  let start = -1;
  let end = lines.length;
  for (const [index, line] of lines.entries()) {
    const mark = FENCE.exec(line);
    const code = fence !== null || mark !== null;
    if (mark !== null) {
      const [, run = "", info = ""] = mark;
      if (fence === null) {
        // A backtick fence's own line can't hold another backtick, or it is inline code.
        if (run.startsWith("~") || !info.includes("`")) fence = run;
      } else if (run.startsWith(fence) && info.trim() === "") fence = null;
    }
    if (start === -1) {
      if (!code && SECTION.test(line)) start = index;
      continue;
    }
    if (!code && SECTION_END.test(line)) {
      end = index;
      break;
    }
    const heading = code ? null : ENTRY.exec(line);
    if (heading !== null) entries.push({ heading: heading[1] ?? "", answer: [] });
    else if (entries.length > 0) entries.at(-1)!.answer.push(line);
    else if (line.trim() !== "") return whole;
  }
  const questions = entries.map(({ heading, answer }): AskQuestion => ({
    ...entryHeading(heading),
    answer: answer.join("\n").replace(/^\s*\n|\s+$/g, ""),
  }));
  if (questions.length === 0 || questions.some((entry) => !entry.question || !entry.answer)) {
    return whole;
  }
  return {
    details: [...lines.slice(0, start), ...lines.slice(end)].join("\n"),
    questions,
  };
}

/** The text an ask's card shows under its summary; a board.py before `details` sends the body. */
export const askDetails = (item: Pick<BoardItem, "details" | "body">) => item.details ?? item.body;

export const askQuestionCount = (item: Pick<BoardItem, "details" | "body">): number =>
  splitAskQuestions(askDetails(item)).questions.length;
