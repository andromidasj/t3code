import { createContext, use, type ReactNode } from "react";

import { useForkInboxActive } from "./InboxSidebar";
import { useActiveSpaceViewKey, useRouteInboxItem } from "./inboxView";
import { useInboxItemInSpace } from "./useInbox";

const ScopedInboxItemContext = createContext<string | null>(null);

/**
 * Hands the app's chat the route's `inboxItem` while the active Space's sidebar shows its Inbox
 * and lists the item. Sits above the chat, so the Space's scoping never re-renders it.
 */
export function ForkInboxItemScope(props: { readonly children: ReactNode }) {
  return (
    <ScopedInboxItemContext value={useInboxItemScope(useRouteInboxItem())}>
      {props.children}
    </ScopedInboxItemContext>
  );
}

/**
 * The ask a way in names, while the active Space shows its Inbox and lists it; else null, so
 * nothing answers it from another Space or from Threads. The card over a thread and the card in
 * the Inbox's main panel both take their ask through this.
 */
export function useInboxItemScope(itemKey: string | null): string | null {
  const inboxShown = useForkInboxActive(useActiveSpaceViewKey());
  const shownKey = inboxShown ? itemKey : null;
  return useInboxItemInSpace(shownKey) ? shownKey : null;
}

/** The Inbox item to show over the app's chat, or null (see ForkInboxItemScope). */
export const useScopedInboxItem = (): string | null => use(ScopedInboxItemContext);
