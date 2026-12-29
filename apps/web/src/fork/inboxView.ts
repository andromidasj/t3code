import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useLocation, type AnyRouter } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { flushSync } from "react-dom";

import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";

import { isContextMenuOpen } from "~/contextMenuFallback";
import { isEditableFocused } from "~/lib/editableFocus";
import { resolveThreadRouteRef } from "~/threadRoutes";

import { askQuestionCount } from "./askQuestions.logic";
import { askReturnMark } from "./askTurns.logic";
import { boardAnswerFingerprint } from "./boardSentAnswers";
import type { BoardItem } from "./boardData";
import {
  readForkSettings,
  subscribeForkSettings,
  useForkSettings,
  type ForkSettings,
} from "./forkSettings";
import { NO_INBOX_FILTER, readInboxTab, type InboxFilter, type InboxTab } from "./inbox.logic";
import { writeInboxOpened, type InboxOpened } from "./inboxOpened";
import { INBOX_LIST, OPEN_INBOX_ROW } from "./inboxRow";
import { INBOX_ROW_HEIGHT } from "./inboxRowDrawing";
import { isRunKey } from "./inboxRuns.logic";
import { useInboxUiStore, type InboxListId } from "./inboxUiStore";
import { useSidebarSpaceId } from "./sidebarSpace";
import { resolveSpaces } from "./spaces.logic";

export type SidebarView = "inbox" | "threads";

/** The main panel's Inbox list. */
export const INBOX_PATH = "/inbox";

/** The Inbox tab a page or an open ask belongs to; Needs you when unset. */
export interface InboxTabSearch {
  readonly inboxTab?: InboxTab | undefined;
}

/**
 * The thread route's search: the Inbox ask shown over the thread, by its item key, or the
 * thread's own pending request Needs you opened (`inboxRequest`, the thread's key).
 */
export interface InboxSearch extends InboxTabSearch {
  readonly inboxItem?: string | undefined;
  readonly inboxRequest?: string | undefined;
}

/** The search that shows a tab; Needs you, the default, stays out of the URL. */
export const inboxTabSearch = (tab: InboxTab | undefined): InboxTabSearch =>
  tab === undefined || tab === "needs" ? {} : { inboxTab: tab };

function inboxTabSearchFromUrl(search: Record<string, unknown>): InboxTabSearch {
  return inboxTabSearch(readInboxTab(search.inboxTab));
}

const askKeyFromUrl = (key: unknown): string | null =>
  typeof key === "string" && key.length > 0 && key.length <= 400 ? key : null;

export function inboxSearchFromUrl(search: Record<string, unknown>): InboxSearch {
  const key = askKeyFromUrl(search.inboxItem);
  if (key !== null) return { inboxItem: key, ...inboxTabSearchFromUrl(search) };
  const request = askKeyFromUrl(search.inboxRequest);
  return request === null ? {} : { inboxRequest: request };
}

/**
 * The Inbox page's search: its tab, the ask its main panel shows (one whose answers start a new
 * thread; in the Split layout any ask or thread request), or `inboxFind`, an ask to look up and
 * open wherever the Inbox lists it.
 */
export interface InboxPageSearch extends InboxSearch {
  readonly inboxFind?: string | undefined;
  /** The machine an `inboxFind` link was written on, whose desk it means (see BoardAskRef). */
  readonly inboxFindIn?: string | undefined;
  /** A closed ask Recently closed shows, read-only, by its item key. */
  readonly inboxClosed?: string | undefined;
  /** The run Running's job view shows, by its Board, desk and run id (inboxRunKey). */
  readonly inboxRun?: string | undefined;
  /** The project Projects shows, by its desk and name (BoardProjectEntry's key). */
  readonly inboxProject?: string | undefined;
  /** Focus's list of what can wait, or a row opened from it. */
  readonly inboxWait?: true | undefined;
}

