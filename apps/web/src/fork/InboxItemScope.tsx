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
  const routeItem = useRouteInboxItem();
  const inboxShown = useForkInboxActive(useActiveSpaceViewKey());
  const itemKey = inboxShown ? routeItem : null;
  const inSpace = useInboxItemInSpace(itemKey);
  return (
    <ScopedInboxItemContext value={inSpace ? itemKey : null}>
      {props.children}
    </ScopedInboxItemContext>
  );
}

/** The Inbox item to show over the app's chat, or null (see ForkInboxItemScope). */
export const useScopedInboxItem = (): string | null => use(ScopedInboxItemContext);
