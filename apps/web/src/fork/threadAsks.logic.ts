/**
 * Asks a bot writes into its conversation, read from the messages alone; FORK.md has the format.
 * Only a later block, a `closed` marker or the user's own `(ask:id)` ends one, so an ask can stay
 * too long but never vanish.
 */

export interface AskChoice {
  readonly label: string;
  readonly recommended: boolean;
}

export interface ThreadAsk {
  readonly id: string;
  readonly question: string;
  /** What the bot wrote between the question and its choices; null for none. */
  readonly reason: string | null;
  /** Empty for an ask answered in words. */
  readonly choices: readonly AskChoice[];
  /** The message that asks it now; a replaced ask is another one to answer. */
  readonly messageId: string;
  /** When the user was first asked, in epoch milliseconds; replacing an ask keeps it. */
  readonly since: number;
}

/** An ask as asked by one message: asked again, it is another one to answer. */
export const askVersion = (ask: Pick<ThreadAsk, "id" | "messageId">) =>
  `${ask.id}\n${ask.messageId}`;

export type AskEvent =
  | { readonly type: "asked"; readonly ask: Omit<ThreadAsk, "messageId" | "since"> }
  | { readonly type: "closed"; readonly id: string }
  | { readonly type: "answered"; readonly id: string };

/** One message of the conversation, with what it did to the thread's asks. */
export interface AskLogEntry {
  readonly messageId: string;
  readonly at: number;
  readonly events?: readonly AskEvent[];
}

export interface AskMessage {
  readonly messageId: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly at: number;
  /** The user wrote it; not an agent, a schedule or a linked environment. */
  readonly fromUser: boolean;
}

const ASK_ID = "[A-Za-z0-9][\\w.-]*";
const MARKER = new RegExp(`<!--\\s*(?:ask:(${ASK_ID})(\\s+closed)?|(/ask))\\s*-->`, "gu");
const ANSWER = new RegExp(`\\(ask:(${ASK_ID})\\)[ \\t]*$`, "gmu");
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/u;
const NUMBERED = /^\s{0,3}\d{1,2}[.)]\s+(.*)$/u;
const RECOMMENDED = /\s*[([]recommended[)\]]\s*[.!]?\s*$/iu;

/** Blanks fenced code, so a bot showing the format in a code block asks nothing. */
function withoutFencedCode(text: string): string {
  let fence: string | null = null;
  return text
    .split("\n")
    .map((line) => {
      const match = FENCE.exec(line);
      if (fence === null) {
        if (match === null) return line;
        fence = match[1]!;
        return "";
      }
      const closes =
        match !== null &&
        match[1]![0] === fence[0] &&
        match[1]!.length >= fence.length &&
        match[2]!.trim() === "";
      if (closes) fence = null;
      return "";
    })
    .join("\n");
}

/**
 * One line without its emphasis, code marks and link targets. The panel shows it as it is and the
 * answer repeats it, so what goes out as the user's words is what they read.
 */
