/**
 * Asks a bot writes into its conversation, read from the messages alone; FORK.md has the format.
 * Only a later block, a `closed` marker or the user's own marked answer ends one, so an ask can
 * stay too long but never vanish.
 */

/** What an answer that is only attachments says, so it still names the item. */
const ATTACHED_ANSWER = "(see attached)";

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
  | {
      readonly type: "answered";
      readonly id: string;
      /** The message whose ask it answers; absent for a marker the user typed. */
      readonly askedBy?: string;
      readonly answer?: string;
    }
  | { readonly type: "waits"; readonly wait: Pick<OpenWait, "id" | "what" | "until"> }
  | { readonly type: "waited"; readonly id: string };

/** A person or thing outside the app that the bot marked its thread as waiting for. */
export interface OpenWait {
  readonly id: string;
  readonly what: string;
  /** The day to check by, `YYYY-MM-DD`, if the mark has one. */
  readonly until?: string;
  /** When it was first marked, in epoch milliseconds, and when last. */
  readonly since: number;
  readonly at: number;
}

/** One message of the conversation, with what it did to the thread's asks and waits. */
export interface AskLogEntry {
  readonly messageId: string;
  readonly at: number;
  readonly events?: readonly AskEvent[];
  /** The user's, waiting for the running turn to end; it can still be taken back. */
  readonly queued?: true;
  /** The thread whose agent wrote it, or null for anyone else who gave this one work. */
  readonly askedFrom?: string | null;
}

export interface AskMessage {
  readonly messageId: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly at: number;
  /** The user wrote it; not an agent, a schedule or a linked environment. */
  readonly fromUser: boolean;
  /** The thread moved here from another machine with it, so its answers name messages of old. */
  readonly moved?: boolean;
  readonly askedFrom?: string | null | undefined;
}

const ASK_ID = "[A-Za-z0-9][\\w.-]*";
const MARKER = new RegExp(`<!--\\s*(?:ask:(${ASK_ID})(\\s+closed)?|(/ask))\\s*-->`, "gu");
// The hidden comment askAnswerMessage writes, or the same said in words.
const ANSWER = new RegExp(
  `^(.*?)[ \\t]*(?:<!--\\s*ask:(${ASK_ID})\\s+answered(?::(\\S+))?\\s*-->|\\(ask:(${ASK_ID})\\))[ \\t]*$`,
  "gmu",
);
const WAIT = new RegExp(`<!--\\s*wait:(${ASK_ID})(?=\\s)([\\s\\S]*?)-->`, "gu");
// A mark's link is for the script that watches for the reply.
const SLACK_LINK =
  /https:\/\/[\w-]+\.slack\.com\/archives\/\w+\/p\d{16}(?:\?[^\s>]*?thread_ts=[\d.]+)?[^\s>]*/gu;
const UNTIL = /\buntil:(\d{4}-\d{2}-\d{2})\b/gu;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)\r?$/u;
const NUMBERED = /^\s{0,3}\d{1,2}[.)]\s+(.*)$/u;
const RECOMMENDED = /\s*[([]recommended[)\]]\s*[.!]?\s*$/iu;

const blank = (line: string) => " ".repeat(line.length);

