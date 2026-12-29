import { askBack } from "./askTurns.logic";
import {
  inboxNeedsRows,
  isInboxRowNow,
  type InboxItemEntry,
  type InboxModel,
  type InboxRequestEntry,
} from "./inbox.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";

export type FocusRow = InboxItemEntry | InboxRequestEntry;

/** Why a row is one for today: the same rule behind every count Focus shows. */
export type FocusReason = "request" | "urgent" | "due" | "now" | "returned";

/** Null for a row that can wait. */
export function focusReason(row: FocusRow, now: number): FocusReason | null {
  if (row.kind === "request") return "request";
  const { item } = row.row;
  if (item.labels.includes("urgent")) return "urgent";
  if (isInboxRowNow(row, now)) return item.startsAt === null ? "now" : "due";
  return askBack(item) === null ? null : "returned";
}

export interface FocusSplit {
  readonly today: ReadonlyArray<FocusRow>;
  readonly wait: ReadonlyArray<FocusRow>;
}

/**
 * Needs you in two: what is for today and what can wait, each in its usual order. A row the
 * sitting already took (`kept`) stays in today, so a label the bot drops can't pull it away.
 */
export function splitFocus(
  model: Pick<InboxModel, "needs" | "requests">,
  now: number,
  kept: ReadonlyArray<string> = [],
): FocusSplit {
  const sitting = new Set(kept);
  const today: FocusRow[] = [];
  const wait: FocusRow[] = [];
  for (const row of inboxNeedsRows(model, now)) {
    (sitting.has(row.key) || focusReason(row, now) !== null ? today : wait).push(row);
  }
  return { today, wait };
}

/** One Space's sitting: every row it took, in the order it offers them, and those it is done with. */
export interface FocusQueue {
  readonly order: ReadonlyArray<string>;
  readonly done: ReadonlyArray<string>;
}

export const EMPTY_FOCUS_QUEUE: FocusQueue = { order: [], done: [] };

const threadOf = (row: FocusRow) => (row.kind === "request" ? sidebarThreadKey(row.thread) : null);

/**
 * The sitting with today's rows laid over it. Rows keep their places; new ones join the end, but a
 * thread's next request follows the one just settled. A row that left and came back is new again.
 * `unsure` names rows whose absence proves nothing (their machine didn't answer). The sitting
 * starts over once everything in it is done.
 */
export function reconcileFocusQueue(
  queue: FocusQueue,
  today: ReadonlyArray<FocusRow>,
  unsure: (key: string) => boolean = () => false,
): FocusQueue {
  const live = new Map(today.map((row) => [row.key, row]));
  const wasDone = new Set(queue.done);
  const waiting = queue.order.filter((key) => !wasDone.has(key));
  const arrivals = today.filter((row) => wasDone.has(row.key) || !queue.order.includes(row.key));
  if (arrivals.length > 0 && !waiting.some((key) => live.has(key) || unsure(key))) {
    const followsOn = arrivals.some(
      (row) => row.kind === "request" && waiting.some((key) => key.startsWith(`${threadOf(row)}:`)),
    );
    if (!followsOn) return { order: arrivals.map((row) => row.key), done: [] };
  }
  const returned = new Set(arrivals.map((row) => row.key));
  const order = queue.order.filter((key) => !returned.has(key));
  const done = order.filter((key) => wasDone.has(key) || (!live.has(key) && !unsure(key)));
  for (const row of arrivals) {
    const thread = threadOf(row);
    const settled =
      thread === null
        ? -1
        : order.findLastIndex(
            (key) => key.startsWith(`${thread}:`) && !wasDone.has(key) && done.includes(key),
          );
    if (settled < 0) order.push(row.key);
    else order.splice(settled + 1, 0, row.key);
  }
  const next = { order, done };
  return sameKeys(next.order, queue.order) && sameKeys(next.done, queue.done) ? queue : next;
}

const sameKeys = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((key, index) => key === b[index]);

/** The rows still to do, in the sitting's order. */
export const focusWaiting = (queue: FocusQueue): ReadonlyArray<string> =>
  queue.order.filter((key) => !queue.done.includes(key));