export function inboxPageSearchFromUrl(search: Record<string, unknown>): InboxPageSearch {
  const item = askKeyFromUrl(search.inboxItem);
  const request = item === null ? askKeyFromUrl(search.inboxRequest) : null;
  const find = askKeyFromUrl(search.inboxFind);
  const findIn = find === null ? null : askKeyFromUrl(search.inboxFindIn);
  const closed = askKeyFromUrl(search.inboxClosed);
  const askedRun = askKeyFromUrl(search.inboxRun);
  // One an older build kept names no Board, so it could be any desk's of that name.
  const run = askedRun !== null && isRunKey(askedRun) ? askedRun : null;
  const project = askKeyFromUrl(search.inboxProject);
  return {
    ...inboxTabSearchFromUrl(search),
    ...(item === null ? {} : { inboxItem: item }),
    ...(request === null ? {} : { inboxRequest: request }),
    ...(find === null ? {} : { inboxFind: find }),
    ...(findIn === null ? {} : { inboxFindIn: findIn }),
    ...(closed === null ? {} : { inboxClosed: closed }),
    ...(run === null ? {} : { inboxRun: run }),
    ...(project === null ? {} : { inboxProject: project }),
    ...(search.inboxWait === true ? { inboxWait: true } : {}),
  };
}

/**
 * The Inbox tab a location shows: the page's, or the open ask's. Back can restore an entry an
 * older build wrote (`parked`) without the route's validation, so the raw search is read here.
 */
export const locationInboxTab = (location: { readonly search: { readonly inboxTab?: unknown } }) =>
  readInboxTab(location.search.inboxTab) ?? "needs";

/** The Inbox tab the route shows (locationInboxTab). */
export function useRouteInboxTab(): InboxTab {
  return useLocation({ select: locationInboxTab });
}

/**
 * Whether a location shows one of the Inbox's places: its list in the main panel, or an ask,
 * over a thread or alone. Any other place is Threads'.
 */
const isInboxLocation = (location: {
  readonly pathname: string;
  readonly search: { readonly inboxItem?: unknown; readonly inboxRequest?: unknown };
}): boolean =>
  location.pathname === INBOX_PATH ||
  typeof location.search.inboxItem === "string" ||
  typeof location.search.inboxRequest === "string";

const VIEW_KEY = "t3code:fork:sidebar-view";
const ViewsSchema = Schema.Record(Schema.String, Schema.Literals(["inbox", "threads"]));
const NO_VIEWS: Readonly<Record<string, SidebarView>> = {};

/** The key a view is kept under: the shown Space, or one key while Spaces are off. */
const sidebarViewKey = (spaceId: string | null) => spaceId ?? "";

/** The section each Space last showed on this device, Threads until it showed its Inbox. */
export function useLastSidebarView(spaceId: string | null): SidebarView {
  const [views] = useLocalStorage(VIEW_KEY, NO_VIEWS, ViewsSchema);
  return views[sidebarViewKey(spaceId)] ?? "threads";
}

/** The section the Space last showed, read now; null for a Space this device never showed. */
export const readLastSidebarView = (spaceId: string | null): SidebarView | null =>
  readLocalStorageValue(VIEW_KEY, NO_VIEWS, ViewsSchema)[sidebarViewKey(spaceId)] ?? null;

const VIEW_ROUTES_KEY = "t3code:fork:sidebar-view-routes";
const ViewRouteSchema = Schema.Struct({
  /** The thread Threads showed, as a scoped thread key; null when it showed none. */
  thread: Schema.optional(Schema.NullOr(Schema.String)),
  /** The Inbox's tab and what it had open there: an ask, a closed ask, a job or a project. */
  inbox: Schema.optional(
    Schema.Struct({
      tab: Schema.String,
      item: Schema.NullOr(Schema.String),
      closed: Schema.optional(Schema.String),
      run: Schema.optional(Schema.String),
      project: Schema.optional(Schema.String),
      wait: Schema.optional(Schema.Literal(true)),
    }),
  ),
  /** By tab, the row last selected in its list (or the ask open from it) and where it sat. */
  focuses: Schema.optional(
    Schema.Record(Schema.String, Schema.Struct({ key: Schema.String, index: Schema.Number })),
  ),
  /** The one selection builds before `focuses` kept, of its own tab; read into `focuses`. */
  focus: Schema.optional(
    Schema.Struct({ tab: Schema.String, key: Schema.String, index: Schema.Number }),
  ),
});
export type SidebarViewRoute = typeof ViewRouteSchema.Type;
const ViewRoutesSchema = Schema.Record(Schema.String, ViewRouteSchema);
const NO_VIEW_ROUTES: Readonly<Record<string, SidebarViewRoute>> = {};

