import {
  askBlocks,
  askVersion,
  type AskBlock,
  type AskOutcome,
  type ThreadAsk,
} from "./threadAsks.logic";

const ASK_MARKER = "<!-- ask:";
export const mayHoldAsk = (text: string): boolean => text.includes(ASK_MARKER);

/** A plain line as Markdown that shows it as it is. */
const plainAsMarkdown = (line: string) => line.replace(/[\\`*_[\]<>#|~$&!]/gu, "\\$&");

/**
 * A bot's message with each ask the panel holds as its question alone, and each answered one as
 * the question with its answer. Any other keeps all its text; null when that is every one.
 * `holdsOpen`: an open ask is among the shortened ones.
 */
export function shrinkAsks(input: {
  readonly text: string;
  readonly messageId: string;
  readonly outcomes: ReadonlyMap<string, AskOutcome>;
  /** The panel shows the open asks in full. */
  readonly panelOpen: boolean;
}): { readonly text: string; readonly holdsOpen: boolean } | null {
  const { text, messageId, outcomes, panelOpen } = input;
  let holdsOpen = false;
  const lineOf = ({ event }: AskBlock): string | null => {
    if (event.type !== "asked") return null;
    const outcome = outcomes.get(askVersion({ id: event.ask.id, messageId }));
    const question = `**${plainAsMarkdown(event.ask.question)}**`;
    if (outcome?.state === "answered") {
      return outcome.answer === null
        ? question
        : `${question} ✓ ${plainAsMarkdown(outcome.answer)}`;
    }
    if (outcome?.state !== "open" || !panelOpen) return null;
    holdsOpen = true;
    return question;
  };
  const lines = askBlocks(text).flatMap((block) => {
    const line = lineOf(block);
    return line === null ? [] : [{ ...block, line }];
  });
  if (lines.length === 0) return null;
  const bullet = lines.length > 1 ? "- " : "";
  let shown = "";
  let from = 0;
  for (const { start, end, line } of lines) {
    const between = text.slice(from, start);
    // Lines that follow each other make one list.
    shown += from > 0 && between.trim() === "" ? "\n" : `${between.trimEnd()}\n\n`;
    shown += bullet + line;
    from = end;
  }
  const rest = text.slice(from);
  return {
    text: `${shown}${rest.trim() === "" ? "" : `\n\n${rest.trimStart()}`}`.trimStart(),
    holdsOpen,
  };
}

/** What Explain sends to a side chat, before the question itself. */
const EXPLAIN_PROMPT = `Explain this question so I can answer it without reading the thread. Use plain language and keep it under 150 words:
- What this is about and why it came up
- What has changed since you asked, if anything
- What happens with each choice
- What you'd pick and why

Only explain. This is not an answer or an approval, so don't change or start anything.`;

export const askExplainPrompt = (ask: ThreadAsk): string =>
  [
    EXPLAIN_PROMPT,
    [ask.question, ask.reason].filter((part) => part !== null).join("\n"),
    ask.choices.map((choice, index) => `${index + 1}. ${choice.label}`).join("\n"),
  ]
    .filter((part) => part !== "")
    .join("\n\n");
