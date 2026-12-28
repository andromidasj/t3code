import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";

import {
  BOARD_DOMAIN_FALLBACK_COLOR,
  type BoardData,
  type BoardDataSnapshot,
  type BoardDesk,
  type BoardDoneItem,
  type BoardDomain,
  type BoardItem,
  type BoardTodayEvent,
} from "./boardData";
import { deskSourceSlug } from "./boardDiscovery";
import {
  indexLineageThreads,
  lineageAncestorKeys,
  lineageProjectKey,
  resolveLineageScopedThreadKeys,
  type LineageThread,
  type LauncherEdges,
} from "./sidebarLineage";

export type BoardThreadInput = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "id"
  | "projectId"
  | "title"
  | "lineage"
  | "archivedAt"
  | "deletedAt"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "hasActionableProposedPlan"
  | "runtime"
  | "updatedAt"
  | "pinnedAt"
>;

/** Why a thread waits on the user, most urgent first. */
export type BoardUrgency = "approval" | "input" | "plan";

const URGENCY_RANK: Record<BoardUrgency, number> = { approval: 0, input: 1, plan: 2 };

export interface BoardRow<T extends BoardThreadInput = BoardThreadInput> {
  readonly thread: T;
  readonly projectName: string | null;
}

export interface NeedsMeRow<T extends BoardThreadInput = BoardThreadInput> extends BoardRow<T> {
  readonly urgency: BoardUrgency;
}

export interface BoardModel<T extends BoardThreadInput = BoardThreadInput> {
  readonly needsMe: ReadonlyArray<NeedsMeRow<T>>;
  readonly running: ReadonlyArray<BoardRow<T>>;
  readonly pinned: ReadonlyArray<BoardRow<T>>;
  readonly needsMeCount: number;
}

export const boardProjectKey = (environmentId: string, projectId: string) =>
  `${environmentId}\u0000${projectId}`;

export const boardThreadKey = (thread: Pick<BoardThreadInput, "environmentId" | "id">) =>
  `${thread.environmentId}\u0000${thread.id}`;

/** Threads the sidebar would list: live, unarchived, and not a subagent, side chat or workflow step. */
function isBoardCandidate(thread: BoardThreadInput): boolean {
  return (
    thread.archivedAt === null && thread.deletedAt === null && isListedThreadLineage(thread.lineage)
  );
}

/** Which threads count as working now. Needs me and Pinned keep the Board's own listing. */
export interface BoardModelRules<T> {
  /** Defaults to the Board's listing: not a subagent, side chat or workflow step. */
  readonly listed?: (thread: T) => boolean;
  /** Defaults to an active runtime. */
  readonly running?: (thread: T) => boolean;
  /** Its run ended blocked and the user hasn't seen it (isBlockedUnseen), which needs them. */
  readonly blocked?: (thread: T) => boolean;
}

/**
 * A parent shows its subagent's open request the way the sidebar does. A proposed plan counts
 * only once the thread stops working; until then it may still change.
 */
export function resolveBoardUrgency(thread: BoardThreadInput): BoardUrgency | null {
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") return "approval";
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") return "input";
  if (thread.hasActionableProposedPlan && !threadRuntimeIsActive(thread.runtime)) return "plan";
  return null;
}

/**
 * A subagent's own request shows on its parent, but a blocked `delegate_task` lane has no mark
 * there, so it is listed itself.
 */
function needsMeUrgency<T extends BoardThreadInput>(
  thread: T,
  blocked: ((thread: T) => boolean) | undefined,
): BoardUrgency | null {
  if (thread.archivedAt !== null || thread.deletedAt !== null) return null;
  const urgency = resolveBoardUrgency(thread);
  if (urgency !== null) return isListedThreadLineage(thread.lineage) ? urgency : null;
  return blocked?.(thread) === true ? "input" : null;
}

const timestamp = (iso: string | null | undefined) => {
  if (!iso) return 0;
  const value = Date.parse(iso);
  return Number.isNaN(value) ? 0 : value;
};

/** When the running thread's current activity began, falling back to its last update. */
export function boardRunningSince(thread: BoardThreadInput): string {
  return thread.runtime?.activityStartedAt ?? thread.updatedAt;
}