/** The place the router shows now, as the section it belongs to; null for a page of neither. */
function routePlace(router: Pick<AnyRouter, "state">): {
  readonly view: SidebarView;
  readonly route: SidebarViewRoute;
} | null {
  const { location } = router.state;
  const { pathname, search } = location;
  if (isInboxLocation(location)) {
    const tab = readInboxTab(search.inboxTab) ?? "needs";
    // A thread request is Needs you's, kept as its open item.
    const item =
      typeof search.inboxItem === "string"
        ? search.inboxItem
        : typeof search.inboxRequest === "string"
          ? search.inboxRequest
          : null;
    const closed =
      tab === "closed" && item === null && typeof search.inboxClosed === "string"
        ? search.inboxClosed
        : null;
    const run =
      tab === "running" && item === null && typeof search.inboxRun === "string"
        ? search.inboxRun
        : null;
    const project =
      tab === "projects" && item === null && typeof search.inboxProject === "string"
        ? search.inboxProject
        : null;
    return {
      view: "inbox",
      route: {
        inbox: {
          tab,
          item,
          ...(closed === null ? {} : { closed }),
          ...(run === null ? {} : { run }),
          ...(project === null ? {} : { project }),
          ...(tab === "needs" && search.inboxWait === true ? { wait: true as const } : {}),
        },
      },
    };
  }
  const ref = resolveThreadRouteRef(router.state.matches.at(-1)?.params ?? {});
  if (ref !== null) return { view: "threads", route: { thread: scopedThreadKey(ref) } };
  return pathname.startsWith("/draft/") ? { view: "threads", route: { thread: null } } : null;
}

let landed = false;

/** Whether this page load has shown anything yet, so a later visit to "/" isn't its first. */
export const hasLanded = (): boolean => landed;
export const noteLanded = (): void => {
  landed = true;
};

/**
 * Keeps, for the active Space, the section the route shows and where in it: Threads' thread, the
 * Inbox's tab and ask. The Inbox | Threads switch comes back to them, and "/" to the section.
 */
export function startSidebarViewTracking(router: AnyRouter): () => void {
  const record = () => {
    if (router.state.location.pathname !== "/") noteLanded();
    recordSidebarPlace(router);
  };
  record();
  return router.subscribe("onResolved", record);
}

/**
 * Records the place the route shows for the active Space (startSidebarViewTracking), also when a
 * Space switch keeps the route, which then becomes the new Space's place.
 */
export function recordSidebarPlace(router: Pick<AnyRouter, "state">): void {
  if (!readInboxMode()) return;
  const place = routePlace(router);
  if (place === null) return;
  const spaceId = readActiveSpaceViewKey();
  const { href } = router.state.location;
  if (lastRecorded?.spaceId !== spaceId || lastRecorded.href !== href) {
    const { thread, inbox } = readSidebarViewRoute(spaceId);
    const view = readLastSidebarView(spaceId);
    lastRecorded = { spaceId, href, before: view === null ? null : { view, thread, inbox } };
  }
  writeSidebarPlace(spaceId, place.view, place.route);
}

/** The last recording and what it wrote over, for a route that turns out to be another Space's. */
let lastRecorded: {
  readonly spaceId: string | null;
  readonly href: string;
  readonly before:
    | ({ readonly view: SidebarView } & Pick<SidebarViewRoute, "thread" | "inbox">)
    | null;
} | null = null;

/**
 * The open thread took the sidebar from `from` into its own Space, the active one by now: it is
 * that Space's place, and `from` goes back to where it was left if the thread was recorded there.
 */
