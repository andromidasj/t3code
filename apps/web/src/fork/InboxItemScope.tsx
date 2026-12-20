import { useLocation } from "@tanstack/react-router";
import { createContext, use, type ReactNode } from "react";

import { INBOX_PATH, useInboxMode, useRouteInboxItem } from "./inboxView";
import { useInboxItemInSpace } from "./useInbox";

const ScopedInboxItemContext = createContext<string | null>(null);

/**
 * Hands the app's chat the route's `inboxItem` in Inbox mode while the active Space's Inbox lists
 * the item. Sits above the chat, so the Space's scoping never re-renders it.
 */
export function ForkInboxItemScope(props: { readonly children: ReactNode }) {
  return (
    <ScopedInboxItemContext value={useInboxItemScope(useRouteInboxItem())}>
      {props.children}
    </ScopedInboxItemContext>
  );
}

/**
 * The ask a way in names, in Inbox mode while the active Space's Inbox lists it; else null, so
 * nothing answers it from another Space. The card over a thread and the card in the Inbox's main
 * panel both take their ask through this.
 */
export function useInboxItemScope(itemKey: string | null): string | null {
  const shownKey = useInboxMode() ? itemKey : null;
  return useInboxItemInSpace(shownKey) ? shownKey : null;
}

/** The Inbox item to show over the app's chat, or null (see ForkInboxItemScope). */
export const useScopedInboxItem = (): string | null => use(ScopedInboxItemContext);

/**
 * Whether the Inbox owns the route, in Inbox mode: its list in the main panel, or an ask whose card
 * shows (or is loading) over a thread. A thread whose ask the Space doesn't list, or that left the
 * Board, is a plain chat: the sidebar, thread keys and the view switch are Threads'.
 */
export function useInboxShown(): boolean {
  const inboxMode = useInboxMode();
  const onInboxPage = useLocation({ select: (location) => location.pathname === INBOX_PATH });
  const askShown = useInboxItemScope(useRouteInboxItem()) !== null;
  return inboxMode && (onInboxPage || askShown);
}