export function buildBoardModel<T extends BoardThreadInput>(
  threads: ReadonlyArray<T>,
  projectNames: ReadonlyMap<string, string>,
  rules: BoardModelRules<T> = {},
): BoardModel<T> {
  const listed = rules.listed ?? ((thread: T) => isListedThreadLineage(thread.lineage));
  const running = rules.running ?? ((thread: T) => threadRuntimeIsActive(thread.runtime));
  const needsMe: NeedsMeRow<T>[] = [];
  const working: BoardRow<T>[] = [];
  const pinned: BoardRow<T>[] = [];
  for (const thread of threads) {
    if (thread.archivedAt !== null || thread.deletedAt !== null) continue;
    const candidate = isListedThreadLineage(thread.lineage);
    const urgency = needsMeUrgency(thread, rules.blocked);
    if (!candidate && urgency === null && !listed(thread)) continue;
    const projectName =
      projectNames.get(boardProjectKey(thread.environmentId, thread.projectId)) ?? null;
    if (urgency !== null) needsMe.push({ thread, projectName, urgency });
    else if (running(thread)) working.push({ thread, projectName });
    if (candidate && thread.pinnedAt !== null) pinned.push({ thread, projectName });
  }
  needsMe.sort(
    (a, b) =>
      URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency] ||
      timestamp(b.thread.updatedAt) - timestamp(a.thread.updatedAt),
  );
  working.sort(
    (a, b) =>
      timestamp(boardRunningSince(b.thread)) - timestamp(boardRunningSince(a.thread)) ||
      timestamp(b.thread.updatedAt) - timestamp(a.thread.updatedAt),
  );
  pinned.sort((a, b) => timestamp(b.thread.pinnedAt) - timestamp(a.thread.pinnedAt));
  return { needsMe, running: working, pinned, needsMeCount: needsMe.length };
}

/** The number the sidebar's Board button shows, without building the rows. */
export function countNeedsMe<T extends BoardThreadInput>(
  threads: ReadonlyArray<T>,
  blocked?: (thread: T) => boolean,
): number {
  let count = 0;
  for (const thread of threads) {
    if (needsMeUrgency(thread, blocked) !== null) count += 1;
  }
  return count;
}

export type BoardView = "home" | "all" | "needs-me" | "running" | "today" | "jobs" | "web";

/**
 * The board's URL state: its view and desk filter. Keys carry a `board` prefix because the router
 * merges every route's search into one type for `navigate`. The right panel's selection is
 * session state (boardPanelStore), so opening and closing it adds no history entries.
 */
export interface BoardSearch {
  readonly boardView?: BoardView | undefined;
  readonly boardFrom?: "home" | undefined;
  readonly boardEnvironment?: string | undefined;
  readonly boardDesk?: string | undefined;
}

const BOARD_VIEWS: ReadonlySet<string> = new Set<BoardView>([
  "home",
  "all",
  "needs-me",
  "running",
  "today",
  "jobs",
  "web",
]);

const boundedId = (value: unknown) =>
  typeof value === "string" && value.length > 0 && value.length <= 200 ? value : undefined;

export function boardSearchFromUrl(search: Record<string, unknown>): BoardSearch {
  const view =
    typeof search.boardView === "string" && BOARD_VIEWS.has(search.boardView)
      ? (search.boardView as BoardView)
      : undefined;
  const desk = boundedId(search.boardDesk);
  const environment = boundedId(search.boardEnvironment);
  return {
    ...(view === undefined || view === "all" ? {} : { boardView: view }),
    ...(view !== "home" && search.boardFrom === "home" ? { boardFrom: "home" as const } : {}),
    ...(desk === undefined ? {} : { boardDesk: desk }),
    ...(environment === undefined ? {} : { boardEnvironment: environment }),
  };
}

/** Only drill-downs reached through Home return there. A direct Board link still exits to chat. */
export function boardViewSearch(previous: BoardSearch, view: BoardView): BoardSearch {
  return {
    boardView: view === "all" ? undefined : view,
    boardFrom:
      view !== "home" && (previous.boardView === "home" || previous.boardFrom === "home")
        ? "home"
        : undefined,
  };
}

/** Whether a click on a board row should open the thread full screen instead of beside the board. */
export function opensFullThread(event: {
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
}): boolean {
  return event.metaKey || event.ctrlKey;
}

/** A Board item's key in the URL and in lists: `<desk slug>/<item id>`. */
export const boardItemKey = (deskSlug: string, itemId: string) => `${deskSlug}/${itemId}`;

export type RevisedBoardItem = Pick<
  BoardItem,
  | "ask"
  | "summary"
  | "details"
  | "body"
  | "type"
  | "labels"
  | "domain"
  | "options"
  | "when"
  | "startsAt"
  | "unblocks"
  | "reach"
  | "banner"
  | "status"
  | "thread"
  | "folds"
>;

const instant = (iso: string | null) => (iso === null ? null : Date.parse(iso));

const revisionFields = (item: RevisedBoardItem) => [
  item.ask,
  item.summary,
  item.details,
  item.body,
  item.type,
  item.labels,
  item.domain,
  item.options.map((option) => [option.label, option.recommended]),
  // With a start, the parser derives `when` from the clock, so it flips without the ask changing.
  item.startsAt === null ? item.when : null,
  instant(item.startsAt),
  item.unblocks,
  item.reach,
  item.banner,
  item.status,
  item.thread,
];

// Marks revisions that count folds; records from builds before that carry the unmarked form.
const FOLDS_REVISION_MARK = "v2:";

/**
 * The Board's revision of an ask: everything it shows of the ask and everything that ranks,
 * places or routes it. A move made on one revision no longer stands on another, and an answer
 * written on one doesn't go out on another; one sent stands by its words (findBoardSentAnswer).
 */
