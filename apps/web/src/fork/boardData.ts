import { parseScopedProjectKey } from "@t3tools/client-runtime/environment";
import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import { parseUrl } from "@t3tools/shared/url";
import { replaceEqualDeep } from "@tanstack/react-router";
import { getMessages, msg } from "gt-react";
import { useSyncExternalStore } from "react";

import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { useEnvironmentsWithScope } from "~/state/session";

import {
  BOARD_DISCOVERING,
  environmentBoardSource,
  legacySourceEnvironment,
  mergeBoards,
  orderEnvironments,
  type LoadedBoard,
} from "./boardDiscovery";
import { legacyBoardSource, parseBoardFile, useBoardFile } from "./boardSource";
import { useForkSettings } from "./forkSettings";
import { readerScore, type ReaderScore } from "./readerScores";

/** One open item from a desk's open/*.md, as bot-desk board.py's page_data writes it. */
export interface BoardItem {
  readonly id: string;
  /** "send" | "decide" | "do", or whatever a desk wrote. */
  readonly type: string;
  readonly ask: string;
  /** "now" | "anytime" | "later", or whatever a desk wrote. */
  readonly when: string;
  /**
   * The item's start time (ISO), or null. Before it the item reads as "anytime", from then on as
   * "now"; judged on every read, so it switches without a rebuild of the board.
   */
  readonly startsAt: string | null;
  readonly unblocks: ReadonlyArray<string>;
  /** Set when the item is not ready yet: the reason. */
  readonly banner: string | null;
  /** The item's file on the machine that built the board. */
  readonly path: string;
  readonly body: string;
  readonly checked: string | null;
  readonly rank: number | null;
  readonly reach: number;
  /** The slug of one of its desk's `domains`, or null when the desk doesn't tag items. */
  readonly domain: string | null;
  readonly labels: ReadonlyArray<string>;
  /** One or two sentences: why it matters now and what the bot recommends. */
  readonly summary: string;
  readonly options: ReadonlyArray<BoardItemOption>;
  /** The `t3-thread://` link of the thread that owns the item, where answers go. */
  readonly thread: string | null;
  /** The body without its folded sections; null from a board.py that predates the split. */
  readonly details: string | null;
  /** History, Background and For … sections, shown collapsed. */
  readonly folds: ReadonlyArray<BoardItemFoldSection>;
  /** `working` while a bot acts on Josh's answer; null when the item waits on him. */
  readonly status: string | null;
  /** Whose move it is, from a desk that keeps ask histories; it then decides, not `status`. */
  readonly turn?: BoardTurn;
  /** Since when (ISO); null before anything was sent on the ask. */
  readonly turnSince?: string | null;
  /** The ask's history, oldest first. */
  readonly turns?: ReadonlyArray<BoardTurnEntry>;
  /** On an ask back with the user: how it reads against what he had in front of him when he wrote. */
  readonly changes?: BoardItemChanges;
}

export type BoardTurn = "josh" | "bot";

/** The words an ask had, without its folded sections. */
interface BoardItemWords {
  readonly ask: string;
  readonly summary: string;
  readonly details: string;
}

/** A run of an ask's details that is all new or all as it was; the parts join into the details. */
export interface BoardItemPart {
  readonly text: string;
  readonly new: boolean;
  /** How many paragraphs or list items it holds. */
  readonly count: number;
}

/** `new` is an ask mostly rewritten, which marks no parts. */
type BoardItemChanges =
  | { readonly state: "same" }
  | {
      readonly state: "some" | "new";
      readonly before: BoardItemWords;
      readonly askNew: boolean;
      readonly summaryNew: boolean;
      readonly parts: ReadonlyArray<BoardItemPart>;
    };

/** One entry of an ask's history (bot-desk BOARD.md, "Ask histories"). */
export interface BoardTurnEntry {
  readonly at: string;
  readonly by: BoardTurn;
  /** Josh's `message`, or the bot's `reply`, `working` or `changed`. */
  readonly kind: string;
  readonly text: string;
  /** The thread and T3 message a message went out as. */
  readonly environmentId?: string | undefined;
  readonly threadId?: string | undefined;
  readonly messageId?: string | undefined;
}

export interface BoardItemOption {
  readonly label: string;
  readonly recommended: boolean;
}

export interface BoardItemFoldSection {
  readonly title: string;
  readonly text: string;
}

export interface BoardWorkRow {
  readonly domain?: string | null;
  readonly labels?: ReadonlyArray<string>;
  readonly id: string;
  readonly url: string | null;
  readonly section: string;
  readonly cols: ReadonlyArray<string>;
  readonly cells: ReadonlyArray<string>;
  readonly blockedBy: ReadonlyArray<string>;
  readonly unblocks: ReadonlyArray<string>;
}

/** An item a desk closed lately, as board.py lists it newest first (its last 7 days). */
export interface BoardDoneItem {
  readonly id: string;
  readonly ask: string;
  readonly type: string;
  readonly summary: string;
  readonly domain: string | null;
  readonly labels: ReadonlyArray<string>;
  /** The `t3-thread://` link of the thread that owned it. */
  readonly thread: string | null;
  /** When it closed (ISO). */
  readonly closedAt: string;
  /** Its history, from a desk that keeps them. */
  readonly turns?: ReadonlyArray<BoardTurnEntry>;
}

export interface BoardTodayEvent {
  readonly t: string;
  readonly text: string;
}