function plainLine(text: string): string {
  return text
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/gu, "$1")
    .replace(/(\*\*|__)(?!\s)(.+?)(?<!\s)\1/gu, "$2")
    .replace(/`([^`]+)`/gu, "$1")
    .trim();
}

function parseAskBody(id: string, body: string): Omit<ThreadAsk, "messageId" | "since"> {
  const lines = body.split("\n");
  const first = lines.findIndex((line) => line.trim() !== "");
  if (first < 0) return { id, question: id, reason: null, choices: [] };
  const headless = NUMBERED.test(lines[first]!);
  const question = headless ? id : plainLine(lines[first]!);
  const reason: string[] = [];
  const choices: string[] = [];
  let inChoice = false;
  for (const line of lines.slice(headless ? first : first + 1)) {
    const numbered = NUMBERED.exec(line);
    if (numbered !== null) {
      choices.push(numbered[1]!.trim());
      inChoice = true;
    } else if (line.trim() === "") {
      inChoice = false;
      reason.push("");
    } else if (inChoice) {
      choices[choices.length - 1] += ` ${line.trim()}`;
    } else {
      reason.push(line.trimEnd());
    }
  }
  const why = reason.join("\n").trim();
  return {
    id,
    question,
    reason: why === "" ? null : why.replace(/\n{3,}/gu, "\n\n"),
    choices: choices
      .filter((choice) => choice !== "")
      .map((choice) => ({
        label: plainLine(choice.replace(RECOMMENDED, "")),
        recommended: RECOMMENDED.test(choice),
      })),
  };
}

/** What a bot's message does to its thread's asks, in the order it wrote them. */
export function parseAskEvents(text: string): readonly AskEvent[] {
  if (!text.includes("<!--")) return [];
  const source = withoutFencedCode(text);
  const markers = [...source.matchAll(MARKER)];
  return markers.flatMap((marker, index): AskEvent[] => {
    const [whole, id, closed] = marker;
    if (id === undefined) return [];
    if (closed !== undefined) return [{ type: "closed", id }];
    // With no end marker the ask runs to the next marker, or the message's end.
    const body = source
      .slice(marker.index + whole.length, markers[index + 1]?.index)
      .replace(/<!--[\s\S]*?(?:-->|$)/gu, "");
    return [{ type: "asked", ask: parseAskBody(id, body) }];
  });
}

/** The asks a message from the user answers. */
export function parseAnsweredAskIds(text: string): readonly string[] {
  return [...new Set([...text.matchAll(ANSWER)].map((match) => match[1]!))];
}

export function askLogEntry(message: AskMessage): AskLogEntry {
  const events: readonly AskEvent[] =
    message.role === "assistant"
      ? parseAskEvents(message.text)
      : message.fromUser
        ? parseAnsweredAskIds(message.text).map((id) => ({ type: "answered", id }))
        : [];
  return {
    messageId: message.messageId,
    at: message.at,
    ...(events.length > 0 ? { events } : {}),
  };
}

/** The asks still open after `log`, which holds the conversation's messages oldest first. */
export function openAsks(log: readonly AskLogEntry[]): readonly ThreadAsk[] {
  const open = new Map<string, ThreadAsk>();
  for (const entry of log) {
    for (const event of entry.events ?? []) {
      if (event.type === "asked") {
        open.set(event.ask.id, {
          ...event.ask,
          messageId: entry.messageId,
          since: open.get(event.ask.id)?.since ?? entry.at,
        });
      } else open.delete(event.id);
    }
  }
  return [...open.values()];
}

/** How many of the newest messages without asks a log keeps, to find where a later read joins it. */
export const ASK_LOG_TAIL = 60;

/** The log without the older messages that asked, closed and answered nothing. */
export function compactAskLog(log: readonly AskLogEntry[]): readonly AskLogEntry[] {
  const tail = log.length - ASK_LOG_TAIL;
  return log.filter((entry, index) => index >= tail || entry.events !== undefined);
}

/**
 * The log once `newest`, the conversation's newest messages, is read: everything from the first
 * message both hold is replaced, so a message since undone goes too. Null when they share none,
 * and older messages are needed to join them.
 */
export function joinAskLog(
  log: readonly AskLogEntry[],
  newest: readonly AskLogEntry[],
): readonly AskLogEntry[] | null {
  const position = new Map(log.map((entry, index) => [entry.messageId, index]));
  for (const [index, entry] of newest.entries()) {
    const at = position.get(entry.messageId);
    if (at !== undefined) return [...log.slice(0, at), ...newest.slice(index)];
  }
  return null;
}

/** One ask's answer: a choice's own words, or the user's. */
export interface AskAnswer {
  readonly ask: Pick<ThreadAsk, "id" | "question">;
  readonly answer: string;
}

// The marker names an ask only where the message builder puts it.
const withoutMarkers = (text: string) => text.replaceAll("(ask:", "(ask ");

/**
 * One ordinary message that names each question and its answer in words, with the ask's id for the
 * bot, then whatever the user typed along.
 */
export function askAnswerMessage(answers: readonly AskAnswer[], note = ""): string {
  const parts = answers.map(
    ({ ask, answer }) =>
      `**${withoutMarkers(ask.question)}**\n${withoutMarkers(answer.trim())} (ask:${ask.id})`,
  );
  return [...parts, ...(note.trim() === "" ? [] : [note.trim()])].join("\n\n");
}