export const boardAskRevision = (item: RevisedBoardItem) => {
  // Folds show only beside details.
  const folds = item.details === null ? [] : item.folds.map((fold) => [fold.title, fold.text]);
  return FOLDS_REVISION_MARK + JSON.stringify([...revisionFields(item), folds]);
};

/** The revision as builds before folds counted wrote it, to read the records they left. */
export const legacyBoardAskRevision = (item: RevisedBoardItem) =>
  JSON.stringify(revisionFields(item));

export function parseBoardItemKey(key: string): { deskSlug: string; itemId: string } | null {
  const slash = key.indexOf("/");
  if (slash <= 0 || slash === key.length - 1) return null;
  return { deskSlug: key.slice(0, slash), itemId: key.slice(slash + 1) };
}

export interface BoardItemRow {
  readonly key: string;
  readonly desk: BoardDesk;
  readonly item: BoardItem;
}

export interface BoardItemLists {
  /** What Josh can act on now (not later, no banner), best next step first. */
  readonly ready: ReadonlyArray<BoardItemRow>;
  /** Items a bot is acting on after Josh answered: `status: working`, or answered from here. */
  readonly inProgress: ReadonlyArray<BoardItemRow>;
  /** Items with a banner: open, but nothing for Josh to do yet. */
  readonly notReady: ReadonlyArray<BoardItemRow>;
  /** `when: later` items, folded away below the rest. */
  readonly later: ReadonlyArray<BoardItemRow>;
}

const WHEN_RANK: Readonly<Record<string, number>> = { now: 0, anytime: 1 };

const isBoardItemLater = (item: Pick<BoardItem, "when">) => item.when === "later";

const isBoardItemWorking = (item: Pick<BoardItem, "status">) => item.status === "working";

/** Something Josh can act on now: not parked for later, not marked not ready, not being worked on. */
const isBoardItemReady = (item: Pick<BoardItem, "when" | "banner" | "status">) =>
  !isBoardItemLater(item) && item.banner === null && !isBoardItemWorking(item);

const deskVisible = (desk: BoardDesk, deskFilter: string | null | undefined) =>
  deskFilter === null || deskFilter === undefined || desk.slug === deskFilter;

/**
 * board.py's order across desks: `now` before `anytime`, then the items that unblock the most,
 * then each desk's own rank. Ready, not-ready and later items are listed apart, so a count of
 * ready items always matches the rows under it.
 */
export function rankBoardItems(
  data: BoardData | null,
  deskFilter?: string | null,
  tagFilter: BoardTagFilter = NO_TAG_FILTER,
): BoardItemLists {
  if (data === null) return { ready: [], inProgress: [], notReady: [], later: [] };
  const deskOrder = new Map(data.desks.map((desk, index) => [desk.slug, index]));
  const ready: BoardItemRow[] = [];
  const inProgress: BoardItemRow[] = [];
  const notReady: BoardItemRow[] = [];
  const later: BoardItemRow[] = [];
  for (const desk of data.desks) {
    if (!deskVisible(desk, deskFilter)) continue;
    for (const item of desk.items) {
      if (!boardItemMatchesTags(item, tagFilter)) continue;
      const row = { key: boardItemKey(desk.slug, item.id), desk, item };
      (isBoardItemWorking(item)
        ? inProgress
        : isBoardItemLater(item)
          ? later
          : item.banner !== null
            ? notReady
            : ready
      ).push(row);
    }
  }
  const compare = (a: BoardItemRow, b: BoardItemRow) =>
    (WHEN_RANK[a.item.when] ?? 0) - (WHEN_RANK[b.item.when] ?? 0) ||
    b.item.reach - a.item.reach ||
    (a.item.rank ?? 999) - (b.item.rank ?? 999) ||
    (deskOrder.get(a.desk.slug) ?? 0) - (deskOrder.get(b.desk.slug) ?? 0) ||
    a.item.id.localeCompare(b.item.id);
  return {
    ready: ready.sort(compare),
    inProgress: inProgress.sort(compare),
    notReady: notReady.sort(compare),
    later: later.sort(compare),
  };
}

/** How the Board groups its ready items under Needs me. */
export type BoardGrouping = "priority" | "type" | "bot" | "domain" | "flat";

export const BOARD_GROUPINGS: ReadonlyArray<BoardGrouping> = [
  "priority",
  "type",
  "bot",
  "domain",
  "flat",
];

/** The grouping in force: Domain falls back to Priority on a board whose desks have no domains. */
function resolveBoardGrouping(grouping: BoardGrouping, hasDomains: boolean): BoardGrouping {
  return grouping === "domain" && !hasDomains ? "priority" : grouping;
}

export interface BoardItemGroup {
  /**
   * `now`/`anytime`, `send`/`decide`/`do`, a desk slug or a domain slug (`""` for items without
   * one); null for one unheaded list.
   */
  readonly id: string | null;
  readonly desk: BoardDesk | null;
  readonly domain: BoardDomain | null;
  readonly rows: ReadonlyArray<BoardItemRow>;
}

