import { parseBoardThreadHref } from "./board.logic";
import type { BoardItem, BoardItemOption } from "./boardData";

/** What a `do` item with no options of its own offers (bot-desk BOARD.md). */
const DO_ITEM_OPTIONS: ReadonlyArray<BoardItemOption> = ["Done", "Snooze", "Can't"].map(
  (label) => ({ label, recommended: false }),
);

export function boardItemAnswers(
  item: Pick<BoardItem, "type" | "options">,
): ReadonlyArray<BoardItemOption> {
  if (item.options.length > 0) return item.options;
  return item.type === "do" ? DO_ITEM_OPTIONS : [];
}

/** The reply a desk's thread acts on: `Board <id>: <option or text>`. */
export const boardAnswerMessage = (itemId: string, answer: string) =>
  `Board ${itemId}: ${answer.trim()}`;

// An item with no `thread` starts a thread here (Josh's chief of staff desk).
export const BOARD_FALLBACK_PROJECT = "Drommy";
export const BOARD_FALLBACK_ENVIRONMENT = "bots";

export type BoardAnswerTarget =
  | { readonly kind: "thread"; readonly environmentId: string; readonly threadId: string }
  | { readonly kind: "new"; readonly environmentId: string; readonly projectId: string }
  /** `thread` is set but isn't a thread link, so the answer has nowhere safe to go. */
  | { readonly kind: "bad-link" }
  | { readonly kind: "no-fallback" };

// Links percent-encode ids such as `mcp:…`; the thread's own id never holds a `%`.
function decodedId(id: string): string {
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.toLowerCase();

/** Where an item's answer goes: its own thread, else a new thread in Drommy on bots. */
export function resolveBoardAnswerTarget(
  thread: string | null,
  environments: ReadonlyArray<{ readonly environmentId: string; readonly label: string }>,
  projects: ReadonlyArray<{
    readonly environmentId: string;
    readonly id: string;
    readonly title: string;
    readonly archivedAt?: string | null | undefined;
  }>,
): BoardAnswerTarget {
  if (thread !== null) {
    const ref = parseBoardThreadHref(thread);
    return ref === null
      ? { kind: "bad-link" }
      : { kind: "thread", environmentId: ref.environmentId, threadId: decodedId(ref.threadId) };
  }
  const environmentIds = new Set(
    environments
      .filter((environment) => sameName(environment.label, BOARD_FALLBACK_ENVIRONMENT))
      .map((environment) => environment.environmentId),
  );
  const project = projects.find(
    (candidate) =>
      !candidate.archivedAt &&
      environmentIds.has(candidate.environmentId) &&
      sameName(candidate.title, BOARD_FALLBACK_PROJECT),
  );
  return project === undefined
    ? { kind: "no-fallback" }
    : { kind: "new", environmentId: project.environmentId, projectId: project.id };
}

export interface BoardSentAnswer {
  readonly answer: string;
  /** The item as it read when answered; a bot that rewrites it asks again. */
  readonly fingerprint: string;
  readonly sentAt: string;
  readonly environmentId: string;
  readonly threadId: string;
}

export type BoardSentAnswers = Readonly<Record<string, BoardSentAnswer>>;

export const boardAnswerFingerprint = (item: Pick<BoardItem, "ask" | "summary" | "options">) =>
  JSON.stringify([item.ask, item.summary, item.options.map((option) => option.label)]);

/** The answer already sent for this item as it reads now, or null while it can be answered. */
export function findBoardSentAnswer(
  sent: BoardSentAnswers,
  key: string,
  item: Pick<BoardItem, "ask" | "summary" | "options">,
): BoardSentAnswer | null {
  const entry = sent[key];
  return entry !== undefined && entry.fingerprint === boardAnswerFingerprint(item) ? entry : null;
}

const KEPT_SENT_ANSWERS = 100;

/** Adds an answer and keeps only the newest ones, so the record stays small. */
export function recordBoardSentAnswer(
  sent: BoardSentAnswers,
  key: string,
  entry: BoardSentAnswer,
): BoardSentAnswers {
  const entries = Object.entries({ ...sent, [key]: entry })
    .toSorted(([, a], [, b]) => b.sentAt.localeCompare(a.sentAt))
    .slice(0, KEPT_SENT_ANSWERS);
  return Object.fromEntries(entries);
}
