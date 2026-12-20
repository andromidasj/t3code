import { create } from "zustand";

interface InboxUiState {
  /** The item whose full conversation shows above its card; any other item opens collapsed. */
  readonly expandedKey: string | null;
  /** The row the main list focuses when it next shows: the last one focused there, or the ask
   * Escape came back from. */
  readonly focusKey: string | null;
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

/** Session state: what the Inbox has unfolded, and where the list's focus returns. */
export const useInboxUiStore = create<InboxUiState>(() => ({
  expandedKey: null,
  focusKey: null,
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