const TYPE_ORDER: Readonly<Record<string, number>> = { send: 0, decide: 1, do: 2 };

/**
 * Ready items split into the grouping's sub-lists, each keeping the board's order; domains follow
 * the shown desks' order, as their chips do. A grouping that leaves one group, or none, is one
 * unheaded list.
 */
export function groupBoardItems(
  rows: ReadonlyArray<BoardItemRow>,
  grouping: BoardGrouping,
  data: BoardData | null,
  deskFilter?: string | null,
): ReadonlyArray<BoardItemGroup> {
  if (rows.length === 0) return [];
  const flat: ReadonlyArray<BoardItemGroup> = [{ id: null, desk: null, domain: null, rows }];
  if (grouping === "flat") return flat;
  const idOf = (row: BoardItemRow) =>
    grouping === "priority"
      ? row.item.when
      : grouping === "type"
        ? row.item.type
        : grouping === "domain"
          ? (row.item.domain ?? "")
          : row.desk.slug;
  const groups = new Map<string, BoardItemRow[]>();
  for (const row of rows) {
    const id = idOf(row);
    const group = groups.get(id);
    if (group) group.push(row);
    else groups.set(id, [row]);
  }
  if (groups.size === 1) return flat;
  const deskOrder = new Map((data?.desks ?? []).map((desk, index) => [desk.slug, index]));
  const domainOrder = boardDomains(data, deskFilter).map((domain) => domain.slug);
  const domainRank = (id: string) => (id === "" ? domainOrder.length : domainOrder.indexOf(id));
  const rankOf = (id: string, first: BoardItemRow) =>
    grouping === "priority"
      ? (WHEN_RANK[id] ?? 2)
      : grouping === "type"
        ? (TYPE_ORDER[id] ?? 3)
        : grouping === "domain"
          ? domainRank(id)
          : (deskOrder.get(first.desk.slug) ?? 0);
  return [...groups.entries()]
    .map(([id, members]) => ({
      id,
      desk: grouping === "bot" ? members[0]!.desk : null,
      domain: grouping === "domain" ? boardItemDomain(members[0]!.desk, members[0]!.item) : null,
      rows: members,
      rank: rankOf(id, members[0]!),
    }))
    .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id))
    .map(({ id, desk, domain, rows: members }) => ({ id, desk, domain, rows: members }));
}

/**
 * The Board's domain and label filter. Within each, an item matches any pick; across them, it
 * must match both, as on board.py's web page.
 */
export interface BoardTagFilter {
  readonly domains: ReadonlyArray<string>;
  readonly labels: ReadonlyArray<string>;
}

export const NO_TAG_FILTER: BoardTagFilter = { domains: [], labels: [] };

export const isBoardTagFilterActive = (filter: BoardTagFilter) =>
  filter.domains.length > 0 || filter.labels.length > 0;

export function boardItemMatchesTags(
  item: Pick<BoardItem, "domain" | "labels">,
  filter: BoardTagFilter,
): boolean {
  return (
    (filter.domains.length === 0 ||
      (item.domain !== null && filter.domains.includes(item.domain))) &&
    (filter.labels.length === 0 || item.labels.some((label) => filter.labels.includes(label)))
  );
}

/** An item's domain as its desk describes it; one the desk doesn't list keeps its slug. */
export function boardItemDomain(
  desk: BoardDesk,
  item: Pick<BoardItem, "domain">,
): BoardDomain | null {
  if (item.domain === null) return null;
  return (
    desk.domains.find((domain) => domain.slug === item.domain) ?? {
      slug: item.domain,
      label: item.domain,
      color: BOARD_DOMAIN_FALLBACK_COLOR,
    }
  );
}

/** Keep each desk’s own domain order, including work that has no decision attached. */
function boardDomains(
  data: BoardData | null,
  deskFilter: string | null | undefined,
): ReadonlyArray<BoardDomain> {
  const domains = new Map<string, BoardDomain>();
  for (const desk of data?.desks ?? []) {
    if (!deskVisible(desk, deskFilter)) continue;
    const used = new Set(desk.items.map((item) => item.domain));
    for (const row of desk.rows) if (row.domain) used.add(row.domain);
    for (const domain of desk.domains) {
      if (used.has(domain.slug) && !domains.has(domain.slug)) domains.set(domain.slug, domain);
    }
    for (const slug of used) {
      const domain = boardItemDomain(desk, { domain: slug });
      if (domain !== null && !domains.has(domain.slug)) domains.set(domain.slug, domain);
    }
  }
  return [...domains.values()];
}

export interface BoardTagFacets {
  /**
   * With each domain's ready items that pass the label picks, and each label's that pass the
   * domain picks: what selecting that option would add to Needs me.
   */
  readonly domains: ReadonlyArray<{ readonly domain: BoardDomain; readonly count: number }>;
  readonly labels: ReadonlyArray<{ readonly label: string; readonly count: number }>;
}