export function followSidebarPlace(
  router: Pick<AnyRouter, "state">,
  from: string | null,
  threadRef: ScopedThreadRef,
): void {
  if (!readInboxMode()) return;
  const { location } = router.state;
  if (lastRecorded?.spaceId === from && lastRecorded.href === location.href) {
    const { before } = lastRecorded;
    if (before !== null) {
      const { view, thread, inbox } = before;
      writeSidebarPlace(from, view, { thread, inbox });
    }
  }
  if (isInboxLocation(location)) recordSidebarPlace(router);
  else {
    writeSidebarPlace(readActiveSpaceViewKey(), "threads", { thread: scopedThreadKey(threadRef) });
  }
}

/** Whether the app shows, or is already opening, the plain chat of `ref`, with no ask over it. */
export const routeOpensThread = (
  router: Pick<AnyRouter, "state" | "buildLocation">,
  ref: ScopedThreadRef,
): boolean =>
  !isInboxLocation(router.state.location) &&
  router.state.location.pathname ===
    router.buildLocation({
      to: "/$environmentId/$threadId",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    }).pathname;

function writeSidebarPlace(spaceId: string | null, view: SidebarView, route: SidebarViewRoute) {
  const key = sidebarViewKey(spaceId);
  writeLocalStorageValue(
    VIEW_KEY,
    (current) => (current[key] === view ? current : { ...current, [key]: view }),
    NO_VIEWS,
    ViewsSchema,
  );
  writeLocalStorageValue(
    VIEW_ROUTES_KEY,
    (current) => ({ ...current, [key]: { ...current[key], ...route } }),
    NO_VIEW_ROUTES,
    ViewRoutesSchema,
  );
}

/**
 * Records a chat whose ask left the Inbox under it as Threads' place: the route still names the
 * ask, so the tracking took it for the Inbox's. `threadKey` is null for another Space's thread.
 */
export function rememberThreadsPlace(spaceId: string | null, threadKey: string | null): void {
  writeSidebarPlace(spaceId, "threads", threadKey === null ? {} : { thread: threadKey });
}

/** Remembers the row selected in `tab`'s list, or the ask open from it, for the active Space. */
export function rememberInboxFocus(tab: InboxListId, key: string, index: number): void {
  const space = sidebarViewKey(readActiveSpaceViewKey());
  writeLocalStorageValue(
    VIEW_ROUTES_KEY,
    (current) => {
      const focuses = current[space]?.focuses;
      const focus = focuses?.[tab];
      return focus?.key === key && focus.index === index
        ? current
        : {
            ...current,
            [space]: { ...current[space], focuses: { ...focuses, [tab]: { key, index } } },
          };
    },
    NO_VIEW_ROUTES,
    ViewRoutesSchema,
  );
}

// Where each Space's lists and open asks were scrolled, this session only, by Space then place.
const scrollTops = new Map<string, Map<string, number>>();
let pendingScroll: { readonly space: string; readonly place: string; readonly top: number } | null =
  null;

/** The scroll place of a tab's list, or of an open ask. */
export const inboxScrollPlace = (
  input: { readonly tab: InboxListId } | { readonly item: string },
) => ("item" in input ? `ask:${input.item}` : `list:${input.tab}`);

export function rememberInboxScroll(place: string, top: number): void {
  const space = sidebarViewKey(readActiveSpaceViewKey());
  const places = scrollTops.get(space) ?? new Map<string, number>();
  places.set(place, top);
  scrollTops.set(space, places);
}

/**
 * A Space switch, or Open Needs you back from another tab, returns to the Space's list or ask
 * (`place`) where it was last scrolled (takeInboxScroll).
 */
export function armInboxScroll(spaceId: string | null, place: string): void {
  const space = sidebarViewKey(spaceId);
  const top = scrollTops.get(space)?.get(place);
  pendingScroll = top === undefined ? null : { space, place, top };
}

/**
 * The scroll a Space switch saved for `place`, once, as the place first shows after it; null
 * for any other showing, which opens at the top.
 */