/** An area a desk sorts its items into, in the desk's order. */
export interface BoardDomain {
  readonly slug: string;
  readonly label: string;
  readonly color: string;
}

/** A project's plan as its desk keeps it on the Board, for the Inbox's Projects and Work Home. */
export interface BoardProjectPlan {
  /** Empty from a board.py that predates names. */
  readonly name: string;
  /** The project thread's `t3-thread://` link; null for a desk without project threads. */
  readonly thread: string | null;
  readonly priority: string;
  readonly due: string;
  readonly next: string;
  /** Verified checkpoints; null when the thread hasn't assessed the stage. */
  readonly verified: ReadonlyArray<string> | null;
  /** The project's own big pieces in order; null when the thread keeps none. */
  readonly chunks: ReadonlyArray<BoardProjectChunk> | null;
  /** What the project waits on, since an ISO time; null when nothing blocks it. */
  readonly waiting: BoardProjectWaiting | null;
  /** Shown among the sidebar's project widgets. */
  readonly pinned: boolean;
  /** When the entry's content last changed (ISO), as board.py stamps it; null when unstamped. */
  readonly updatedAt: string | null;
  /** The Linear project's https URL, or null. */
  readonly linear: string | null;
}

export const boardChunkStates = ["done", "active", "waiting", "todo"] as const;
export type BoardChunkState = (typeof boardChunkStates)[number];

export interface BoardProjectChunk {
  readonly title: string;
  readonly state: BoardChunkState;
  readonly note: string;
}

export interface BoardProjectWaiting {
  readonly on: string;
  readonly since: string;
}

/** How the stall watchdog judges an open run (RUNS.md); an unknown state reads as running. */
const boardRunStates = ["running", "slow", "stalled", "offline"] as const;
export type BoardRunState = (typeof boardRunStates)[number];

export const boardRunStepStatuses = ["pending", "running", "done", "failed", "stopped"] as const;
export type BoardRunStepStatus = (typeof boardRunStepStatuses)[number];

export interface BoardRunStep {
  readonly name: string;
  readonly status: BoardRunStepStatus;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly summary: string | null;
}

export interface BoardRunEvent {
  readonly at: string;
  readonly text: string;
  /** The step it was logged in, by name; null when the job didn't say. */
  readonly step: string | null;
}

/** One long AI job's run file as the desk's Board publishes it (`desks[i].runs`, RUNS.md). */
export interface BoardRun {
  /** `<project>/<slug>`. */
  readonly id: string;
  readonly title: string;
  readonly goal: string | null;
  readonly host: string | null;
  /** The run file's own status: running, done, failed or stopped, or whatever a job wrote. */
  readonly status: string;
  readonly state: BoardRunState;
  readonly stateSince: string | null;
  readonly steps: ReadonlyArray<BoardRunStep>;
  /** The running step's index, or null. */
  readonly current: number | null;
  /** The last few, oldest first. */
  readonly events: ReadonlyArray<BoardRunEvent>;
  readonly lastEvent: { readonly at: string; readonly text: string } | null;
  readonly startedAt: string | null;
  readonly updatedAt: string | null;
  readonly environmentId: string | null;
  readonly threadId: string | null;
  /** The owner thread's `t3-thread://` link. */
  readonly thread: string | null;
  /** One line for the card's alert strip. */
  readonly note: string | null;
  readonly domain: string | null;
}

export interface BoardDesk {
  readonly projects?: readonly BoardProjectPlan[];
  /** Empty from a board.py that predates the Running feed. */
  readonly runs?: readonly BoardRun[];
  readonly benchmarks?: readonly ReaderScore[];
  readonly name: string;
  readonly slug: string;
  readonly items: ReadonlyArray<BoardItem>;
  /** Empty from a board.py that predates it. */
  readonly done: ReadonlyArray<BoardDoneItem>;
  readonly rows: ReadonlyArray<BoardWorkRow>;
  readonly today: ReadonlyArray<BoardTodayEvent>;
  readonly errors: ReadonlyArray<string>;
  /** Empty for desks that don't tag their items. */
  readonly domains: ReadonlyArray<BoardDomain>;
  /** The desk's label vocabulary, in chip order. */
  readonly labels: ReadonlyArray<string>;
  /** board.json's `thread`: the desk's main thread, where answers go by default. */
  readonly thread: string | null;
  /** The slug the desk's own board uses, when the merge renamed it to keep slugs unique. */
  readonly sourceSlug?: string;
  /** The environment whose Board holds the desk, set by the merge. */
  readonly environmentId?: string | null;
  /** The Board source the desk was read from, set by the merge. */
  readonly source?: string;
}

export interface BoardData {
  readonly built: string;
  readonly desks: ReadonlyArray<BoardDesk>;
}

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, fallback = "") => (typeof value === "string" ? value : fallback);
const textOrNull = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);
const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
const present = <T>(value: T | null): value is T => value !== null;
const finite = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

function parseOption(value: unknown): BoardItemOption | null {
  if (typeof value === "string") {
    const label = value.trim();
    const recommended = label.endsWith("*");
    const bare = recommended ? label.slice(0, -1).trim() : label;
    return bare === "" ? null : { label: bare, recommended };
  }
  if (!isRecord(value)) return null;
  const label = text(value.label).trim();
  return label === "" ? null : { label, recommended: value.recommended === true };
}