export function boardTagFacets(
  data: BoardData | null,
  deskFilter?: string | null,
  tagFilter: BoardTagFilter = NO_TAG_FILTER,
): BoardTagFacets {
  const domainFilter = { domains: tagFilter.domains, labels: [] };
  const labelFilter = { domains: [], labels: tagFilter.labels };
  const domainCounts = new Map<string, number>();
  const labelCounts = new Map<string, number>();
  const vocabulary: string[] = [];
  for (const desk of data?.desks ?? []) {
    if (!deskVisible(desk, deskFilter)) continue;
    vocabulary.push(...desk.labels);
    for (const row of desk.rows)
      for (const label of row.labels ?? []) if (!labelCounts.has(label)) labelCounts.set(label, 0);
    for (const item of desk.items) {
      const ready = isBoardItemReady(item);
      if (item.domain !== null) {
        const counts = ready && boardItemMatchesTags(item, labelFilter);
        domainCounts.set(item.domain, (domainCounts.get(item.domain) ?? 0) + Number(counts));
      }
      const counts = ready && boardItemMatchesTags(item, domainFilter);
      for (const label of new Set(item.labels)) {
        labelCounts.set(label, (labelCounts.get(label) ?? 0) + Number(counts));
      }
    }
  }
  const labels = [...new Set([...vocabulary, ...labelCounts.keys()])].filter((label) =>
    labelCounts.has(label),
  );
  return {
    domains: boardDomains(data, deskFilter).map((domain) => ({
      domain,
      count: domainCounts.get(domain.slug) ?? 0,
    })),
    labels: labels.map((label) => ({ label, count: labelCounts.get(label) ?? 0 })),
  };
}

/** The saved filter minus picks the shown desks no longer use, so a stale pick can't hide everything. */
function resolveBoardTagFilter(saved: BoardTagFilter, facets: BoardTagFacets): BoardTagFilter {
  const domains = saved.domains.filter((slug) =>
    facets.domains.some((entry) => entry.domain.slug === slug),
  );
  const labels = saved.labels.filter((label) =>
    facets.labels.some((entry) => entry.label === label),
  );
  return domains.length === 0 && labels.length === 0 ? NO_TAG_FILTER : { domains, labels };
}

export interface BoardItemView {
  readonly tagFacets: BoardTagFacets;
  readonly tagFilter: BoardTagFilter;
  readonly grouping: BoardGrouping;
  readonly items: BoardItemLists;
  readonly itemGroups: ReadonlyArray<BoardItemGroup>;
}

/** The items the Board page and tab list for the shown desks, with the saved picks applied. */
export function boardItemView(
  data: BoardData | null,
  deskFilter: string | null,
  savedGrouping: BoardGrouping,
  savedTagFilter: BoardTagFilter,
): BoardItemView {
  const shownTags = boardTagFacets(data, deskFilter);
  const tagFilter = resolveBoardTagFilter(savedTagFilter, shownTags);
  const tagFacets = isBoardTagFilterActive(tagFilter)
    ? boardTagFacets(data, deskFilter, tagFilter)
    : shownTags;
  const grouping = resolveBoardGrouping(savedGrouping, tagFacets.domains.length > 0);
  const items = rankBoardItems(data, deskFilter, tagFilter);
  const itemGroups = groupBoardItems(items.ready, grouping, data, deskFilter);
  return { tagFacets, tagFilter, grouping, items, itemGroups };
}

/** Ready items for the sidebar's count. */
export function countReadyBoardItems(data: BoardData | null): number {
  if (data === null) return 0;
  let count = 0;
  for (const desk of data.desks) {
    for (const item of desk.items) if (isBoardItemReady(item)) count += 1;
  }
  return count;
}

export function findBoardItem(data: BoardData | null, key: string): BoardItemRow | null {
  const parsed = parseBoardItemKey(key);
  if (data === null || parsed === null) return null;
  const desk = data.desks.find((entry) => entry.slug === parsed.deskSlug);
  const item = desk?.items.find((entry) => entry.id === parsed.itemId);
  return desk && item ? { key, desk, item } : null;
}

/** A desk's recently closed item by its key, as its `done` list has it. */
export function findBoardDoneItem(
  data: BoardData | null,
  key: string,
): { readonly desk: BoardDesk; readonly done: BoardDoneItem } | null {
  const parsed = parseBoardItemKey(key);
  if (data === null || parsed === null) return null;
  const desk = data.desks.find((entry) => entry.slug === parsed.deskSlug);
  const done = desk?.done.find((entry) => entry.id === parsed.itemId);
  return desk && done ? { desk, done } : null;
}

/**
 * Whether board.py read every ask of the desk: it skips one whose file it can't parse and reports
 * the file. Trouble with `runs.json` is about its jobs.
 */
export const deskAsksRead = (desk: Pick<BoardDesk, "errors">) =>
  desk.errors.every((error) => error.startsWith("runs.json"));

