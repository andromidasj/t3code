import { parseScopedProjectKey } from "@t3tools/client-runtime/environment";
import { AuthFilesystemReadScope } from "@t3tools/contracts";
import { msg } from "gt-react";
import { useSyncExternalStore } from "react";

import { m } from "~/i18n/messages";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { useEnvironmentsWithScope } from "~/state/session";

import {
  BOARD_DISCOVERING,
  environmentBoardSource,
  keepsLegacySource,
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

interface ForkBridge {
  readonly readBoardData: (source: string) => Promise<unknown>;
}

declare global {
  interface Window {
    /** Installed by the fork's fallback desktop preload; absent in the official app. */
    t3ForkBridge?: ForkBridge;
  }
}

type ReadResult =
  | { readonly ok: true; readonly data: BoardData; readonly resolvedUrl: string }
  | { readonly ok: false; readonly error: string };

/** A Board read through T3: a folder on an environment, or a file in a project. */
export async function readBoard(source: string, projectKey = ""): Promise<ReadResult> {
  try {
    const file = parseBoardFile(source);
    if (!projectKey && !file) return { ok: false, error: m(msg("Couldn't read the board.")) };
    const { readBoardFile } = await import("./readBoardFile");
    const data = parseBoardText(await readBoardFile(file ?? { projectKey, relativePath: source }));
    return data === null
      ? { ok: false, error: m(msg("The board data isn't in board.py's format.")) }
      : { ok: true, data, resolvedUrl: source };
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
}

export interface BoardDataSnapshot {
  /** Every Board found, merged; each Board keeps its last good read while a later read fails. */
  readonly data: BoardData | null;
  readonly error: string | null;
  readonly lastFetchedAt: string | null;
  /** The Boards read, one source per line. */
  readonly resolvedUrl: string | null;
  readonly loading: boolean;
  readonly boards: ReadonlyArray<BoardSourceStatus>;
  /**
   * The Board Home keeps its metric history beside (the primary environment's, else the first),
   * BOARD_DISCOVERING until the first look, or null when no connected environment has one.
   */
  readonly source: string | null;
}

const EMPTY_SNAPSHOT: BoardDataSnapshot = {
  data: null,
  error: null,
  lastFetchedAt: null,
  resolvedUrl: null,
  loading: false,
  boards: [],
  source: null,
};

const REFRESH_INTERVAL_MS = 30_000;
const FIRST_LOAD_DELAY_MS = 300;
const FOCUS_MIN_GAP_MS = 5_000;

interface BoardDataStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => BoardDataSnapshot;
  readonly refresh: () => void;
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

function withTimeout<T>(promise: Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), READ_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

// Each Board's last good read, so a failed read or a new scope (an environment connecting)
// keeps showing what was there instead of blanking the Board.
const lastGood = new Map<string, BoardData>();
// What each environment declared at its last answer, so a new scope seeds only those Boards.
const lastDeclared = new Map<string, readonly string[]>();
let lastSource: string | null = null;

export function __resetBoardDataForTests() {
  lastGood.clear();
  lastDeclared.clear();
  lastSource = null;
}

type Found = {
  readonly source: string;
  readonly environmentId: string;
  readonly label: string;
  readonly legacy: boolean;
};

/** Asks each environment what it declares, adding the old setting where it still applies. */
async function discover(scope: BoardScope): Promise<{ found: Found[]; errors: string[] }> {
  const { readBoardDeclaration } = await import("./readBoardFile");
  const declared = await Promise.all(
    scope.environments.map(async (environment) => ({
      environment,
      folders: await withTimeout(
        readBoardDeclaration(environment.environmentId).catch(() => null),
        null,
      ),
    })),
  );
  const found: Found[] = [];
  const errors: string[] = [];
  const declaring = new Set<string>();
  for (const { environment, folders } of declared) {
    if (folders === null) {
      errors.push(
        `${environment.label}: ${m(msg("Couldn't ask this environment for its Board."))}`,
      );
      // Unknown isn't "none": keep the old setting off a machine that may declare one.
      declaring.add(environment.environmentId);
      continue;
    }
    if (folders.length > 0) declaring.add(environment.environmentId);
    lastDeclared.set(
      environment.environmentId,
      folders.map((folder) => environmentBoardSource(environment.environmentId, folder)),
    );
    for (const folder of folders) {
      found.push({
        source: environmentBoardSource(environment.environmentId, folder),
        environmentId: environment.environmentId,
        label: environment.label,
        legacy: false,
      });
    }
  }
  const legacyEnvironment = scope.environments.find(
    (environment) => environment.environmentId === scope.legacyEnvironment,
  );
  if (
    scope.legacy !== null &&
    legacyEnvironment !== undefined &&
    keepsLegacySource({
      legacy: scope.legacy,
      legacyEnvironment: scope.legacyEnvironment,
      readable: scope.environments.map((environment) => environment.environmentId),
      declaring,
    })
  ) {
    found.push({
      source: scope.legacy,
      environmentId: legacyEnvironment.environmentId,
      label: legacyEnvironment.label,
      legacy: true,
    });
  }
  return { found, errors };
}

/** One poller per scope, shared by the sidebar row, the Board page, Home and board cards. */
function createBoardDataStore(
  scope: BoardScope,
  onActive: (store: BoardDataStore) => void,
  onIdle: (store: BoardDataStore) => void,
): BoardDataStore {
  const seeded = scope.environments.flatMap((environment) =>
    (lastDeclared.get(environment.environmentId) ?? []).flatMap((source) => {
      const data = lastGood.get(source);
      return data === undefined ? [] : [[source, data] as const];
    }),
  );
  let snapshot: BoardDataSnapshot = {
    ...EMPTY_SNAPSHOT,
    loading: true,
    data: mergeBoards(
      seeded.map(([source, data]) => {
        const environmentId = parseBoardFile(source)?.environmentId ?? null;
        const label =
          scope.environments.find((environment) => environment.environmentId === environmentId)
            ?.label ?? "";
        return { source, environmentId, environmentLabel: label, data };
      }),
      scope.primary,
    ),
    source:
      lastSource !== null && seeded.some(([source]) => source === lastSource)
        ? lastSource
        : BOARD_DISCOVERING,
  };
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
    void (async () => {
      const { found, errors } = await discover(scope);
      const projectKeyFor = (entry: Found) => (entry.legacy ? scope.legacyProjectKey : "");
      const results = await Promise.all(
        found.map(async (entry) => ({
          entry,
          result: await withTimeout(readBoard(entry.source, projectKeyFor(entry)), {
            ok: false as const,
            error: m(msg("The environment didn't answer in time.")),
          }),
        })),
      );
      const loaded: LoadedBoard[] = [];
      const boards: BoardSourceStatus[] = [];
      for (const { entry, result } of results) {
        if (result.ok) lastGood.set(entry.source, result.data);
        const data = result.ok ? result.data : lastGood.get(entry.source);
        if (data !== undefined) {
          loaded.push({
            source: entry.source,
            environmentId: entry.environmentId,
            environmentLabel: entry.label,
            data,
          });
        }
        const error = result.ok ? null : result.error;
        if (error !== null) errors.push(`${entry.label}: ${error}`);
        boards.push({
          source: entry.source,
          environmentId: entry.environmentId,
          environmentLabel: entry.label,
          legacy: entry.legacy,
          error,
        });
      }
      const source = found[0]?.source ?? null;
      if (source !== null) lastSource = source;
      inflight = false;
      publish({
        data: mergeBoards(loaded, scope.primary),
        error: errors.length > 0 ? errors.join("\n") : null,
        resolvedUrl: found.map((entry) => entry.source).join("\n") || null,
        lastFetchedAt: new Date().toISOString(),
        loading: false,
        boards,
        source,
      });
    })();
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