/** board.py's `[{label, recommended}]`, or the frontmatter's own `A | B* | C`. */
function parseOptions(value: unknown): BoardItemOption[] {
  const entries = typeof value === "string" ? value.split("|") : Array.isArray(value) ? value : [];
  return entries.map(parseOption).filter(present);
}

function parseFold(value: unknown): BoardItemFoldSection | null {
  if (!isRecord(value)) return null;
  const title = text(value.title).trim();
  return title === "" ? null : { title, text: text(value.text) };
}

function parseStartsAt(value: unknown): string | null {
  const startsAt = textOrNull(value);
  return startsAt !== null && Number.isFinite(Date.parse(startsAt)) ? startsAt : null;
}

function parseTurnEntry(value: unknown): BoardTurnEntry | null {
  if (!isRecord(value)) return null;
  const at = isoOrNull(value.at);
  const kind = text(value.kind);
  if (at === null || kind === "" || (value.by !== "josh" && value.by !== "bot")) return null;
  // `<environment>/<thread>`; a thread's own id can hold a slash, an environment's can't.
  const [, environmentId, threadId] = /^([^/]+)\/(.+)$/.exec(text(value.thread)) ?? [];
  return {
    at,
    by: value.by,
    kind,
    text: text(value.text),
    ...(environmentId === undefined ? {} : { environmentId, threadId }),
    ...(textOrNull(value.messageId) === null ? {} : { messageId: text(value.messageId) }),
  };
}

const parseTurns = (value: unknown): BoardTurnEntry[] =>
  Array.isArray(value) ? value.map(parseTurnEntry).filter(present) : [];

function parsePart(value: unknown): BoardItemPart | null {
  if (!isRecord(value) || typeof value.text !== "string") return null;
  return { text: value.text, new: value.new === true, count: finite(value.count) ?? 1 };
}

/** Undefined for anything half-read, so the ask shows whole and unmarked. */
function parseChanges(value: unknown): BoardItemChanges | undefined {
  if (!isRecord(value)) return undefined;
  if (value.state === "same") return { state: "same" };
  if ((value.state !== "some" && value.state !== "new") || !isRecord(value.before)) {
    return undefined;
  }
  const list = value.state === "some" ? value.parts : [];
  if (!Array.isArray(list)) return undefined;
  const parts = list.map(parsePart).filter(present);
  if (parts.length < list.length) return undefined;
  return {
    state: value.state,
    before: {
      ask: text(value.before.ask),
      summary: text(value.before.summary).trim(),
      details: text(value.before.details),
    },
    askNew: value.askNew === true,
    summaryNew: value.summaryNew === true,
    parts,
  };
}

function parseItem(value: unknown): BoardItem | null {
  if (!isRecord(value)) return null;
  const id = text(value.id).trim();
  if (id === "") return null;
  const startsAt = parseStartsAt(value.startsAt);
  const changes = value.turn === "josh" ? parseChanges(value.changes) : undefined;
  return {
    id,
    type: text(value.type),
    ask: text(value.ask, id),
    when:
      startsAt === null
        ? text(value.when, "now") || "now"
        : Date.parse(startsAt) > Date.now()
          ? "anytime"
          : "now",
    startsAt,
    unblocks: texts(value.unblocks),
    banner: textOrNull(value.banner),
    path: text(value.path),
    body: text(value.body),
    checked: textOrNull(value.checked),
    rank: finite(value.rank),
    reach: finite(value.reach) ?? 0,
    domain: textOrNull(value.domain),
    labels: texts(value.labels),
    summary: text(value.summary).trim(),
    options: parseOptions(value.options),
    thread: textOrNull(text(value.thread).trim()),
    details: typeof value.details === "string" ? value.details : null,
    folds: Array.isArray(value.folds) ? value.folds.map(parseFold).filter(present) : [],
    status: textOrNull(value.status),
    ...(value.turn === "josh" || value.turn === "bot"
      ? {
          turn: value.turn,
          turnSince: isoOrNull(value.turnSince),
          turns: parseTurns(value.turns),
          ...(changes === undefined ? {} : { changes }),
        }
      : {}),
  };
}

export const BOARD_DOMAIN_FALLBACK_COLOR = "#8b8b93";

function parseDomain(value: unknown): BoardDomain | null {
  if (!isRecord(value)) return null;
  const slug = text(value.slug).trim();
  if (slug === "") return null;
  const color = text(value.color);
  return {
    slug,
    label: text(value.label).trim() || slug,
    color: /^#[0-9a-f]{3,8}$/i.test(color) ? color : BOARD_DOMAIN_FALLBACK_COLOR,
  };
}

function parseRow(value: unknown): BoardWorkRow | null {
  if (!isRecord(value)) return null;
  const id = text(value.id).trim();
  if (id === "") return null;
  return {
    id,
    url: textOrNull(value.url),
    section: text(value.section),
    cols: texts(value.cols),
    cells: texts(value.cells),
    domain: textOrNull(value.domain),
    labels: texts(value.labels),
    blockedBy: texts(value.blocked_by),
    unblocks: texts(value.unblocks),
  };
}