/**
 * Whether the Board lists `key` open, or has closed it: the Board that holds its desk answered,
 * its read went through, and the desk no longer lists it open. Unknown while its machine hasn't
 * answered, a read on it failed, its desk isn't loaded, or some of the desk's asks couldn't be
 * read (deskAsksRead), so its absence proves nothing.
 */
export function boardAskState(
  board: Pick<BoardDataSnapshot, "data" | "unanswered" | "failed">,
  key: string,
): "open" | "gone" | "unknown" {
  if (findBoardItem(board.data, key) !== null) return "open";
  const parsed = parseBoardItemKey(key);
  const desk = board.data?.desks.find((entry) => entry.slug === parsed?.deskSlug);
  const environmentId = desk?.environmentId ?? null;
  if (desk === undefined || environmentId === null || !deskAsksRead(desk)) return "unknown";
  return board.unanswered.includes(environmentId) || board.failed.includes(environmentId)
    ? "unknown"
    : "gone";
}

/** An item another item unblocks, looked up in the same desk first, then in any desk. */
export function findBoardItemById(
  data: BoardData | null,
  itemId: string,
  preferDesk: string,
): BoardItemRow | null {
  if (data === null) return null;
  const desks = [...data.desks].sort(
    (a, b) => Number(b.slug === preferDesk) - Number(a.slug === preferDesk),
  );
  for (const desk of desks) {
    const item = desk.items.find((entry) => entry.id === itemId);
    if (item) return { key: boardItemKey(desk.slug, item.id), desk, item };
  }
  return null;
}

export interface BoardTodayRow {
  readonly key: string;
  readonly desk: BoardDesk;
  readonly event: BoardTodayEvent;
}

/** Every desk's Today events, newest first. */
export function collectBoardToday(
  data: BoardData | null,
  deskFilter?: string | null,
): ReadonlyArray<BoardTodayRow> {
  if (data === null) return [];
  const rows: BoardTodayRow[] = [];
  for (const desk of data.desks) {
    if (!deskVisible(desk, deskFilter)) continue;
    desk.today.forEach((event, index) => {
      rows.push({ key: `${desk.slug}\u0000${index}`, desk, event });
    });
  }
  return rows.sort(
    (a, b) => timestamp(b.event.t) - timestamp(a.event.t) || a.key.localeCompare(b.key),
  );
}

export interface BoardDeskCount {
  readonly desk: BoardDesk;
  /** Ready items passing the domain and label picks: what Needs me lists with this desk picked. */
  readonly count: number;
}

/** Desks with open items, in the board's order; a desk with only later or not-ready ones counts 0. */
export function boardDeskCounts(
  data: BoardData | null,
  savedTagFilter: BoardTagFilter = NO_TAG_FILTER,
): ReadonlyArray<BoardDeskCount> {
  if (data === null) return [];
  return data.desks
    .filter((desk) => desk.items.length > 0)
    .map((desk) => {
      const tagFilter = resolveBoardTagFilter(savedTagFilter, boardTagFacets(data, desk.slug));
      const count = desk.items.filter(
        (item) => isBoardItemReady(item) && boardItemMatchesTags(item, tagFilter),
      ).length;
      return { desk, count };
    });
}

export type BoardProjectInput = Pick<
  EnvironmentProject,
  "environmentId" | "id" | "title" | "workspaceRoot" | "archivedAt"
>;

const trimSlash = (path: string) => (path.length > 1 ? path.replace(/\/+$/, "") : path);
const baseName = (path: string) => trimSlash(path).split("/").at(-1) ?? "";

/** The desk folders an item's path names: board.py items live at `<desk>/open/<file>.md`. */
function deskRoots(desk: BoardDesk): ReadonlySet<string> {
  const roots = new Set<string>();
  for (const item of desk.items) {
    const match = /^(.*)\/open\/[^/]+$/.exec(item.path);
    if (match?.[1]) roots.add(trimSlash(match[1]));
  }
  return roots;
}

/**
 * The projects that belong to a desk, best evidence only: the desk's own folder, then a folder
 * named after its slug, then a project titled after its name or slug.
 */
export function matchDeskProjects<P extends BoardProjectInput>(
  desk: BoardDesk,
  projects: ReadonlyArray<P>,
): ReadonlyArray<P> {
  const roots = deskRoots(desk);
  const slug = deskSourceSlug(desk).toLowerCase();
  const name = desk.name.toLowerCase();
  const score = (project: P) => {
    const root = trimSlash(project.workspaceRoot);
    if (roots.has(root)) return 3;
    if (baseName(root).toLowerCase() === slug) return 2;
    const title = project.title.trim().toLowerCase();
    return title === name || title === slug ? 1 : 0;
  };
  let best = 0;
  let matches: P[] = [];
  for (const project of projects) {
    if (project.archivedAt) continue;
    // A desk read from a machine's own Board lives on that machine.
    if (desk.environmentId && project.environmentId !== desk.environmentId) continue;
    const value = score(project);
    if (value === 0 || value < best) continue;
    if (value > best) {
      best = value;
      matches = [];
    }
    matches.push(project);
  }
  return matches;
}