export function takeInboxScroll(place: string): number | null {
  const pending = pendingScroll;
  if (pending === null || pending.place !== place) return null;
  pendingScroll = null;
  return pending.space === sidebarViewKey(readActiveSpaceViewKey()) ? pending.top : null;
}

// The first row in sight of each list as it was last left: a row not drawn yet can be shorter than
// it was, so a scroll offset alone would come back to another one.
const rowsInSight = new Map<
  string,
  { readonly key: string; readonly index: number; readonly offset: number }
>();
const rowInSightKey = (spaceId: string | null, tab: InboxListId) =>
  JSON.stringify([sidebarViewKey(spaceId), tab]);

/** Remembers the row `tab`'s list is left at, for a return to its scroll (restoreInboxScroll). */
export function rememberInboxRowInSight(
  list: HTMLElement,
  spaceId: string | null,
  tab: InboxTab,
): void {
  const { top } = list.getBoundingClientRect();
  const rows = inboxRows(list);
  const index = rows.findIndex((row) => row.getBoundingClientRect().bottom > top);
  const key = rows[index]?.dataset.inboxKey;
  if (list.scrollTop === 0 || key === undefined) rowsInSight.delete(rowInSightKey(spaceId, tab));
  else {
    const offset = rows[index]!.getBoundingClientRect().top - top;
    rowsInSight.set(rowInSightKey(spaceId, tab), { key, index, offset });
  }
}

/** Scrolls `tab`'s list, opening, to `top`: with the row it was left at in the same place. */
export function restoreInboxScroll(
  list: HTMLElement,
  spaceId: string | null,
  tab: InboxTab,
  top: number,
): void {
  list.scrollTop = top;
  const left = rowsInSight.get(rowInSightKey(spaceId, tab));
  const row = inboxRows(list).find((entry) => entry.dataset.inboxKey === left?.key);
  if (left === undefined || row === undefined) return;
  list.scrollTop +=
    row.getBoundingClientRect().top - list.getBoundingClientRect().top - left.offset;
}

/**
 * The first of `tab`'s rows in sight as its list opens: where a Space
 * switch left it scrolled (takeInboxScroll), else enough above the selected row to show that last.
 */
export function inboxFirstRow(tab: InboxListId): number {
  const screen = Math.floor(window.innerHeight / INBOX_ROW_HEIGHT);
  const space = readActiveSpaceViewKey();
  const view = sidebarViewKey(space);
  const place = inboxScrollPlace({ tab });
  // A Space switch shows the list before the sidebar arms its scroll (armInboxScroll).
  const { spaceReturn } = useInboxUiStore.getState();
  const switched = spaceReturn?.waitingFor === null && sidebarViewKey(spaceReturn.spaceId) === view;
  const armed = pendingScroll?.space === view && pendingScroll.place === place;
  const top = armed ? pendingScroll?.top : switched ? scrollTops.get(view)?.get(place) : undefined;
  if (top !== undefined) {
    const left = rowsInSight.get(rowInSightKey(space, tab));
    return Math.max(0, (left?.index ?? Math.floor(top / INBOX_ROW_HEIGHT)) - 3);
  }
  return Math.max(0, (readSidebarViewRoute(space).focuses?.[tab]?.index ?? 0) - screen + 1);
}

/** Where each view of the Space was last left on this device. */
export function readSidebarViewRoute(spaceId: string | null): SidebarViewRoute {
  const { focus, ...route } =
    readLocalStorageValue(VIEW_ROUTES_KEY, NO_VIEW_ROUTES, ViewRoutesSchema)[
      sidebarViewKey(spaceId)
    ] ?? {};
  if (focus === undefined || route.focuses?.[focus.tab] !== undefined) return route;
  return {
    ...route,
    focuses: { ...route.focuses, [focus.tab]: { key: focus.key, index: focus.index } },
  };
}

const activeSpaceViewKey = (settings: ForkSettings): string | null =>
  settings.spacesEnabled
    ? resolveSpaces({
        spaces: settings.spaces,
        defaultSpaceId: settings.defaultSpaceId,
        activeSpaceId: settings.activeSpaceId,
      }).activeSpace.id
    : null;