function parseDone(value: unknown): BoardDoneItem | null {
  if (!isRecord(value)) return null;
  const id = text(value.id).trim();
  const closedAt = text(value.closedAt);
  if (id === "" || !Number.isFinite(Date.parse(closedAt))) return null;
  return {
    id,
    ask: text(value.ask, id),
    type: text(value.type),
    summary: text(value.summary).trim(),
    domain: textOrNull(value.domain),
    labels: texts(value.labels),
    thread: textOrNull(text(value.thread).trim()),
    closedAt,
    ...(Array.isArray(value.turns) ? { turns: parseTurns(value.turns) } : {}),
  };
}

function parseToday(value: unknown): BoardTodayEvent | null {
  if (!isRecord(value) || typeof value.t !== "string" || typeof value.text !== "string") {
    return null;
  }
  return { t: value.t, text: value.text };
}

const isoOrNull = (value: unknown) => {
  const iso = textOrNull(value);
  return iso !== null && Number.isFinite(Date.parse(iso)) ? iso : null;
};

/** A YYYY-MM-DD naming a real day, else "": Date.parse rolls Feb 30 into March. */
function calendarDate(value: unknown) {
  const date = text(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
  const at = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(at) && new Date(at).toISOString().startsWith(date) ? date : "";
}

function httpsOrNull(value: unknown): string | null {
  const url = parseUrl(text(value).trim());
  return url !== null && url.protocol === "https:" && !url.username && !url.password
    ? url.href
    : null;
}

/** A malformed optional field is dropped, not the entry; one with neither name nor thread is. */
function parseProjectPlan(value: unknown): BoardProjectPlan | null {
  if (!isRecord(value)) return null;
  const name = text(value.name).trim();
  const thread = textOrNull(text(value.thread).trim());
  if (name === "" && thread === null) return null;
  return {
    name,
    thread,
    priority: text(value.priority).trim(),
    due: calendarDate(value.due),
    next: text(value.next).trim(),
    verified: Array.isArray(value.verified) ? texts(value.verified) : null,
    chunks: parseChunks(value.chunks),
    waiting: parseWaiting(value.waiting),
    pinned: value.pinned === true,
    updatedAt: isoOrNull(value.updatedAt),
    linear: httpsOrNull(value.linear),
  };
}

function parseRunStep(value: unknown): BoardRunStep | null {
  if (!isRecord(value)) return null;
  const name = text(value.name).trim();
  if (name === "") return null;
  return {
    name,
    status: boardRunStepStatuses.find((known) => known === value.status) ?? "pending",
    startedAt: isoOrNull(value.startedAt),
    endedAt: isoOrNull(value.endedAt),
    summary: textOrNull(text(value.summary).trim()),
  };
}

function parseRunEvent(value: unknown): BoardRunEvent | null {
  if (!isRecord(value)) return null;
  const at = isoOrNull(value.at);
  const said = text(value.text).trim();
  return at === null || said === ""
    ? null
    : { at, text: said, step: textOrNull(text(value.step).trim()) };
}

/** Every field is optional but the id; only the fields the Inbox reads are kept. */
function parseRun(value: unknown): BoardRun | null {
  if (!isRecord(value)) return null;
  const id = text(value.id).trim();
  if (id === "") return null;
  const parsed = (Array.isArray(value.steps) ? value.steps : []).map(parseRunStep);
  const steps = parsed.filter(present);
  const index = finite(value.current);
  // `current` points into the steps as written, so it follows its step past a dropped one.
  const pointed = index !== null && Number.isInteger(index) ? (parsed[index] ?? null) : null;
  const last = parseRunEvent(value.lastEvent);
  return {
    id,
    title: text(value.title).trim() || id,
    goal: textOrNull(text(value.goal).trim()),
    host: textOrNull(text(value.host).trim()),
    status: text(value.status).trim() || "running",
    state: boardRunStates.find((known) => known === value.state) ?? "running",
    stateSince: isoOrNull(value.stateSince),
    steps,
    current: pointed === null ? null : steps.indexOf(pointed),
    events: (Array.isArray(value.events) ? value.events : []).map(parseRunEvent).filter(present),
    lastEvent: last === null ? null : { at: last.at, text: last.text },
    startedAt: isoOrNull(value.startedAt),
    updatedAt: isoOrNull(value.updatedAt),
    environmentId: textOrNull(text(value.environmentId).trim()),
    threadId: textOrNull(text(value.threadId).trim()),
    thread: textOrNull(text(value.thread).trim()),
    note: textOrNull(text(value.note).trim()),
    domain: textOrNull(text(value.domain).trim()),
  };
}

function parseChunks(value: unknown): BoardProjectChunk[] | null {
  if (!Array.isArray(value)) return null;
  const chunks = value.flatMap((entry): BoardProjectChunk[] => {
    if (!isRecord(entry)) return [];
    const title = text(entry.title).trim();
    const state = boardChunkStates.find((known) => known === entry.state);
    return title && state ? [{ title, state, note: text(entry.note).trim() }] : [];
  });
  return chunks.length > 0 ? chunks : null;
}

function parseWaiting(value: unknown): BoardProjectWaiting | null {
  if (!isRecord(value)) return null;
  const on = text(value.on).trim();
  const since = text(value.since).trim();
  return on && Number.isFinite(Date.parse(since)) ? { on, since } : null;
}

function parseDesk(value: unknown): BoardDesk | null {
  if (!isRecord(value)) return null;
  const name = text(value.name).trim();
  const slug = text(value.slug).trim() || name;
  if (slug === "") return null;
  const list = (entries: unknown) => (Array.isArray(entries) ? entries : []);
  return {
    name: name || slug,
    benchmarks: list(value.benchmarks).map(readerScore).filter(present),
    projects: list(value.projects).map(parseProjectPlan).filter(present),
    ...(Array.isArray(value.runs) ? { runs: value.runs.map(parseRun).filter(present) } : {}),
    slug,
    items: list(value.items).map(parseItem).filter(present),
    done: list(value.done).map(parseDone).filter(present),
    rows: list(value.rows).map(parseRow).filter(present),
    today: list(value.today).map(parseToday).filter(present),
    errors: texts(value.errors),
    domains: list(value.domains).map(parseDomain).filter(present),
    labels: texts(value.labels),
    thread: textOrNull(text(value.thread).trim()),
  };
}

/** board.py's data, checked field by field; a malformed item or desk is left out, not fatal. */
export function parseBoardPayload(value: unknown): BoardData | null {
  if (!isRecord(value) || !Array.isArray(value.desks)) return null;
  return { built: text(value.built), desks: value.desks.map(parseDesk).filter(present) };
}

/** The `const DATA = {...};` line board.py writes into index.html, parsed. */
export function extractBoardDataFromHtml(html: string): unknown {
  const match = /^\s*const DATA = (.+);\s*$/m.exec(html);
  if (!match) return null;
  try {
    return JSON.parse(match[1]!);
  } catch {
    return null;
  }
}

/** Board data from data.json's text or from the page that embeds it. */
export function parseBoardText(body: string): BoardData | null {
  const trimmed = body.trimStart();
  if (trimmed.startsWith("{")) {
    try {
      return parseBoardPayload(JSON.parse(trimmed));
    } catch {
      return null;
    }
  }
  return parseBoardPayload(extractBoardDataFromHtml(body));
}

declare global {
  interface Window {
    /** Installed by the fork's fallback desktop preload; absent in the official app. */
    t3ForkBridge?: unknown;
  }
}

export type ReadResult =
  | { readonly ok: true; readonly data: BoardData }
  | { readonly ok: false; readonly error: string };

/** A Board read through T3: a folder on an environment, or a file in a project. */
export async function readBoard(source: string, projectKey = ""): Promise<ReadResult> {
  const m = await getMessages();
  try {
    const file = parseBoardFile(source);
    if (!projectKey && !file) return { ok: false, error: m(msg("Couldn't read the board.")) };
    const { readBoardFile } = await import("./readBoardFile");
    const data = parseBoardText(await readBoardFile(file ?? { projectKey, relativePath: source }));
    return data === null
      ? { ok: false, error: m(msg("The board data isn't in board.py's format.")) }
      : { ok: true, data };
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  }
}

/** One Board the client found, as Settings and the sync status list it. */
export interface BoardSourceStatus {
  readonly source: string;
  readonly environmentId: string | null;
  readonly environmentLabel: string;
  /** Read from this client's saved setting because its environment declares no Board yet. */
  readonly legacy: boolean;
  readonly error: string | null;
  /** When the read behind its data started, by this device's clock; null before a good one. */
  readonly readAt: number | null;
}

export interface BoardDataSnapshot {
  /** Every Board found, merged; each Board keeps its last good read while a later read fails. */
  readonly data: BoardData | null;
  readonly error: string | null;
  /** When the read last published came in: one that found nothing new isn't (awaitBoardRead). */
  readonly lastFetchedAt: string | null;
  /** While the first read or one the user asked for runs; the 30-second ones show nothing. */
  readonly loading: boolean;
  readonly boards: ReadonlyArray<BoardSourceStatus>;
  /**
   * The Board Home keeps its metric history beside (the primary environment's, else the first),
   * BOARD_DISCOVERING until the first look, or null when no connected environment has one.
   */
  readonly source: string | null;
  /** The environments in scope whose Boards haven't answered yet, so what they hold is unknown. */
  readonly unanswered: ReadonlyArray<string>;
  /** The environments whose latest read failed somewhere, so what they hold may be stale. */
  readonly failed: ReadonlyArray<string>;
  /** The failed environments that couldn't say which Boards they have, so none was read again. */
  readonly unasked: ReadonlyArray<string>;
}

const EMPTY_SNAPSHOT: BoardDataSnapshot = {
  data: null,
  error: null,
  lastFetchedAt: null,
  loading: false,
  boards: [],
  source: null,
  unanswered: [],
  failed: [],
  unasked: [],
};

// The last snapshot any store published, for checks that run outside React (a detached send).
let latestSnapshot: BoardDataSnapshot = EMPTY_SNAPSHOT;

/** The Board as last read, whether or not anything shows it now. */
export const readLatestBoardSnapshot = (): BoardDataSnapshot => latestSnapshot;

// Set while something waits on a read's time and not only on what it found.
let readAwaited = false;

/** Publishes the next read even when it finds nothing new, for its `lastFetchedAt`. */
export function awaitBoardRead(): void {
  readAwaited = true;
}

const readListeners = new Set<(environmentId: string) => void>();

/** Calls `listener` each time an environment's Boards were read, changed or not. */
export function onBoardRead(listener: (environmentId: string) => void): () => void {
  readListeners.add(listener);
  return () => readListeners.delete(listener);
}

// Reads out now, of every store; `loading` shows only some.
let readsOut = 0;
export const __isBoardReadingForTests = () => readsOut > 0;

const REFRESH_INTERVAL_MS = 30_000;
const FIRST_LOAD_DELAY_MS = 300;
const FOCUS_MIN_GAP_MS = 5_000;

interface BoardDataStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => BoardDataSnapshot;
  readonly refresh: () => void;
  /** Reads one environment again, joining a read of it already out; false when it can't read it. */
  readonly recheck: (environmentId: string) => boolean;
}