export interface BoardThreadRef {
  readonly environmentId: string;
  readonly threadId: string;
}

/**
 * The thread to talk to a desk's bot in: its project's most recently pinned thread, else its
 * most recently updated listed thread.
 */
export function findDeskThreadRef(
  desk: BoardDesk,
  projects: ReadonlyArray<BoardProjectInput>,
  threads: ReadonlyArray<BoardThreadInput>,
): BoardThreadRef | null {
  const keys = new Set(
    matchDeskProjects(desk, projects).map((project) =>
      boardProjectKey(project.environmentId, project.id),
    ),
  );
  if (keys.size === 0) return null;
  let best: BoardThreadInput | null = null;
  const better = (a: BoardThreadInput, b: BoardThreadInput) => {
    const pinned = Number(a.pinnedAt !== null) - Number(b.pinnedAt !== null);
    if (pinned !== 0) return pinned > 0;
    if (a.pinnedAt !== null && b.pinnedAt !== null && a.pinnedAt !== b.pinnedAt) {
      return timestamp(a.pinnedAt) > timestamp(b.pinnedAt);
    }
    return timestamp(a.updatedAt) > timestamp(b.updatedAt);
  };
  for (const thread of threads) {
    if (!isBoardCandidate(thread)) continue;
    if (!keys.has(boardProjectKey(thread.environmentId, thread.projectId))) continue;
    if (best === null || better(thread, best)) best = thread;
  }
  return best === null ? null : { environmentId: best.environmentId, threadId: best.id };
}

/**
 * Where a Today row's links and media resolve: its desk's thread, else its desk's machine, with
 * any of `threads` there to show its media in (none when it has none). A desk with no machine
 * (an old per-client source) takes `fallbackEnvironmentId`. Never another machine's thread,
 * whose environment would send the row's Board links to that machine's desk of the same name.
 */
export function boardTodayContext(
  desk: Pick<BoardDesk, "environmentId">,
  deskThread: BoardThreadRef | null,
  threads: ReadonlyArray<Pick<BoardThreadInput, "environmentId" | "id">>,
  fallbackEnvironmentId: string | null,
): { readonly environmentId: string | null; readonly mediaThread: BoardThreadRef | null } {
  if (deskThread !== null) {
    return { environmentId: deskThread.environmentId, mediaThread: deskThread };
  }
  const environmentId = desk.environmentId ?? fallbackEnvironmentId;
  const thread = threads.find((candidate) => candidate.environmentId === environmentId);
  return {
    environmentId,
    mediaThread:
      thread === undefined ? null : { environmentId: thread.environmentId, threadId: thread.id },
  };
}

/**
 * The thread an item's file links open in: the item's own thread when this client lists it,
 * else its desk's. Its environment is the machine that holds the item's files.
 */
export function boardItemThreadRef(
  row: { readonly item: Pick<BoardItem, "thread">; readonly desk: BoardDesk },
  projects: ReadonlyArray<BoardProjectInput>,
  threads: ReadonlyArray<BoardThreadInput>,
): BoardThreadRef | null {
  const own = row.item.thread === null ? null : parseBoardThreadHref(row.item.thread.trim());
  if (
    own !== null &&
    threads.some(
      (thread) => thread.environmentId === own.environmentId && thread.id === own.threadId,
    )
  ) {
    return own;
  }
  return findDeskThreadRef(row.desk, projects, threads);
}

/**
 * The desks a Space shows: those with a project in it. A desk that matches no loaded project
 * stays with the default Space, so it never drops out of every view.
 */
export function boardForSpace(
  data: BoardData | null,
  projects: ReadonlyArray<BoardProjectInput>,
  scope: { readonly projectKeys: ReadonlySet<string>; readonly isDefault: boolean } | null,
): BoardData | null {
  if (data === null || scope === null) return data;
  const desks = data.desks.filter((desk) => {
    const matched = matchDeskProjects(desk, projects);
    if (matched.length === 0) return scope.isDefault;
    return matched.some((project) =>
      scope.projectKeys.has(
        lineageProjectKey({ environmentId: project.environmentId, projectId: project.id }),
      ),
    );
  });
  return desks.length === data.desks.length ? data : { ...data, desks };
}

/** Keys of the projects that belong to a desk, for filtering live threads by desk. */
export function deskProjectKeys(
  desk: BoardDesk,
  projects: ReadonlyArray<BoardProjectInput>,
): ReadonlySet<string> {
  return new Set(
    matchDeskProjects(desk, projects).map((project) =>
      boardProjectKey(project.environmentId, project.id),
    ),
  );
}

export type BoardLineageThread = BoardThreadInput & LineageThread;

/**
 * The desk a thread talks to: its own project's desk, else that of the nearest thread it was
 * delegated or spawned from, so a coding lane shows its bot's items. Null for any other thread.
 */
