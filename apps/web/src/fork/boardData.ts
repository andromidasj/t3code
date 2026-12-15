import { readerScore, type ReaderScore } from "./readerScores";
import { parseBoardFile, useBoardSource } from "./boardSource";
import { msg } from "gt-react";
import { useSyncExternalStore } from "react";

import { m } from "~/i18n/messages";

import { useForkSettings } from "./forkSettings";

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

/** A project's plan as its project thread keeps it on the Board, for Work Home. */
export interface BoardProjectPlan {
  /** The project thread's `t3-thread://` link. */
  readonly thread: string;
  readonly priority: string;
  readonly due: string;
  readonly next: string;
  /** Verified checkpoints; null when the thread hasn't assessed the stage. */
  readonly verified: ReadonlyArray<string> | null;
  /** The project's own big pieces in order; null when the thread keeps none. */
  readonly chunks: ReadonlyArray<BoardProjectChunk> | null;
  /** What the project waits on, since an ISO time; null when nothing blocks it. */
  readonly waiting: BoardProjectWaiting | null;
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

export interface BoardDesk {
  readonly projects?: readonly BoardProjectPlan[];
  readonly milestones?: readonly BoardWorkRow[];
  readonly benchmarks?: readonly ReaderScore[];
  readonly name: string;
  readonly slug: string;
  readonly items: ReadonlyArray<BoardItem>;
  readonly rows: ReadonlyArray<BoardWorkRow>;
  readonly today: ReadonlyArray<BoardTodayEvent>;
  readonly errors: ReadonlyArray<string>;
  /** Empty for desks that don't tag their items. */
  readonly domains: ReadonlyArray<BoardDomain>;
  /** The desk's label vocabulary, in chip order. */
  readonly labels: ReadonlyArray<string>;
  /** board.json's `thread`: the desk's main thread, where answers go by default. */
  readonly thread: string | null;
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

function parseItem(value: unknown): BoardItem | null {
  if (!isRecord(value)) return null;
  const id = text(value.id).trim();
  if (id === "") return null;
  const startsAt = parseStartsAt(value.startsAt);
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

function parseToday(value: unknown): BoardTodayEvent | null {
  if (!isRecord(value) || typeof value.t !== "string" || typeof value.text !== "string") {
    return null;
  }
  return { t: value.t, text: value.text };
}

function parseProjectPlan(value: unknown): BoardProjectPlan | null {
  if (!isRecord(value)) return null;
  const thread = text(value.thread).trim();
  if (thread === "") return null;
  return {
    thread,
    priority: text(value.priority).trim(),
    due: text(value.due).trim(),
    next: text(value.next).trim(),
    verified: Array.isArray(value.verified) ? texts(value.verified) : null,
    chunks: parseChunks(value.chunks),
    waiting: parseWaiting(value.waiting),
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
    slug,
    items: list(value.items).map(parseItem).filter(present),
    milestones: list(value.milestones).map(parseRow).filter(present),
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

/** Where a browser without the desktop bridge looks: only http(s), data.json before the page. */
export function browserBoardCandidates(source: string): ReadonlyArray<string> | null {
  let url: URL;
  try {
    url = new URL(source.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  url.hash = "";
  if (/\.(json|html?)$/i.test(url.pathname)) return [url.href];
  if (!url.pathname.endsWith("/")) url.pathname = `${url.pathname}/`;
  return [new URL("data.json", url).href, url.href];
}

interface ForkBridge {
  readonly readBoardData: (source: string) => Promise<unknown>;
}

declare global {
  interface Window {
    /** Installed by the fork's desktop preload; absent in a plain browser. */
    t3ForkBridge?: ForkBridge;
  }
}

type ReadResult =
  | { readonly ok: true; readonly data: BoardData; readonly resolvedUrl: string }
  | { readonly ok: false; readonly error: string };

const REQUEST_TIMEOUT_MS = 10_000;

async function readThroughBridge(bridge: ForkBridge, source: string): Promise<ReadResult> {
  const result: unknown = await bridge.readBoardData(source);
  if (!isRecord(result)) return { ok: false, error: m(msg("The desktop app sent no board data.")) };
  if (result.ok !== true)
    return { ok: false, error: text(result.error) || m(msg("Couldn't read the board.")) };
  const data = parseBoardPayload(result.data);
  return data === null
    ? { ok: false, error: m(msg("The board data isn't in board.py's format.")) }
    : { ok: true, data, resolvedUrl: text(result.resolvedUrl, source) };
}

async function readInBrowser(source: string): Promise<ReadResult> {
  const candidates = browserBoardCandidates(source);
  if (candidates === null) {
    return { ok: false, error: m(msg("Local board files need the desktop app.")) };
  }
  const misses: string[] = [];
  for (const candidate of candidates) {
    const response = await fetch(candidate, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      credentials: "omit",
    });
    if (!response.ok) {
      misses.push(`${candidate}: HTTP ${response.status}`);
      continue;
    }
    const data = parseBoardText(await response.text());
    if (data !== null) return { ok: true, data, resolvedUrl: candidate };
    misses.push(`${candidate}: no board data`);
  }
  return { ok: false, error: misses.join("; ") };
}

export async function readBoard(source: string, projectKey = ""): Promise<ReadResult> {
  try {
    const file = parseBoardFile(source);
    if (projectKey || file) {
      const { readBoardFile } = await import("./readBoardFile");
      const data = parseBoardText(
        await readBoardFile(file ?? { projectKey, relativePath: source }),
      );
      return data === null
        ? { ok: false, error: m(msg("The board data isn't in board.py's format.")) }
        : { ok: true, data, resolvedUrl: source };
    }
    const bridge = typeof window === "undefined" ? undefined : window.t3ForkBridge;
    return bridge ? await readThroughBridge(bridge, source) : await readInBrowser(source);
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  }
}

export interface BoardDataSnapshot {
  /** The data from the last good read; kept while a later read fails. */
  readonly data: BoardData | null;
  readonly error: string | null;
  readonly lastFetchedAt: string | null;
  readonly resolvedUrl: string | null;
  readonly loading: boolean;
}

const EMPTY_SNAPSHOT: BoardDataSnapshot = {
  data: null,
  error: null,
  lastFetchedAt: null,
  resolvedUrl: null,
  loading: false,
};

const REFRESH_INTERVAL_MS = 30_000;
// Typing a source in Settings changes it on every key; only the one left standing loads.
const FIRST_LOAD_DELAY_MS = 300;
const FOCUS_MIN_GAP_MS = 5_000;

interface BoardDataStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => BoardDataSnapshot;
  readonly refresh: () => void;
}

/** One poller per source, shared by the sidebar row and the Board page. */
function createBoardDataStore(
  source: string,
  projectKey: string,
  onActive: (store: BoardDataStore) => void,
  onIdle: (store: BoardDataStore) => void,
): BoardDataStore {
  let snapshot: BoardDataSnapshot = { ...EMPTY_SNAPSHOT, loading: true };
  const listeners = new Set<() => void>();
  let inflight = false;
  let lastStartedAt = 0;
  let interval: ReturnType<typeof setInterval> | null = null;
  let firstLoad: ReturnType<typeof setTimeout> | null = null;

  const publish = (patch: Partial<BoardDataSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  };

  const load = () => {
    if (inflight) return;
    inflight = true;
    lastStartedAt = Date.now();
    publish({ loading: true });
    void readBoard(source, projectKey).then((result) => {
      inflight = false;
      const lastFetchedAt = new Date().toISOString();
      publish(
        result.ok
          ? {
              data: result.data,
              error: null,
              resolvedUrl: result.resolvedUrl,
              lastFetchedAt,
              loading: false,
            }
          : { error: result.error, lastFetchedAt, loading: false },
      );
    });
  };

  const onFocus = () => {
    if (Date.now() - lastStartedAt >= FOCUS_MIN_GAP_MS) load();
  };

  const start = () => {
    firstLoad = setTimeout(load, FIRST_LOAD_DELAY_MS);
    interval = setInterval(() => {
      if (document.visibilityState !== "hidden") load();
    }, REFRESH_INTERVAL_MS);
    window.addEventListener("focus", onFocus);
  };

  const stop = () => {
    if (firstLoad !== null) clearTimeout(firstLoad);
    if (interval !== null) clearInterval(interval);
    firstLoad = null;
    interval = null;
    window.removeEventListener("focus", onFocus);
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
    refresh: load,
  };
  return store;
}

const stores = new Map<string, BoardDataStore>();

function storeFor(source: string, projectKey: string): BoardDataStore {
  const key = JSON.stringify([projectKey, source]);
  let store = stores.get(key);
  if (store === undefined) {
    store = createBoardDataStore(
      source,
      projectKey,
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

const noSubscription = () => () => {};
const emptySnapshot = () => EMPTY_SNAPSHOT;
const noRefresh = () => {};

export interface BoardDataHandle extends BoardDataSnapshot {
  /** The usable source, or null when none is set or it can't be read. */
  readonly source: string | null;
  readonly refresh: () => void;
}

/**
 * The board at `boardSource` (Settings → Labs), reloaded every 30 seconds while the window is
 * visible and when it regains focus. Every caller with the same source shares one poller.
 */
export function useBoardData(active: boolean): BoardDataHandle {
  const settings = useForkSettings();
  const selected = useBoardSource(settings);
  const source = active ? selected : null;
  const store = source === null ? null : storeFor(source, settings.boardFileProject);
  const snapshot = useSyncExternalStore(
    store?.subscribe ?? noSubscription,
    store?.getSnapshot ?? emptySnapshot,
    emptySnapshot,
  );
  return { ...snapshot, source, refresh: store?.refresh ?? noRefresh };
}