/** What one store looks at: the connected environments (primary first) and the old setting. */
export interface BoardScope {
  readonly environments: ReadonlyArray<{ readonly environmentId: string; readonly label: string }>;
  /** This client's saved source from before discovery, or null. */
  readonly legacy: string | null;
  readonly legacyProjectKey: string;
  readonly legacyEnvironment: string | null;
  /** This client's primary environment, whose desks keep their own slugs in the merge. */
  readonly primary: string | null;
}

// One machine that stops answering mustn't hold up every other machine's Board.
const READ_TIMEOUT_MS = 10_000;

export function withTimeout<T>(
  promise: Promise<T>,
  fallback: T,
  ms: number = READ_TIMEOUT_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

// Each Board's last good read, so a failed read keeps showing what was there.
const lastGood = new Map<string, { readonly data: BoardData; readonly readAt: number }>();
// Each environment's latest Boards, so a new scope (an environment connecting) starts from them.
const lastResults = new Map<string, EnvironmentBoards>();

/** The latest Boards of each environment in `scope`, for a new store to start from. */
export function seedResults(scope: BoardScope): Map<string, EnvironmentBoards> {
  const results = new Map<string, EnvironmentBoards>();
  for (const { environmentId } of scope.environments) {
    const last = lastResults.get(environmentId);
    if (last !== undefined) results.set(environmentId, last);
  }
  return results;
}

/**
 * Shares the environment that just finished loading with stores created later. Only that
 * environment is written, so a newer store's answer for another stays; a stopped store's late
 * answer is dropped.
 */
export function shareResult(
  results: ReadonlyMap<string, EnvironmentBoards>,
  environmentId: string,
  live: boolean,
) {
  const result = results.get(environmentId);
  if (live && result !== undefined) lastResults.set(environmentId, result);
}

export function __resetBoardDataForTests() {
  lastGood.clear();
  lastResults.clear();
  latestSnapshot = EMPTY_SNAPSHOT;
  readAwaited = false;
}

/** One environment's Boards as of its latest answer. */
export interface EnvironmentBoards {
  /** Whether its declaration has been read, so `statuses` names every Board it has. */
  readonly known: boolean;
  readonly boards: readonly LoadedBoard[];
  readonly statuses: readonly BoardSourceStatus[];
  readonly errors: readonly string[];
  /** Its declaration couldn't be read, so its Boards and statuses are an earlier answer's. */
  readonly unasked?: boolean;
}

export interface BoardReads {
  /**
   * The folders an environment declares, [] for none, "unreadable" when its declaration can't be
   * parsed, null when it can't be asked.
   */
  readonly declaration: (environmentId: string) => Promise<readonly string[] | "unreadable" | null>;
  readonly board: (source: string, projectKey: string) => Promise<ReadResult>;
}

type ScopeEnvironment = BoardScope["environments"][number];

/**
 * One environment's Boards: each folder it declares, else this client's old setting when it
 * belongs here. While the environment can't be asked, its previous Boards stay.
 */
async function loadEnvironment(
  scope: BoardScope,
  environment: ScopeEnvironment,
  previous: EnvironmentBoards | undefined,
  reads: BoardReads,
): Promise<EnvironmentBoards> {
  const { environmentId, label } = environment;
  const folders = await reads.declaration(environmentId);
  if (folders === null || folders === "unreadable") {
    const m = await getMessages();
    const error =
      folders === null
        ? m(msg("Couldn't ask this environment for its Board."))
        : m(msg("Its Board declaration, ~/.t3/board.json, can't be read. Check its JSON."));
    return {
      known: previous?.known ?? false,
      boards: previous?.boards ?? [],
      statuses: previous?.statuses ?? [],
      errors: [`${label}: ${error}`],
      unasked: true,
    };
  }
  const entries =
    folders.length > 0
      ? folders.map((folder) => ({
          source: environmentBoardSource(environmentId, folder),
          legacy: false,
        }))
      : scope.legacy !== null && scope.legacyEnvironment === environmentId
        ? [{ source: scope.legacy, legacy: true }]
        : [];
  const read = await Promise.all(
    entries.map(async (entry) => ({
      entry,
      startedAt: Date.now(),
      result: await reads.board(entry.source, entry.legacy ? scope.legacyProjectKey : ""),
    })),
  );
  const boards: LoadedBoard[] = [];
  const statuses: BoardSourceStatus[] = [];
  const errors: string[] = [];
  for (const { entry, startedAt, result } of read) {
    if (result.ok) {
      // What didn't change keeps its objects, so whatever is derived from it can be kept too.
      const data = replaceEqualDeep(lastGood.get(entry.source)?.data, result.data);
      lastGood.set(entry.source, { data, readAt: startedAt });
    }
    const good = lastGood.get(entry.source);
    if (good !== undefined) {
      boards.push({
        source: entry.source,
        environmentId,
        environmentLabel: label,
        data: good.data,
      });
    }
    const error = result.ok ? null : result.error;
    if (error !== null) errors.push(`${label}: ${error}`);
    statuses.push({
      source: entry.source,
      environmentId,
      environmentLabel: label,
      legacy: entry.legacy,
      error,
      readAt: good?.readAt ?? null,
    });
  }
  return { known: true, boards, statuses, errors };
}

/**
 * Loads every environment at once into `results`, calling `onEach` as each one finishes, so a
 * stalled machine never holds up another's Board.
 */
export async function loadBoards(
  scope: BoardScope,
  results: Map<string, EnvironmentBoards>,
  reads: BoardReads,
  onEach: (environmentId: string) => void,
): Promise<void> {
  await Promise.all(
    scope.environments.map(async (environment) => {
      const { environmentId } = environment;
      results.set(
        environmentId,
        await loadEnvironment(scope, environment, results.get(environmentId), reads),
      );
      onEach(environmentId);
    }),
  );
}

/**
 * The merged view of each environment's latest Boards, in scope order (primary first). Home's
 * source is the first Board an environment declares (or reads from the old setting) in that
 * order, whether or not its data read worked; BOARD_DISCOVERING while an environment before it
 * hasn't said which Boards it has.
 */
export function boardSnapshot(
  scope: BoardScope,
  results: ReadonlyMap<string, EnvironmentBoards>,
): Pick<
  BoardDataSnapshot,
  "data" | "error" | "boards" | "source" | "unanswered" | "failed" | "unasked"
> {
  const ordered = scope.environments.map((environment) => results.get(environment.environmentId));
  const answered = ordered.filter((result) => result !== undefined);
  const statuses = answered.flatMap((result) => result.statuses);
  const errors = answered.flatMap((result) => result.errors);
  let source: string | null = null;
  for (const result of ordered) {
    if (result === undefined || !result.known) {
      source = BOARD_DISCOVERING;
      break;
    }
    if (result.statuses.length > 0) {
      source = result.statuses[0]!.source;
      break;
    }
  }
  return {
    data: mergeBoards(
      answered.flatMap((result) => result.boards),
      scope.primary,
    ),
    error: errors.length > 0 ? errors.join("\n") : null,
    boards: statuses,
    source,
    unanswered: scope.environments
      .filter((environment) => !results.has(environment.environmentId))
      .map((environment) => environment.environmentId),
    failed: scope.environments
      .filter((environment) => (results.get(environment.environmentId)?.errors.length ?? 0) > 0)
      .map((environment) => environment.environmentId),
    unasked: scope.environments
      .filter((environment) => results.get(environment.environmentId)?.unasked === true)
      .map((environment) => environment.environmentId),
  };
}

/** One poller per scope, shared by the sidebar row, the Board page, Home and board cards. */
function createBoardDataStore(
  scope: BoardScope,
  onActive: (store: BoardDataStore) => void,
  onIdle: (store: BoardDataStore) => void,
): BoardDataStore {
  const results = seedResults(scope);
  let snapshot: BoardDataSnapshot = {
    ...EMPTY_SNAPSHOT,
    ...boardSnapshot(scope, results),
    loading: true,
  };
  const listeners = new Set<() => void>();
  let inflight = false;
  // Environments whose own part of a read is still out: a poll waits for the slowest of them.
  const reading = new Set<string>();
  let lastStartedAt = 0;
  let interval: ReturnType<typeof setInterval> | null = null;
  let firstLoad: ReturnType<typeof setTimeout> | null = null;

  const publish = (patch: Partial<BoardDataSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    latestSnapshot = snapshot;
    for (const listener of listeners) listener();
  };

  const publishRead = () => {
    const read = boardSnapshot(scope, results);
    const lastFetchedAt = new Date().toISOString();
    const known = replaceEqualDeep<BoardDataSnapshot>(snapshot, {
      ...snapshot,
      ...read,
      // Every read moves this, so alone it isn't news.
      boards: read.boards.map((board, index) => ({
        ...board,
        readAt: snapshot.boards[index]?.readAt ?? board.readAt,
      })),
    });
    if (known === snapshot && snapshot.lastFetchedAt !== null && !readAwaited) {
      latestSnapshot = snapshot;
      return;
    }
    readAwaited = false;
    publish({ ...known, boards: read.boards, lastFetchedAt });
  };

  const readEnvironments = async (environments: BoardScope["environments"]) => {
    for (const { environmentId } of environments) reading.add(environmentId);
    readsOut += 1;
    try {
      const { readBoardDeclaration } = await import("./readBoardFile");
      await loadBoards(
        { ...scope, environments },
        results,
        {
          declaration: (environmentId) =>
            withTimeout(
              readBoardDeclaration(environmentId).catch(() => null),
              null,
            ),
          board: async (source, projectKey) => {
            const m = await getMessages();
            return withTimeout(readBoard(source, projectKey), {
              ok: false as const,
              error: m(msg("The environment didn't answer in time.")),
            });
          },
        },
        (environmentId) => {
          reading.delete(environmentId);
          const live = listeners.size > 0;
          shareResult(results, environmentId, live);
          if (!live) return;
          publishRead();
          for (const listener of readListeners) listener(environmentId);
        },
      );
    } finally {
      for (const { environmentId } of environments) reading.delete(environmentId);
      readsOut -= 1;
    }
  };

  const load = (asked = false) => {
    if (asked && !snapshot.loading) publish({ loading: true });
    if (inflight) return;
    inflight = true;
    lastStartedAt = Date.now();
    void readEnvironments(
      scope.environments.filter(({ environmentId }) => !reading.has(environmentId)),
    ).finally(() => {
      inflight = false;
      if (snapshot.loading) publish({ loading: false });
    });
  };

  const onFocus = () => {
    if (Date.now() - lastStartedAt >= FOCUS_MIN_GAP_MS) load();
  };

  const stopInterval = () => {
    if (interval !== null) clearInterval(interval);
    interval = null;
  };
  const onVisibility = () => {
    stopInterval();
    if (document.visibilityState === "hidden") return;
    if (firstLoad === null) onFocus();
    interval = setInterval(() => load(), REFRESH_INTERVAL_MS);
  };

  const start = () => {
    firstLoad = setTimeout(() => {
      firstLoad = null;
      load();
    }, FIRST_LOAD_DELAY_MS);
    onVisibility();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
  };

  const stop = () => {
    if (firstLoad !== null) clearTimeout(firstLoad);
    firstLoad = null;
    stopInterval();
    window.removeEventListener("focus", onFocus);
    document.removeEventListener("visibilitychange", onVisibility);
    onIdle(store);
  };

  const store: BoardDataStore = {
    subscribe: (listener) => {
      listeners.add(listener);
      if (listeners.size === 1) {
        onActive(store);
        start();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) stop();
      };
    },
    getSnapshot: () => snapshot,
    refresh: () => load(true),
    recheck: (environmentId) => {
      const environment = scope.environments.find((entry) => entry.environmentId === environmentId);
      if (environment === undefined) return false;
      if (!reading.has(environmentId)) void readEnvironments([environment]);
      return true;
    },
  };
  return store;
}

