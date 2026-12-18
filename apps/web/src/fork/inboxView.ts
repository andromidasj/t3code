import { useLocation } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { create } from "zustand";

import { useLocalStorage, writeLocalStorageValue } from "~/hooks/useLocalStorage";

import { useForkSettings } from "./forkSettings";
import { resolveSpaces } from "./spaces.logic";

export type SidebarView = "inbox" | "threads";

/** The thread route's search: the Inbox item shown over the thread, by its item key. */
export interface InboxSearch {
  readonly inboxItem?: string | undefined;
}

export function inboxSearchFromUrl(search: Record<string, unknown>): InboxSearch {
  const key = search.inboxItem;
  return typeof key === "string" && key.length > 0 && key.length <= 400 ? { inboxItem: key } : {};
}

const VIEW_KEY = "t3code:fork:sidebar-view";
const ViewsSchema = Schema.Record(Schema.String, Schema.Literals(["inbox", "threads"]));
const NO_VIEWS: Readonly<Record<string, SidebarView>> = {};

/** The key a view is kept under: the shown Space, or one key while Spaces are off. */
const sidebarViewKey = (spaceId: string | null) => spaceId ?? "";

/** Inbox or Threads for each Space, kept on this device. Threads until the user switches. */
export function useSidebarView(spaceId: string | null) {
  const [views] = useLocalStorage(VIEW_KEY, NO_VIEWS, ViewsSchema);
  const key = sidebarViewKey(spaceId);
  const view: SidebarView = views[key] ?? "threads";
  const setView = (next: SidebarView) =>
    writeLocalStorageValue(
      VIEW_KEY,
      (current) => ({ ...current, [key]: next }),
      NO_VIEWS,
      ViewsSchema,
    );
  return [view, setView] as const;
}

/** The active Space's id, the key its sidebar view is kept under; null while Spaces are off. */
export function useActiveSpaceViewKey(): string | null {
  const settings = useForkSettings();
  if (!settings.spacesEnabled) return null;
  return resolveSpaces({
    spaces: settings.spaces,
    defaultSpaceId: settings.defaultSpaceId,
    activeSpaceId: settings.activeSpaceId,
  }).activeSpace.id;
}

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
  readonly laterOpen: boolean;
}

/** Session state: what the Inbox has unfolded. */
export const useInboxUiStore = create<InboxUiState>(() => ({
  expandedKey: null,
  laterOpen: false,
}));

export function toggleInboxConversation(itemKey: string): void {
  useInboxUiStore.setState((state) => ({
    expandedKey: state.expandedKey === itemKey ? null : itemKey,
  }));
}

/** Where the Inbox list keeps its rows, for keys that send focus back to it. */
export const INBOX_LIST_ATTRIBUTE = "data-fork-inbox-list";

/** Focuses the open row in the Inbox list, else its first row; false when the list isn't shown. */
export function focusInboxList(): boolean {
  const list = document.querySelector<HTMLElement>(`[${INBOX_LIST_ATTRIBUTE}]`);
  if (list === null) return false;
  const row =
    list.querySelector<HTMLElement>('[data-inbox-row][aria-current="page"]') ??
    list.querySelector<HTMLElement>("[data-inbox-row]");
  (row ?? list).focus();
  return true;
}