/** The active Space's id (in the sidebar, its page's), its view's key; null while Spaces are off. */
export const useActiveSpaceViewKey = (): string | null => {
  const active = activeSpaceViewKey(useForkSettings());
  return useSidebarSpaceId() ?? active;
};

/** The sidebar's page shows a Space a swipe is bringing in, whose place isn't open yet. */
export const useSpacePeeked = (): boolean => {
  const active = activeSpaceViewKey(useForkSettings());
  return (useSidebarSpaceId() ?? active) !== active;
};

/** The active Space's id, read now, for a check outside React. */
export const readActiveSpaceViewKey = (): string | null => activeSpaceViewKey(readForkSettings());

/**
 * Inbox mode: Spaces and the Board are both on, so each Space has its Inbox and Threads, and the
 * Inbox stands in for Home and the Board in either: no Home or Board row, tab, page, key or launch,
 * and every way to them leads to the Inbox instead. Off, Home and the Board work as before.
 */
export const isInboxMode = (settings: Pick<ForkSettings, "spacesEnabled" | "boardEnabled">) =>
  settings.spacesEnabled && settings.boardEnabled;

export const useInboxMode = (): boolean => isInboxMode(useForkSettings());

export const readInboxMode = (): boolean => isInboxMode(readForkSettings());

/** The Split layout: an open ask shows in a panel beside its list, not in the list's place. */
const isInboxSplit = (
  settings: Pick<ForkSettings, "spacesEnabled" | "boardEnabled" | "inboxLayout">,
) => isInboxMode(settings) && settings.inboxLayout === "split";

export const useInboxSplit = (): boolean => isInboxSplit(useForkSettings());

/** The Split layout, read now, for a check outside React. */
export const readInboxSplit = (): boolean => isInboxSplit(readForkSettings());

/** The Board's own pages, Home included: the Board on, outside Inbox mode. */
export const isBoardPagesMode = (
  settings: Pick<ForkSettings, "spacesEnabled" | "boardEnabled">,
): boolean => settings.boardEnabled && !isInboxMode(settings);

export const useBoardPagesMode = (): boolean => isBoardPagesMode(useForkSettings());

export const readBoardPagesMode = (): boolean => isBoardPagesMode(readForkSettings());

/** Whether the route shows one of the Inbox's places (isInboxLocation), read now, in Inbox mode. */
export const readInboxShown = (router: Pick<AnyRouter, "state">): boolean =>
  readInboxMode() && isInboxLocation(router.state.location);

// ChatView's composer stack names the Inbox item its composer answers.
const INBOX_COMPOSER_ATTRIBUTE = "data-fork-inbox-route";

/** The Inbox item the app's chat composer answers now, or null when it writes a plain message. */
export function inboxComposerItem(): string | null {
  return (
    document
      .querySelector(`[${INBOX_COMPOSER_ATTRIBUTE}]`)
      ?.getAttribute(INBOX_COMPOSER_ATTRIBUTE) ?? null
  );
}

/** The route's Inbox item key, or null when no item is shown over the thread. */
export function useRouteInboxItem(): string | null {
  return useLocation({ select: (location) => location.search.inboxItem ?? null });
}

/**
 * The thread request view the route shows (its key), or null: a URL kept from before Inbox mode
 * went off is a plain chat. The bar, composer, header path and keys all go by this.
 */
export function useRouteInboxRequest(): string | null {
  const routeRequest = useLocation({ select: (location) => location.search.inboxRequest ?? null });
  return useInboxMode() ? routeRequest : null;
}

/**
 * Ends the "Sent to" bar once the app leaves the page the advance landed on, for any other page
 * or Space, so it never shows again; it first takes the page as the advance lands, and goes if
 * another page lands first.
 */