const stores = new Map<string, BoardDataStore>();

function storeFor(scope: BoardScope): BoardDataStore {
  const key = JSON.stringify(scope);
  let store = stores.get(key);
  if (store === undefined) {
    store = createBoardDataStore(
      scope,
      (active) => {
        if (!stores.has(key)) stores.set(key, active);
      },
      (idle) => {
        if (stores.get(key) === idle) stores.delete(key);
      },
    );
    stores.set(key, store);
  }
  return store;
}

/** How long an answer waits for its ask to be read again. */
const RECHECK_TIMEOUT_MS = 12_000;

/**
 * Makes sure one Board (`source`) was read, without error, within the last poll, reading its
 * environment again when it wasn't. False when it can't be: its machine is away, or the read failed.
 */
export async function freshenBoard(environmentId: string, source: string): Promise<boolean> {
  const fresh = () => {
    const read = lastResults.get(environmentId);
    const last = read?.statuses.find((entry) => entry.source === source);
    return (
      read?.unasked !== true &&
      last !== undefined &&
      last.error === null &&
      last.readAt !== null &&
      Date.now() - last.readAt < REFRESH_INTERVAL_MS
    );
  };
  // Nothing polls a Board while nothing shows one, as before the first read.
  if (stores.size === 0 || fresh()) return true;
  return await new Promise<boolean>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      stop();
      resolve(fresh());
    };
    const stop = onBoardRead((read) => {
      if (read === environmentId) finish();
    });
    const timer = setTimeout(finish, RECHECK_TIMEOUT_MS);
    if (![...stores.values()].some((store) => store.recheck(environmentId))) finish();
  });
}

