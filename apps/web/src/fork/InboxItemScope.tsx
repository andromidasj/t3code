import { Navigate, useLocation, useNavigate } from "@tanstack/react-router";
import { createContext, use, useEffect, type ReactNode } from "react";

import { boardAskState } from "./board.logic";
import { useAnsweredBoardData } from "./boardSentAnswers";
import { inboxTabItems } from "./inbox.logic";
import {
  INBOX_PATH,
  inboxTabSearch,
  useFrontDesk,
  useInboxMode,
  useInboxSplit,
  useRouteInboxItem,
  useRouteInboxRequest,
  useRouteInboxTab,
} from "./inboxView";
import { useInboxItemInSpace, useInboxModel } from "./useInbox";

const ScopedInboxItemContext = createContext<string | null>(null);

/**
 * Hands the app's chat the route's `inboxItem` in Inbox mode while the active Space's Inbox lists
 * the item. Sits above the chat, so the Space's scoping never re-renders it. The Split layout
 * shows an ask beside its list, so a route to one over its thread goes there.
 */
export function ForkInboxItemScope(props: { readonly children: ReactNode }) {
  const routeItem = useRouteInboxItem();
  const scoped = useInboxItemScope(routeItem);
  const inboxMode = useInboxMode();
  const split = useInboxSplit();
  // Front desk keeps an ask that closes, with what was typed for it, until the user leaves it.
  const frontDesk = useFrontDesk();
  const tab = useRouteInboxTab();
  const routeRequest = useRouteInboxRequest();
  if (split && (scoped !== null || routeRequest !== null)) {
    return (
      <Navigate
        to={INBOX_PATH}
        search={
          scoped !== null
            ? { ...inboxTabSearch(tab), inboxItem: scoped }
            : { inboxRequest: routeRequest ?? undefined }
        }
        replace
      />
    );
  }
  return (
    <ScopedInboxItemContext value={scoped}>
      {props.children}
      {inboxMode && !frontDesk && routeItem !== null && scoped === null ? (
        <InboxZeroWhenAskLeaves itemKey={routeItem} />
      ) : null}
    </ScopedInboxItemContext>
  );
}

/**
 * A Needs you ask that leaves the Board while it was the last there goes to Needs you's empty
 * list (inbox zero), once its own Board says so (boardAskState); a missing or failed read keeps
 * its route. Elsewhere, as on Running, its chat stays as a plain one.
 */
function InboxZeroWhenAskLeaves(props: { readonly itemKey: string }) {
  const tab = useRouteInboxTab();
  const board = useAnsweredBoardData(true);
  const model = useInboxModel(true);
  const navigate = useNavigate();
  const left =
    tab === "needs" &&
    boardAskState(board, props.itemKey) === "gone" &&
    inboxTabItems(model, tab).length === 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the Board closing the open ask happens outside the app; Needs you's empty list takes its place
  useEffect(() => {
    if (left) void navigate({ to: INBOX_PATH, search: inboxTabSearch("needs"), replace: true });
  }, [left, navigate]);
  return null;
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
 * Whether the Inbox owns the route, in Inbox mode: its list in the main panel, an ask whose card
 * shows (or is loading) over a thread, or a thread's request Needs you opened. A thread whose ask the Space doesn't list, or that left the
 * Board, is a plain chat: the sidebar, thread keys and the view switch are Threads'.
 */
export function useInboxShown(): boolean {
  const inboxMode = useInboxMode();
  const onInboxPage = useLocation({ select: (location) => location.pathname === INBOX_PATH });
  const askShown = useInboxItemScope(useRouteInboxItem()) !== null;
  const requestShown = useRouteInboxRequest() !== null;
  return inboxMode && (onInboxPage || askShown || requestShown);
}