export function startSentNoticeTracking(router: AnyRouter): () => void {
  const check = (routeResolved: boolean) => {
    const notice = useInboxUiStore.getState().sentNotice;
    if (notice === null) return;
    const { href, search } = router.state.location;
    if (readActiveSpaceViewKey() !== notice.spaceId) {
      useInboxUiStore.setState({ sentNotice: null });
    } else if (notice.href === null) {
      if (search.inboxItem === notice.nextKey) {
        useInboxUiStore.setState({ sentNotice: { ...notice, href } });
      } else if (routeResolved) {
        useInboxUiStore.setState({ sentNotice: null });
      }
    } else if (href !== notice.href) {
      useInboxUiStore.setState({ sentNotice: null });
    }
  };
  const stopRoute = router.subscribe("onResolved", () => check(true));
  const stopSettings = subscribeForkSettings(() => check(false));
  return () => {
    stopRoute();
    stopSettings();
  };
}

export function toggleInboxConversation(itemKey: string): void {
  useInboxUiStore.setState((state) => ({
    expandedKey: state.expandedKey === itemKey ? null : itemKey,
  }));
}

const FILTER_KEY = "t3code:fork:inbox-filter";
const FilterSchema = Schema.Struct({
  domains: Schema.Array(Schema.String),
  labels: Schema.Array(Schema.String),
  // Picks saved before the desk picker have none.
  desk: Schema.optional(Schema.NullOr(Schema.String)),
});
const FiltersSchema = Schema.Record(Schema.String, FilterSchema);
const NO_FILTERS: Readonly<Record<string, typeof FilterSchema.Type>> = {};

/** A list's desk, domain and label picks for each Space, kept on this device. */
export function useInboxFilter(spaceId: string | null, list: "inbox" | "artifacts" = "inbox") {
  const [filters] = useLocalStorage(FILTER_KEY, NO_FILTERS, FiltersSchema);
  const key = `${sidebarViewKey(spaceId)}${list === "inbox" ? "" : `:${list}`}`;
  const saved = filters[key];
  const filter: InboxFilter =
    saved === undefined ? NO_INBOX_FILTER : { ...saved, desk: saved.desk ?? null };
  const setFilter = (next: InboxFilter) =>
    writeLocalStorageValue(
      FILTER_KEY,
      (current) => ({ ...current, [key]: next }),
      NO_FILTERS,
      FiltersSchema,
    );
  return [filter, setFilter] as const;
}

type ReadItem = Pick<BoardItem, "ask" | "summary" | "options" | "details" | "body" | "turns">;

/**
 * How an ask reads: its words, how many of the user's questions its bot has answered, and when its
 * bot last gave it back.
 */
export const inboxReadMark = (item: ReadItem): string => {
  const questions = askQuestionCount(item);
  return (
    boardAnswerFingerprint(item) + (questions === 0 ? "" : `#${questions}`) + askReturnMark(item)
  );
};

/** Whether the ask changed, or was never opened here, since it was last opened. */
export const isInboxAskUnread = (opened: InboxOpened, key: string, item: ReadItem) =>
  opened[key] !== inboxReadMark(item);

export function rememberInboxOpened(key: string, item: ReadItem): void {
  writeInboxOpened((current) => ({ ...current, [key]: inboxReadMark(item) }));
}

/** The container's Inbox rows that take focus; a row with nothing to open is skipped. */
function inboxRows(container: ParentNode): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>("[data-inbox-row]")].filter(
    (row) => !(row instanceof HTMLButtonElement && row.disabled),
  );
}

function focusInboxRow(row: HTMLElement | undefined): void {
  row?.focus();
  row?.scrollIntoView({ block: "nearest" });
}

/** Moves focus one Inbox row down or up the container's rows; false when it has none. */
export function moveInboxFocus(container: HTMLElement, step: 1 | -1): boolean {
  const rows = inboxRows(container);
  if (rows.length === 0) return false;
  const index = rows.findIndex((row) => row === document.activeElement);
  focusInboxRow(
    index < 0
      ? step === 1
        ? rows[0]
        : rows.at(-1)
      : rows[Math.min(rows.length - 1, Math.max(0, index + step))],
  );
  return true;
}