const noSubscription = () => () => {};
const emptySnapshot = () => EMPTY_SNAPSHOT;
const noRefresh = () => {};

export interface BoardDataHandle extends BoardDataSnapshot {
  readonly refresh: () => void;
}

/** Connected environments this client may read files on, primary first, as a store scope. */
function useBoardScope(): BoardScope {
  const settings = useForkSettings();
  const [file] = useBoardFile();
  const { environments } = useEnvironments();
  const connected = useConnectedEnvironmentIds();
  const primary = usePrimaryEnvironmentId();
  const live = environments.filter((environment) => connected.includes(environment.environmentId));
  const readable = useEnvironmentsWithScope(live, AuthFilesystemReadScope);
  const legacy = legacyBoardSource(settings, file);
  const legacyEnvironment =
    legacy === null
      ? null
      : legacySourceEnvironment(
          legacy,
          parseScopedProjectKey(settings.boardFileProject)?.environmentId ?? null,
        );
  return {
    environments: orderEnvironments(
      live
        .filter((environment) => readable.has(environment.environmentId))
        .map((environment) => ({
          environmentId: environment.environmentId as string,
          label: environment.label,
        })),
      primary,
    ),
    legacy,
    legacyProjectKey: legacy !== null && settings.boardFileProject ? settings.boardFileProject : "",
    legacyEnvironment,
    primary,
  };
}

/**
 * Every Board the connected environments declare (BOARD_DECLARATION_PATH), merged into one,
 * reloaded every 30 seconds while the window is visible and when it regains focus. An
 * environment that disconnects drops out with its Board. Callers share one poller.
 */
export function useBoardData(active: boolean): BoardDataHandle {
  const scope = useBoardScope();
  const store = active ? storeFor(scope) : null;
  const snapshot = useSyncExternalStore(
    store?.subscribe ?? noSubscription,
    store?.getSnapshot ?? emptySnapshot,
    emptySnapshot,
  );
  return { ...snapshot, refresh: store?.refresh ?? noRefresh };
}