/** Blanks fenced code in place, so a bot showing the format in a code block asks nothing. */
function withoutFencedCode(text: string): string {
  let fence: string | null = null;
  return text
    .split("\n")
    .map((line) => {
      const match = FENCE.exec(line);
      if (fence === null) {
        if (match === null) return line;
        fence = match[1]!;
        return blank(line);
      }
      const closes =
        match !== null &&
        match[1]![0] === fence[0] &&
        match[1]!.length >= fence.length &&
        match[2]!.trim() === "";
      if (closes) fence = null;
      return blank(line);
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

/** An ask block of a bot's message, and where it is written. */
export interface AskBlock {
  readonly start: number;
  readonly end: number;
  readonly event: Extract<AskEvent, { readonly type: "asked" | "closed" }>;
}

export function askBlocks(text: string): readonly AskBlock[] {
  if (!text.includes("<!--")) return [];
  const source = withoutFencedCode(text);
  const markers = [...source.matchAll(MARKER)];
  return markers.flatMap((marker, index): AskBlock[] => {
    const [whole, id, closed] = marker;
    if (id === undefined) return [];
    const start = marker.index;
    const from = start + whole.length;
    if (closed !== undefined) return [{ start, end: from, event: { type: "closed", id } }];
    // With no end marker the ask runs to the next marker, or the message's end.
    const next = markers[index + 1];
    const until = next?.index ?? source.length;
    const body = source.slice(from, until).replace(/<!--[\s\S]*?(?:-->|$)/gu, "");
    return [
      {
        start,
        end: next?.[3] === undefined ? until : until + next[0].length,
        event: { type: "asked", ask: parseAskBody(id, body) },
      },
    ];
  });
}

/** What a bot's message does to its thread's asks, in the order it wrote them. */
export const parseAskEvents = (text: string): readonly AskEvent[] =>
  askBlocks(text).map(({ event }) => event);

/** The same for its waits; the script that watches for replies reads the marks by these rules too. */
export function parseWaitEvents(text: string): readonly AskEvent[] {
  if (!text.includes("wait:")) return [];
  const source = withoutFencedCode(text);
  // Past the last end no mark can match, and looking for one from each start there would take long.
  const marks = source.slice(0, source.lastIndexOf("-->") + 3).matchAll(WAIT);
  return [...marks].map(([, id = "", body = ""]): AskEvent => {
    const rest = body.trim();
    if (rest === "closed") return { type: "waited", id };
    const until = [...rest.matchAll(UNTIL)][0]?.[1];
    const what = rest
      .replace(SLACK_LINK, "")
      .replace(UNTIL, "")
      .replaceAll("slack:", "")
      .replace(/\s+/gu, " ")
      .replace(/^[\s,;]+|[\s,;]+$/gu, "");
    return { type: "waits", wait: { id, what: what || id, ...(until ? { until } : {}) } };
  });
}

const ANSWERED_QUESTION = /^\*\*.*\*\*\n/mu;
const ANSWER_LENGTH = 200;

/** The asks a message from the user answers, each once. */
function parseAnswers({ text, moved }: AskMessage): readonly AskEvent[] {
  const answers = new Map<string, AskEvent>();
  let from = 0;
  for (const match of text.matchAll(ANSWER)) {
    const [, lastLine = "", marked, askedBy, typed] = match;
    // The panel's answer can have more lines, back to the question it repeats.
    const said = text.slice(from, match.index + lastLine.length);
    const question = marked === undefined ? null : ANSWERED_QUESTION.exec(said);
    const whole = question === null ? lastLine : said.slice(question.index + question[0].length);
    const short = whole.replace(/\s+/gu, " ").trim();
    const answer =
      short.length > ANSWER_LENGTH ? `${short.slice(0, ANSWER_LENGTH).trimEnd()}…` : short;
    from = match.index + match[0].length;
    // A queued message edited down to its marker answers nothing.
    if (marked !== undefined && answer === "") continue;
    const id = marked ?? typed!;
    answers.set(id, {
      type: "answered",
      id,
      ...(askedBy === undefined || moved ? {} : { askedBy }),
      ...(answer === "" ? {} : { answer }),
    });
  }
  return [...answers.values()];
}

const ANSWER_COMMENT = new RegExp(
  `[ \\t]*<!--\\s*ask:${ASK_ID}\\s+answered(?::\\S+)?\\s*-->[ \\t]*$`,
  "gmu",
);
/** A sent answer without its hidden markers, as the chat shows it. */
export const withoutAnswerMarkers = (text: string): string =>
  text.includes("<!--") ? text.replace(ANSWER_COMMENT, "") : text;

/** Whether the message answers an ask, as the panel over the message box writes it. */
export const answersAsk = (text: string): boolean => withoutAnswerMarkers(text) !== text;

export function askLogEntry(message: AskMessage): AskLogEntry {
  const events: readonly AskEvent[] =
    message.role === "assistant"
      ? [...parseAskEvents(message.text), ...parseWaitEvents(message.text)]
      : message.fromUser
        ? parseAnswers(message)
        : [];
  return {
    messageId: message.messageId,
    at: message.at,
    ...(events.length > 0 ? { events } : {}),
    ...(message.askedFrom === undefined ? {} : { askedFrom: message.askedFrom }),
  };
}

const askedLast = (log: readonly AskLogEntry[]) =>
  log.findLast((entry) => entry.askedFrom !== undefined);

/** The thread whose message this one works on; null for anyone else's, or when it isn't known. */
export const worksFor = (log: readonly AskLogEntry[]): string | null =>
  askedLast(log)?.askedFrom ?? null;

/**
 * Whether the thread's bot said something after the message. Until then it can be taken back, or
 * stopped unread.
 */
export const isReadBy = (log: readonly AskLogEntry[], messageId: string): boolean =>
  log
    .slice(log.findIndex((entry) => entry.messageId === messageId) + 1)
    .some((entry) => entry.askedFrom === undefined && entry.queued === undefined);

/** What became of an ask as one message asked it. */
export type AskOutcome =
  | { readonly state: "open" | "closed" | "replaced" }
  | {
      readonly state: "answered";
      readonly answer: string | null;
      /** The message that answered it. */
      readonly messageId: string;
    };

/**
 * Plays `log`, the conversation's messages oldest first. An answer ends only the ask it was
 * written for: one that waited in the queue while the bot asked anew, or was copied from another
 * thread, leaves the ask open.
 */
function playAskLog(log: readonly AskLogEntry[]) {
  const open = new Map<string, ThreadAsk>();
  const outcomes = new Map<string, AskOutcome>();
  for (const entry of log) {
    for (const event of entry.events ?? []) {
      if (event.type === "asked") {
        const before = open.get(event.ask.id);
        if (before !== undefined) outcomes.set(askVersion(before), { state: "replaced" });
        const ask = {
          ...event.ask,
          messageId: entry.messageId,
          since: before?.since ?? entry.at,
        };
        open.set(ask.id, ask);
        outcomes.set(askVersion(ask), { state: "open" });
        continue;
      }
      if (event.type !== "answered" && event.type !== "closed") continue;
      const ask = open.get(event.id);
      if (ask === undefined) continue;
      if (event.type === "answered") {
        if (event.askedBy !== undefined && event.askedBy !== ask.messageId) continue;
        outcomes.set(askVersion(ask), {
          state: "answered",
          answer: event.answer ?? null,
          messageId: entry.messageId,
        });
      } else outcomes.set(askVersion(ask), { state: "closed" });
      open.delete(event.id);
    }
  }
  return { open: [...open.values()], outcomes };
}

/** The asks still open after `log`. */
export const openAsks = (log: readonly AskLogEntry[]): readonly ThreadAsk[] => playAskLog(log).open;

/** The waits still open after `log`: a later mark with the id replaces one, or closes it. */
export function openWaits(log: readonly AskLogEntry[]): readonly OpenWait[] {
  const open = new Map<string, OpenWait>();
  for (const { at, events = [] } of log) {
    for (const event of events) {
      if (event.type === "waited") open.delete(event.id);
      if (event.type !== "waits") continue;
      const since = open.get(event.wait.id)?.since ?? at;
      open.set(event.wait.id, { ...event.wait, since, at });
    }
  }
  return [...open.values()];
}

/** What became of every ask in `log`, by askVersion. */
export const askOutcomes = (log: readonly AskLogEntry[]): ReadonlyMap<string, AskOutcome> =>
  playAskLog(log).outcomes;

/** How many of the newest messages without asks a log keeps, to find where a later read joins it. */
export const ASK_LOG_TAIL = 60;

/** The log without the older messages that did nothing to asks or waits, but for who it works for. */
export function compactAskLog(log: readonly AskLogEntry[]): readonly AskLogEntry[] {
  const tail = log.length - ASK_LOG_TAIL;
  const asked = askedLast(log);
  return log.filter(
    (entry, index) => index >= tail || entry.events !== undefined || entry === asked,
  );
}

/**
 * The log once `newest`, the conversation's newest messages, is read: everything from the first
 * message both hold is replaced, so a message since undone goes too. Null when they share none,
 * and older messages are needed to join them. Both hold only messages with a place in it.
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
  readonly ask: Pick<ThreadAsk, "id" | "question" | "messageId">;
  readonly answer: string;
  /** What goes out attached for it. */
  readonly files?: readonly string[];
}

// The markers name an ask only where the message builder puts them; anything else stays as typed.
const TYPED_ANSWER = new RegExp(`\\(ask:(?=${ASK_ID}\\)[ \\t]*$)`, "gmu");
const withoutMarkers = (text: string) =>
  text.replace(TYPED_ANSWER, "(ask ").replace(/<!--(?=\s*ask:)/gu, "<!- -");

/**
 * One ordinary message that names each question and its answer in words. The ask's id, for the
 * bot, goes in a comment, which the clients leave out.
 */
export const askAnswerMessage = (answers: readonly AskAnswer[]): string =>
  answers
    .map(({ ask, answer, files = [] }) => {
      const said = withoutMarkers(answer.trim() || ATTACHED_ANSWER);
      const attached = withoutMarkers(files.join(", ").replace(/\s+/gu, " "));
      return [
        `**${withoutMarkers(ask.question)}**`,
        `${said} <!-- ask:${ask.id} answered:${ask.messageId} -->`,
        ...(files.length === 0 ? [] : [`Attached: ${attached}`]),
      ].join("\n");
    })
    .join("\n\n");
