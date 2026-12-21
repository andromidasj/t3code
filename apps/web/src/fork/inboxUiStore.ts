import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";

import type { InboxTab } from "./inbox.logic";

interface InboxUiState {
  /** The item whose full conversation shows above its card; any other item opens collapsed. */
  readonly expandedKey: string | null;
  /** The Space a switch just showed, whose Inbox place its sidebar opens (InboxSections), and the
   * remembered ask it waits on while that ask's Board hasn't said whether it still lists it; also
   * set by Open Needs you, which waits the same way but keeps the scroll (`spaceSwitch` false). */
  readonly spaceReturn: {
    readonly spaceId: string;
    readonly waitingFor: { readonly tab: InboxTab; readonly key: string } | null;
    readonly spaceSwitch?: boolean;
  } | null;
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
}

/** Session state: what the Inbox has unfolded, and the Space whose Inbox place reopens. */
export const useInboxUiStore = create<InboxUiState>(() => ({
  expandedKey: null,
  spaceReturn: null,
  panelLink: null,
  sentNotice: null,
}));

/**
 * A new Board answer or move from this Mac, from any view: the "Sent to" bar names an earlier
 * one, so it goes. Called before the advance that may raise this answer's own bar.
 */
export function retireSentNotice(): void {
  if (useInboxUiStore.getState().sentNotice !== null) {
    useInboxUiStore.setState({ sentNotice: null });
  }
}
