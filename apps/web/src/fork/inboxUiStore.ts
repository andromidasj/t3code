import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";

import type { InboxTab } from "./inbox.logic";

interface InboxUiState {
  /** The item whose full conversation shows above its card; any other item opens collapsed. */
  readonly expandedKey: string | null;
  /** The Space a switch just showed, whose Inbox place its sidebar opens (InboxSections), and the
   * remembered ask it waits on while that ask's Board hasn't said whether it still lists it; also
   * set by Open Needs you, which waits the same way but keeps the scroll (`keepScroll`). */
  readonly spaceReturn: {
    readonly spaceId: string;
    readonly waitingFor: { readonly tab: InboxTab; readonly key: string } | null;
    readonly keepScroll?: true;
  } | null;
  /** The thread a Space switch is opening. Until it lands the Inbox page still shows, already in
   * the new Space, and must open nothing of its own there: that would take the thread's place. */
  readonly threadReturn: { readonly threadKey: string } | null;
  /** The link an ask opened in the right panel of `hostRef` (its thread's, else the Inbox
   * page's), which stays open beside the next ask the Space shows (useInboxPanelLink). */
  readonly panelLink: {
    readonly spaceId: string | null;
    readonly hostRef: ScopedThreadRef;
    readonly surfaceId: string;
  } | null;
  /** The ask just answered from the item view, whose "Sent to" bar shows above the ask it advanced
   * to, in the Space it was answered in, until it times out, the app leaves that page, or a newer
   * answer or move goes out (retireSentNotice). */
  readonly sentNotice: {
    readonly answeredKey: string;
    readonly nextKey: string;
    readonly spaceId: string | null;
    /** The page it shows on, once the advance lands there; null until then. */
    readonly href: string | null;
  } | null;
  /** The Split layout's panel covers the list, from ask to ask until it is given back. */
  readonly splitMaximized: boolean;
  /** Counts the opens in the Split layout, so opening the ask already open shows it, over a link
   * of its own. */
  readonly splitOpens: number;
  /** What the Split layout last had open, on which Space's tab, for its closed panel's toggle. */
  readonly splitLast: { readonly place: string; readonly key: string } | null;
  /** Each list's open search and its query, by Space and tab (inboxSearchKey), for the session. */
  readonly searches: Readonly<Record<string, string>>;
}

/** Session state: what the Inbox has unfolded, and the Space whose Inbox place reopens. */
export const useInboxUiStore = create<InboxUiState>(() => ({
  expandedKey: null,
  spaceReturn: null,
  threadReturn: null,
  panelLink: null,
  sentNotice: null,
  splitMaximized: false,
  splitOpens: 0,
  splitLast: null,
  searches: {},
}));

/** What the Split layout's route names is opened now, even where it was open already. */
export const countSplitOpen = (): void =>
  useInboxUiStore.setState((state) => ({ splitOpens: state.splitOpens + 1 }));

/** A list the Inbox's row, search and keys serve: one of its tabs, or the Artifacts page's. */
export type InboxListId = InboxTab | "artifacts";

/** Where a list's search is kept: per Space (its view key) and per tab. */
export const inboxSearchKey = (spaceKey: string | null, tab: InboxListId) =>
  `${spaceKey ?? ""}:${tab}`;

/** Opens a list's search with `query`, or closes and clears it (null). */
export function setInboxSearch(key: string, query: string | null): void {
  useInboxUiStore.setState((state) => {
    const searches = { ...state.searches };
    if (query === null) delete searches[key];
    else searches[key] = query;
    return { searches };
  });
}

/**
 * A new Board answer or move from this Mac, from any view: the "Sent to" bar names an earlier
 * one, so it goes. Called before the advance that may raise this answer's own bar.
 */
export function retireSentNotice(): void {
  if (useInboxUiStore.getState().sentNotice !== null) {
    useInboxUiStore.setState({ sentNotice: null });
  }
}