/** The sitting without the rows still to do that can't be shown now, which keep their places in it. */
export function shownFocusQueue(queue: FocusQueue, shown: (key: string) => boolean): FocusQueue {
  const order = queue.order.filter((key) => queue.done.includes(key) || shown(key));
  return order.length === queue.order.length ? queue : { order, done: queue.done };
}

/** What follows a row: the next one still to do, then the earliest one passed over; null at the end. */
export function nextFocus(queue: FocusQueue, current: string | null): string | null {
  const waiting = focusWaiting(queue).filter((key) => key !== current);
  const place = current === null ? -1 : queue.order.indexOf(current);
  return waiting.find((key) => queue.order.indexOf(key) > place) ?? waiting[0] ?? null;
}

/** One step either way among the rows still to do; null past an end. */
export function stepFocus(queue: FocusQueue, current: string, step: 1 | -1): string | null {
  const rows = queue.order.filter((key) => key === current || !queue.done.includes(key));
  const place = rows.indexOf(current);
  return place < 0 ? (focusWaiting(queue)[0] ?? null) : (rows[place + step] ?? null);
}

export interface FocusProgress {
  /** The current row's place, from 1; null for one outside the sitting. */
  readonly place: number | null;
  readonly total: number;
  readonly left: number;
}

export function focusProgress(queue: FocusQueue, current: string | null): FocusProgress {
  const place = current === null ? -1 : queue.order.indexOf(current);
  return {
    place: place < 0 ? null : place + 1,
    total: queue.order.length,
    left: focusWaiting(queue).length,
  };
}

/** What a folded part holds, for its label. */
export interface FoldedContents {
  readonly tables: number;
  readonly code: number;
  readonly images: number;
  readonly lists: number;
  readonly paragraphs: number;
}

export interface FoldedBody {
  readonly lead: string;
  /** Null when everything shows. */
  readonly rest: { readonly text: string; readonly contents: FoldedContents } | null;
}

const LEAD_WORDS = 90;
/** A block that would take the lead past this folds whole. */
const LEAD_LIMIT = 120;
/** Less than this isn't worth a click. */
const SMALL_REST_WORDS = 30;
/** An image takes the room of about this many words. */
const IMAGE_WORDS = 60;

const HEADING = /^ {0,3}#{1,6}(?:\s|$)/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const LIST_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s/;
const DEFINITION = /^ {0,3}(\[[^\]]+\]):\s*\S/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const IMAGE = /!\[[^\]]*\]|<img\s/g;

type BlockKind = "heading" | "code" | "table" | "list" | "definition" | "paragraph";

interface Block {
  readonly kind: BlockKind;
  readonly text: string;
}

/** Markdown's blocks as far as a fold needs them: never split inside a fence, a table or a list. */
function markdownBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  const lines = markdown.replaceAll("\r\n", "\n").split("\n");
  let open: string[] = [];
  const close = () => {
    const text = open.join("\n");
    open = [];
    if (text.trim() === "") return;
    const first = text.split("\n")[0]!;
    const previous = blocks.at(-1);
    const isList = LIST_ITEM.test(first);
    // Indented text after a list belongs to its last item.
    if (previous?.kind === "list" && (isList || /^\s{2,}/.test(first))) {
      blocks[blocks.length - 1] = { kind: "list", text: `${previous.text}\n\n${text}` };
      return;
    }
    const rule = text.split("\n")[1];
    const kind: BlockKind = isList
      ? "list"
      : first.includes("|") && rule !== undefined && rule.includes("-") && TABLE_RULE.test(rule)
        ? "table"
        : "paragraph";
    blocks.push({ kind, text });
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const fence = FENCE.exec(line)?.[1];
    if (fence !== undefined) {
      const inList = open.length > 0 ? LIST_ITEM.test(open[0]!) : blocks.at(-1)?.kind === "list";
      const nested = inList && /^\s{2,}/.test(line);
      if (!nested) close();
      const code = [line];
      while (index + 1 < lines.length) {
        index += 1;
        code.push(lines[index]!);
        const end = FENCE.exec(lines[index]!)?.[1];
        if (
          end !== undefined &&
          end[0] === fence[0] &&
          end.length >= fence.length &&
          lines[index]!.trim() === end
        ) {
          break;
        }
      }
      if (nested) open.push(...code);
      else blocks.push({ kind: "code", text: code.join("\n") });
    } else if (line.trim() === "") close();
    else if (HEADING.test(line)) {
      close();
      blocks.push({ kind: "heading", text: line });
    } else if (open.length === 0 && DEFINITION.test(line)) {
      blocks.push({ kind: "definition", text: line });
    } else open.push(line);
  }
  close();
  return blocks;
}