/**
 * Moves focus to the container's first or last Inbox row and shows it, without opening it; false
 * when it has none. The top is the list's own top, so its toolbar shows too.
 */
export function focusInboxEdge(container: HTMLElement, edge: "top" | "bottom"): boolean {
  const rows = inboxRows(container);
  const row = edge === "top" ? rows[0] : rows.at(-1);
  if (row === undefined) return false;
  row.focus({ preventScroll: true, focusVisible: true });
  if (edge === "top") container.scrollTop = 0;
  else row.scrollIntoView({ block: "nearest" });
  return true;
}

/** A list's search field (InboxSearchField). */
export const INBOX_SEARCH_INPUT = "[data-inbox-search-input]";

/** The Split layout's panel content, whichever of its tabs shows. */
export const INBOX_SPLIT_PANE = "[data-inbox-split]";
const HOLDS_KEYBOARD = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/** Remembers the list row taking focus as its tab's selection (rememberInboxFocus). */
export function rememberInboxRowFocus(list: HTMLElement, row: HTMLElement): void {
  const { inboxTab } = list.dataset;
  const tab = inboxTab === "artifacts" ? inboxTab : readInboxTab(inboxTab);
  const key = row.dataset.inboxKey;
  if (tab === undefined || key === undefined) return;
  rememberInboxFocus(tab, key, Math.max(0, inboxRows(list).indexOf(row)));
}

/**
 * Puts focus on the main Inbox list (`list`, else the shown one), so its keys work at once: the
 * row last selected in its tab, else the one now where that row sat (it closed or moved), else
 * its first. Leaves it where it is in a text field, a dialog or a menu. `keepScroll` leaves the
 * list where a Space switch scrolled it.
 */
export function focusInboxList(list?: HTMLElement | null, keepScroll = false): void {
  const node = list ?? document.querySelector<HTMLElement>(INBOX_LIST);
  const active = document.activeElement;
  if (!node || node.contains(active) || isEditableFocused(active)) return;
  if (active?.closest(HOLDS_KEYBOARD) || isContextMenuOpen()) return;
  const selected = selectedRowIn(node);
  // Marked as selected even after a click (a Space's dot), which focus-visible alone would skip.
  selected?.focus({ preventScroll: true, focusVisible: true });
  if (!keepScroll) selected?.scrollIntoView({ block: "nearest" });
}

function selectedRowIn(list: HTMLElement): HTMLElement | undefined {
  const rows = inboxRows(list);
  const tab = list.dataset.inboxTab;
  const focus =
    tab === undefined ? undefined : readSidebarViewRoute(readActiveSpaceViewKey()).focuses?.[tab];
  return focus === undefined
    ? rows[0]
    : (rows.find((row) => row.dataset.inboxKey === focus.key) ??
        rows[Math.min(focus.index, rows.length - 1)]);
}

/** The shown list's row that focusInboxList would take, or null. */
export function selectedInboxRow(): HTMLElement | null {
  const list = document.querySelector<HTMLElement>(INBOX_LIST);
  return list === null ? null : (selectedRowIn(list) ?? null);
}

/**
 * Moves focus from the Split layout's open ask back to its row, or near it once it is no longer
 * listed, leaving the ask open. False when focus is on the list already, or can't go there.
 */
export function focusOpenInboxRow(): boolean {
  const list = document.querySelector<HTMLElement>(INBOX_LIST);
  if (list === null || list.contains(document.activeElement)) return false;
  if (document.querySelector(INBOX_SPLIT_PANE)?.closest(HOLDS_KEYBOARD)) return false;
  if (useInboxUiStore.getState().splitMaximized) {
    // The list is hidden, and can't take focus, until the panel gives its room back.
    flushSync(() => useInboxUiStore.setState({ splitMaximized: false }));
  }
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const open = list.querySelector<HTMLElement>(OPEN_INBOX_ROW);
  if (open === null) focusInboxList(list);
  else {
    open.focus({ preventScroll: true, focusVisible: true });
    open.scrollIntoView({ block: "nearest" });
  }
  return list.contains(document.activeElement);
}