export function findThreadDesk<T extends BoardLineageThread>(
  data: BoardData | null,
  projects: ReadonlyArray<BoardProjectInput>,
  threads: ReadonlyArray<T>,
  ref: ScopedThreadRef,
): BoardDesk | null {
  if (data === null || data.desks.length === 0) return null;
  const index = indexLineageThreads(threads);
  const thread = index.get(scopedThreadKey(ref));
  if (thread === undefined) return null;
  const desks = data.desks.map((desk) => ({ desk, keys: deskProjectKeys(desk, projects) }));
  for (const candidate of [
    thread,
    ...lineageAncestorKeys(thread, index).map((key) => index.get(key)),
  ]) {
    if (candidate === undefined) continue;
    const key = boardProjectKey(candidate.environmentId, candidate.projectId);
    const match = desks.find((entry) => entry.keys.has(key));
    if (match !== undefined) return match.desk;
  }
  return null;
}

/**
 * The desk a Board tab shows, or null for every desk. An unset scope follows the thread's own
 * desk; a chosen desk the board no longer has shows every desk once the board has loaded.
 */
export function resolveBoardTabDesk(
  scope: string | null | undefined,
  threadDeskSlug: string | null,
  deskSlugs: ReadonlyArray<string> | null,
): string | null {
  if (scope === "all") return null;
  if (scope === null || scope === undefined) return threadDeskSlug;
  return deskSlugs === null || deskSlugs.includes(scope) ? scope : null;
}

/** Threads in a desk's projects or delegated from one, for a Board tab's live rows. */
export function deskLineageThreads<T extends BoardLineageThread>(
  desk: BoardDesk,
  projects: ReadonlyArray<BoardProjectInput>,
  threads: ReadonlyArray<T>,
  launchers?: LauncherEdges,
): ReadonlyArray<T> {
  const projectKeys = new Set(
    matchDeskProjects(desk, projects).map((project) =>
      lineageProjectKey({ environmentId: project.environmentId, projectId: project.id }),
    ),
  );
  const keys = resolveLineageScopedThreadKeys(threads, projectKeys, launchers) ?? new Set<string>();
  return threads.filter((thread) =>
    keys.has(scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id })),
  );
}

const T3CODE_THREAD_PREFIX = "t3code://threads/";

/**
 * A thread a Board link points at: `t3-thread://v2/<environment>/<thread>` (what bots write) or
 * `t3code://threads/<environment>/<thread>` (the desktop app's own link).
 */
export function parseBoardThreadHref(href: string): BoardThreadRef | null {
  if (href.startsWith(T3CODE_THREAD_PREFIX)) {
    const [environmentId, threadId, ...rest] = href.slice(T3CODE_THREAD_PREFIX.length).split("/");
    if (!environmentId || !threadId || rest.length > 0) return null;
    try {
      return {
        environmentId: decodeURIComponent(environmentId),
        threadId: decodeURIComponent(threadId),
      };
    } catch {
      return null;
    }
  }
  const link = parseThreadLinkHref(href);
  return link?.environmentId
    ? { environmentId: link.environmentId, threadId: link.threadId }
    : null;
}

/** Board Markdown with `t3code://threads/…` links rewritten as the thread links T3 renders. */
export function rewriteBoardThreadLinks(markdown: string): string {
  return markdown.replace(/t3code:\/\/threads\/[^\s)>\]]+/g, (href) => {
    const ref = parseBoardThreadHref(href);
    return ref === null ? href : `t3-thread://v2/${ref.environmentId}/${ref.threadId}`;
  });
}

/** A Board headline without its Markdown, for a row that is itself a button. */
export function plainBoardText(markdown: string): string {
  return markdown
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1");
}

// board.html's desk colors, so a desk looks the same on the Board page and the web board.
const DESK_COLORS = ["#6b7cff", "#22a37a", "#e08a2c", "#a368e8", "#e0567a", "#1fa2b8", "#8b8b93"];

export function boardDeskColors(data: BoardData | null): ReadonlyMap<string, string> {
  return new Map(
    (data?.desks ?? []).map((desk, index) => [
      desk.slug,
      DESK_COLORS[index % DESK_COLORS.length] ?? BOARD_DOMAIN_FALLBACK_COLOR,
    ]),
  );
}

/** Desk activity and work belong to the desk host. Explicit item links can point elsewhere. */
export function boardForEnvironment(
  data: BoardData | null,
  environment: string | undefined,
): BoardData | null {
  if (!environment || !data) return data;
  const desks = data.desks.flatMap((desk) => {
    // Every desk is tagged with the environment it was read from when the Boards merge.
    const owner = desk.environmentId;
    const local = owner === environment;
    const items = desk.items.filter(
      (item) =>
        ((item.thread ? parseBoardThreadHref(item.thread)?.environmentId : null) ?? owner) ===
        environment,
    );
    if (!local && !items.length) return [];
    return [
      {
        ...desk,
        items,
        benchmarks: local ? (desk.benchmarks ?? []) : [],
        rows: local ? desk.rows : [],
        today: local ? desk.today : [],
      },
    ];
  });
  return { ...data, desks };
}
