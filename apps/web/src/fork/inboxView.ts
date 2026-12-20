import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useLocation, type AnyRouter } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { create } from "zustand";

import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";

import { isContextMenuOpen } from "~/contextMenuFallback";
import { isEditableFocused } from "~/lib/editableFocus";
import { resolveThreadRouteRef } from "~/threadRoutes";

import { boardAnswerFingerprint } from "./boardSentAnswers";
import type { BoardItem } from "./boardData";
import {
  readForkSettings,
  subscribeForkSettings,
  useForkSettings,
  type ForkSettings,
} from "./forkSettings";
import { NO_INBOX_FILTER, readInboxTab, type InboxFilter, type InboxTab } from "./inbox.logic";
import { resolveSpaces } from "./spaces.logic";

export type SidebarView = "inbox" | "threads";

/** The main panel's Inbox list. */
export const INBOX_PATH = "/inbox";

/** The Inbox tab a page or an open ask belongs to; Needs you when unset. */
export interface InboxTabSearch {
  readonly inboxTab?: InboxTab | undefined;
}

/** The thread route's search: the Inbox ask shown over the thread, by its item key. */
export interface InboxSearch extends InboxTabSearch {
  readonly inboxItem?: string | undefined;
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
  return key === null ? {} : { inboxItem: key, ...inboxTabSearchFromUrl(search) };
}

/**
 * The Inbox page's search: its tab, the ask its main panel shows (one whose answers start a new
 * thread), or `inboxFind`, an ask to look up and open wherever the Inbox lists it.
 */
export interface InboxPageSearch extends InboxSearch {
  readonly inboxFind?: string | undefined;
  /** The machine an `inboxFind` link was written on, whose desk it means (see BoardAskRef). */
  readonly inboxFindIn?: string | undefined;
}

export function inboxPageSearchFromUrl(search: Record<string, unknown>): InboxPageSearch {
  const item = askKeyFromUrl(search.inboxItem);
  const find = askKeyFromUrl(search.inboxFind);
  const findIn = find === null ? null : askKeyFromUrl(search.inboxFindIn);
  return {
    ...inboxTabSearchFromUrl(search),
    ...(item === null ? {} : { inboxItem: item }),
    ...(find === null ? {} : { inboxFind: find }),
    ...(findIn === null ? {} : { inboxFindIn: findIn }),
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
  readonly search: { readonly inboxItem?: unknown };
}): boolean => location.pathname === INBOX_PATH || typeof location.search.inboxItem === "string";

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

const VIEW_ROUTES_KEY = "t3code:fork:sidebar-view-routes";
const ViewRouteSchema = Schema.Struct({
  /** The thread Threads showed, as a scoped thread key; null when it showed none. */
  thread: Schema.optional(Schema.NullOr(Schema.String)),
  /** The Inbox's tab and the ask it had open. */
  inbox: Schema.optional(Schema.Struct({ tab: Schema.String, item: Schema.NullOr(Schema.String) })),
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
    const item = typeof search.inboxItem === "string" ? search.inboxItem : null;
    return { view: "inbox", route: { inbox: { tab, item } } };
  }
  const ref = resolveThreadRouteRef(router.state.matches.at(-1)?.params ?? {});
  if (ref !== null) return { view: "threads", route: { thread: scopedThreadKey(ref) } };
  return pathname.startsWith("/draft/") ? { view: "threads", route: { thread: null } } : null;
}

/**
 * Keeps, for the active Space, the section the route shows and where in it: Threads' thread, the
 * Inbox's tab and ask. The Inbox | Threads switch comes back to them, and "/" to the section.
 */
export function startSidebarViewTracking(router: AnyRouter): () => void {
  const record = () => {
    if (!readInboxMode()) return;
    const place = routePlace(router);
    if (place === null) return;
    const key = sidebarViewKey(activeSpaceViewKey(readForkSettings()));
    writeLocalStorageValue(
      VIEW_KEY,
      (current) => (current[key] === place.view ? current : { ...current, [key]: place.view }),
      NO_VIEWS,
      ViewsSchema,
    );
    writeLocalStorageValue(
      VIEW_ROUTES_KEY,
      (current) => ({ ...current, [key]: { ...current[key], ...place.route } }),
      NO_VIEW_ROUTES,
      ViewRoutesSchema,
    );
  };
  record();
  return router.subscribe("onResolved", record);
}

/** Where each view of the Space was last left on this device. */
export function readSidebarViewRoute(spaceId: string | null): SidebarViewRoute {
  return (
    readLocalStorageValue(VIEW_ROUTES_KEY, NO_VIEW_ROUTES, ViewRoutesSchema)[
      sidebarViewKey(spaceId)
    ] ?? {}
  );
}