const images = (text: string) => text.match(IMAGE)?.length ?? 0;
const words = (text: string) =>
  text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
const weight = (block: Block) =>
  (block.kind === "table" ? words(block.text.replaceAll("|", " ")) : words(block.text)) +
  images(block.text) * IMAGE_WORDS;

/** The blocks as markdown again, with the link definitions they use from the whole text. */
function joinBlocks(blocks: ReadonlyArray<Block>, definitions: ReadonlyArray<Block>): string {
  const text = blocks.map((block) => block.text).join("\n\n");
  const used = definitions.filter((block) =>
    text.toLowerCase().includes(DEFINITION.exec(block.text)![1]!.toLowerCase()),
  );
  return [text, ...(used.length > 0 ? [used.map((block) => block.text).join("\n")] : [])].join(
    "\n\n",
  );
}

/**
 * An ask's details with everything past its first heading, or past about 90 words, folded. An ask
 * with no summary shows it all: nothing else on the card would say what it is about.
 */
export function foldAskBody(summary: string, details: string): FoldedBody {
  const whole: FoldedBody = { lead: details.trim(), rest: null };
  if (summary.trim() === "") return whole;
  const parsed = markdownBlocks(details);
  const definitions = parsed.filter((block) => block.kind === "definition");
  const blocks = parsed.filter((block) => block.kind !== "definition");
  let shown = 0;
  let total = 0;
  for (const block of blocks) {
    if (block.kind === "heading" || total >= LEAD_WORDS) break;
    if (total + weight(block) > LEAD_LIMIT) break;
    total += weight(block);
    shown += 1;
  }
  const rest = blocks.slice(shown);
  const contents: FoldedContents = {
    tables: rest.filter((block) => block.kind === "table").length,
    code: rest.filter((block) => block.kind === "code").length,
    images: rest.reduce((sum, block) => sum + images(block.text), 0),
    lists: rest.filter((block) => block.kind === "list").length,
    paragraphs: rest.filter(
      (block) =>
        block.kind === "paragraph" && words(block.text.replaceAll(/!\[[^\]]*\]\([^)]*\)/g, "")) > 0,
    ).length,
  };
  const small =
    rest.reduce((sum, block) => sum + weight(block), 0) < SMALL_REST_WORDS &&
    contents.tables + contents.code + contents.images === 0;
  if (rest.length === 0 || small) return whole;
  return {
    lead: joinBlocks(blocks.slice(0, shown), definitions),
    rest: { text: joinBlocks(rest, definitions), contents },
  };
}

/**
 * A list's rows held in their places: each as it reads now, one that left as `hold` keeps it (null
 * drops it), then the new ones. Returns `kept` itself while nothing changed.
 */
export function stableRows<Row extends { readonly key: string }>(
  kept: ReadonlyArray<Row>,
  current: ReadonlyArray<Row>,
  hold: (row: Row) => Row | null,
): ReadonlyArray<Row> {
  const live = new Map(current.map((row) => [row.key, row]));
  const known = new Set(kept.map((row) => row.key));
  const rows = [
    ...kept.flatMap((row) => live.get(row.key) ?? hold(row) ?? []),
    ...current.filter((row) => !known.has(row.key)),
  ];
  return rows.length === kept.length && rows.every((row, index) => row === kept[index])
    ? kept
    : rows;
}

const INLINE_OPTIONS = 3;
/** About what fits beside a row's lines, all labels together. */
const INLINE_CHARS = 32;

/** An ask's answers where all of them fit on its row, whole; else null, and it is opened instead. */
export function inlineOptions<Option extends { readonly label: string }>(
  options: ReadonlyArray<Option>,
): ReadonlyArray<Option> | null {
  const chars = options.reduce((sum, option) => sum + option.label.length, 0);
  return options.length > 0 && options.length <= INLINE_OPTIONS && chars <= INLINE_CHARS
    ? options
    : null;
}