const activeSpaceViewKey = (settings: ForkSettings): string | null =>
  settings.spacesEnabled
    ? resolveSpaces({
        spaces: settings.spaces,
        defaultSpaceId: settings.defaultSpaceId,
        activeSpaceId: settings.activeSpaceId,
      }).activeSpace.id
    : null;

/** The active Space's id, the key its sidebar view is kept under; null while Spaces are off. */
export const useActiveSpaceViewKey = (): string | null => activeSpaceViewKey(useForkSettings());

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

const readInboxMode = (): boolean => isInboxMode(readForkSettings());

/** The Board's own pages, Home included: the Board on, outside Inbox mode. */
export const isBoardPagesMode = (
  settings: Pick<ForkSettings, "spacesEnabled" | "boardEnabled">,
): boolean => settings.boardEnabled && !isInboxMode(settings);

export const useBoardPagesMode = (): boolean => isBoardPagesMode(useForkSettings());

export const readBoardPagesMode = (): boolean => isBoardPagesMode(readForkSettings());

/** Whether the route shows one of the Inbox's places (isInboxLocation), in Inbox mode. */
export function useInboxShown(): boolean {
  const inboxMode = useInboxMode();
  const onInboxPlace = useLocation({ select: isInboxLocation });
  return inboxMode && onInboxPlace;
}

/** useInboxShown, read now, for a handler outside React. */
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

interface InboxUiState {
  /** The item whose full conversation shows above its card; any other item opens collapsed. */
  readonly expandedKey: string | null;
  /** The row the main list focuses when it next shows: the last one focused there, or the ask
   * Escape came back from. */
  readonly focusKey: string | null;
  /** The ask just answered from the item view, whose "Sent to" bar shows above the ask it advanced
   * to, in the Space it was answered in, until it times out or the app leaves that page. */
  readonly sentNotice: {
    readonly answeredKey: string;
    readonly nextKey: string;
    readonly spaceId: string | null;
    /** The page it shows on, once the advance lands there; null until then. */
    readonly href: string | null;
  } | null;
}

/** Session state: what the Inbox has unfolded, and where the list's focus returns. */
export const useInboxUiStore = create<InboxUiState>(() => ({
  expandedKey: null,
  focusKey: null,
  sentNotice: null,
}));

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

/** The Inbox's desk, domain and label picks for each Space, kept on this device. */
export function useInboxFilter(spaceId: string | null) {
  const [filters] = useLocalStorage(FILTER_KEY, NO_FILTERS, FiltersSchema);
  const key = sidebarViewKey(spaceId);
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

const OPENED_KEY = "t3code:fork:inbox-opened";
const OpenedSchema = Schema.Record(Schema.String, Schema.String);
const NOTHING_OPENED: Readonly<Record<string, string>> = {};

/** Each ask as it read when last opened on this device, by its fingerprint. */
export function useInboxOpened(): Readonly<Record<string, string>> {
  return useLocalStorage(OPENED_KEY, NOTHING_OPENED, OpenedSchema)[0];
}

/** Whether the ask changed, or was never opened here, since it was last opened. */
export const isInboxAskUnread = (
  opened: Readonly<Record<string, string>>,
  key: string,
  item: Pick<BoardItem, "ask" | "summary" | "options">,
) => opened[key] !== boardAnswerFingerprint(item);

export function rememberInboxOpened(
  key: string,
  item: Pick<BoardItem, "ask" | "summary" | "options">,
): void {
  writeLocalStorageValue(
    OPENED_KEY,
    (current) => ({ ...current, [key]: boardAnswerFingerprint(item) }),
    NOTHING_OPENED,
    OpenedSchema,
  );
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

const LIST_SELECTOR = "[data-inbox-list]";
const HOLDS_KEYBOARD = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/**
 * Puts focus on the main Inbox list (`list`, else the shown one): its last focused row, else its
 * first, so its keys work at once. Leaves it where it is in a text field, a dialog or a menu.
 */
export function focusInboxList(list?: HTMLElement | null): void {
  const node = list ?? document.querySelector<HTMLElement>(LIST_SELECTOR);
  const active = document.activeElement;
  if (!node || node.contains(active) || isEditableFocused(active)) return;
  if (active?.closest(HOLDS_KEYBOARD) || isContextMenuOpen()) return;
  const rows = inboxRows(node);
  const { focusKey } = useInboxUiStore.getState();
  focusInboxRow(rows.find((row) => row.dataset.inboxKey === focusKey) ?? rows[0]);
}
