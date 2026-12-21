import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { AlarmClockIcon, BotIcon, FilterIcon, InboxIcon } from "lucide-react";
import { useEffect } from "react";

import { useSidebar } from "~/components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { readThreadShell } from "~/state/entities";

import { InboxCountChip, inboxCountLabel } from "./InboxCountChip";
import { useForkSettings } from "./forkSettings";
import {
  inboxTabCount,
  inboxTabItems,
  INBOX_TABS,
  isInboxFilterActive,
  readInboxTab,
  type InboxFilter,
  type InboxModel,
  type InboxTab,
} from "./inbox.logic";
import {
  inboxAriaKeyShortcut,
  inboxShortcutLabel,
  matchesInboxShortcut,
} from "./inboxShortcuts.logic";
import { inboxKeyActs, inboxPendingQuestionShown } from "./inboxKeys";
import {
  focusInboxList,
  INBOX_PATH,
  inboxTabSearch,
  readSidebarViewRoute,
  useActiveSpaceViewKey,
  useInboxMode,
  useLastSidebarView,
  useRouteInboxItem,
  useRouteInboxTab,
  type SidebarView,
} from "./inboxView";
import type { SpaceScope } from "./spacesView.logic";
import { useInboxShown } from "./InboxItemScope";
import { useInbox, useOpenInboxItem } from "./useInbox";

export function useInboxTabLabels(): Readonly<Record<InboxTab, string>> {
  const gt = useGT();
  return {
    needs: gt({ context: "inbox tab of asks waiting on the user" })`Needs you`,
    running: gt({ context: "inbox list of answered asks a bot is acting on" })`Running`,
    closed: gt({ context: "inbox list of asks closed in the last 7 days" })`Recently closed`,
    snoozed: gt({ context: "inbox tab of asks that come back later" })`Snoozed`,
  };
}

/** A thread's title, or Untitled thread for one without. */
export function inboxThreadTitle(title: string, gt: ReturnType<typeof useGT>): string {
  return title.trim() === "" ? gt`Untitled thread` : title;
}

export function Age(props: { at: string }) {
  const relative = useRelativeTimeState(props.at);
  return relative.status === "relative" ? <>{relative.label}</> : null;
}

/** Whether "/" lands on the shown Space's Inbox: the section it last showed. */
export function useForkInboxHome(): boolean {
  const inboxMode = useInboxMode();
  const view = useLastSidebarView(useActiveSpaceViewKey());
  return inboxMode && view === "inbox";
}

/**
 * The Inbox | Threads switch for the shown Space: each comes back where it was left
 * (SidebarViewRoute), the Inbox's tab or listed ask, Threads' thread while it exists in the Space.
 * Else Threads shows an open ask's thread as a plain chat, or from the list starts the Space's new
 * thread.
 */
function useSidebarSection(
  spaceId: string | null,
  model: InboxModel,
  space: SpaceScope | null,
  onNewThread: () => void,
) {
  const shown = useInboxShown();
  const routeItem = useRouteInboxItem();
  const onInboxPage = useLocation({ select: (location) => location.pathname === INBOX_PATH });
  const navigate = useNavigate();
  const openItem = useOpenInboxItem();
  const choose = useStableCallback((next: SidebarView) => {
    if ((next === "inbox") === shown) return;
    const left = readSidebarViewRoute(spaceId);
    if (next === "inbox") {
      const tab = readInboxTab(left.inbox?.tab) ?? "needs";
      const ask = inboxTabItems(model, tab).find((entry) => entry.key === left.inbox?.item);
      if (ask !== undefined) {
        void openItem(ask.row, { tab });
        return;
      }
      void navigate({ to: INBOX_PATH, search: inboxTabSearch(tab) });
      return;
    }
    // Another Space's thread would take the sidebar along to that Space.
    const threadRef =
      left.thread && (space === null || space.threadKeys.has(left.thread))
        ? parseScopedThreadKey(left.thread)
        : null;
    const thread = threadRef === null ? null : readThreadShell(threadRef);
    if (threadRef !== null && thread && !thread.deletedAt && !thread.archivedAt) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: threadRef.environmentId, threadId: threadRef.threadId },
      });
      return;
    }
    // The app's own new thread could pick another Space's project; the Space's new thread can't.
    if (onInboxPage || routeItem === null) {
      onNewThread();
      return;
    }
    void navigate({
      to: ".",
      search: (previous) => ({ ...previous, inboxItem: undefined, inboxTab: undefined }),
      replace: true,
    });
  });
  return { shown, choose };
}

/**
 * Inbox mode's sidebar under the Space's header, one flat list always shown: the Inbox's places
 * with their counts (the main panel's lists), a divider, then the Threads label over the list
 * below. Owns Open Needs you's key: the Space's last Inbox place, and from the Inbox back to its
 * last thread.
 */
export function InboxSections(props: {
  readonly spaceId: string | null;
  /** While search lists threads, the sections step aside; the key still switches. */
  readonly hidden: boolean;
  /** The sidebar's new thread, in the Space's own project: Threads' place with none to return to. */
  readonly onNewThread: () => void;
}) {
  const { inboxShortcuts } = useForkSettings();
  const inboxMode = useInboxMode();
  const router = useRouter();
  const { all, model, filter, space } = useInbox(inboxMode);
  const { shown, choose } = useSidebarSection(props.spaceId, model, space, props.onNewThread);
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat) return;
    if (!matchesInboxShortcut(event, inboxShortcuts, "openInbox", navigator.platform)) return;
    const scope = { router, pendingQuestion: inboxPendingQuestionShown() };
    if (!inboxKeyActs(event, "openInbox", inboxShortcuts, scope)) return;
    event.preventDefault();
    choose(shown ? "threads" : "inbox");
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the window's Open Needs you key, which goes back to the thread from the Inbox, while Inbox mode is on
  useEffect(() => {
    if (!inboxMode) return;
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inboxMode, onKeyDown]);
  if (!inboxMode || props.hidden) return null;
  return (
    <div data-fork-space-slide className="flex flex-col gap-px px-1 pt-1 not-pointer-fine:pt-4">
      <InboxSectionRows all={all} model={model} filter={filter} />
      <div role="separator" className="mx-2 my-1 border-sidebar-border border-t" />
      <h2 className="px-2 pt-1.5 pb-1 font-medium text-2xs text-sidebar-muted-foreground uppercase tracking-wide">
        <T context="sidebar section that lists threads">Threads</T>
      </h2>
    </div>
  );
}

const SECTION_ROW_CLASS =
  "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md text-left outline-none transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:bg-sidebar-row-hover focus-visible:text-sidebar-foreground";

const PLACE_ICONS: Readonly<Record<SidebarTab, React.ReactNode>> = {
  needs: <InboxIcon aria-hidden className="size-4 shrink-0" />,
  running: <BotIcon aria-hidden className="size-4 shrink-0" />,
  snoozed: <AlarmClockIcon aria-hidden className="size-4 shrink-0" />,
};

/**
 * The Inbox's places, each with its count (as "n of m" while the main list's picks narrow it):
 * Needs you, amber while it holds any, Running, with a green dot while it does, and Snoozed. They
 * open the main panel's list.
 */
function InboxSectionRows(props: {
  readonly all: InboxModel;
  readonly model: InboxModel;
  readonly filter: InboxFilter;
}) {
  const gt = useGT();
  const { all, model, filter } = props;
  const filtered = isInboxFilterActive(filter);
  const tab = useRouteInboxTab();
  const shown = useInboxShown();
  const navigate = useNavigate();
  const labels = useInboxTabLabels();
  const { isMobile, setOpenMobile } = useSidebar();
  const onInboxPage = useLocation({ select: (location) => location.pathname === INBOX_PATH });
  const { inboxShortcuts } = useForkSettings();
  const openInboxLabel = inboxShortcutLabel(inboxShortcuts, "openInbox", navigator.platform);
  const openInboxAria = inboxAriaKeyShortcut(inboxShortcuts, "openInbox", navigator.platform);
  const openTab = async (next: InboxTab) => {
    if (isMobile) setOpenMobile(false);
    const listShown = onInboxPage && tab === next;
    await navigate({ to: INBOX_PATH, search: inboxTabSearch(next) });
    // The list's own focus runs as it opens on a tab, once its asks are read; a link to the tab
    // it already shows needs this.
    if (listShown) focusInboxList();
  };
  return (
    <nav aria-label={gt`Inbox sections`}>
      <ul className="flex flex-col gap-px">
        {SIDEBAR_TABS.map((id) => {
          const count = inboxTabCount(model, id);
          const total = filtered ? inboxTabCount(all, id) : count;
          const active = shown && tab === id;
          // Needs you names Open Needs you's key, which opens the Space's last Inbox place.
          const keyLabel = id === "needs" ? openInboxLabel : null;
          const rowProps = {
            type: "button",
            "aria-current": active ? "page" : undefined,
            "aria-keyshortcuts": keyLabel === null ? undefined : openInboxAria,
            onClick: () => void openTab(id),
            className: cn(
              SECTION_ROW_CLASS,
              "h-8 px-2 text-sm",
              active
                ? "bg-sidebar-row-selected font-medium text-sidebar-foreground focus-visible:bg-sidebar-row-active"
                : "text-sidebar-muted-foreground",
            ),
          } as const;
          const content = (
            <>
              {PLACE_ICONS[id]}
              <span className="min-w-0 flex-1 truncate">{labels[id]}</span>
              {id === "running" && count > 0 ? (
                <span
                  aria-hidden
                  data-inbox-running-dot
                  className="size-1.5 shrink-0 rounded-full bg-success"
                />
              ) : null}
              {total === 0 ? null : (
                <InboxCountChip
                  count={count}
                  onAccent={active}
                  tone={id === "needs" && count > 0 ? "warning" : undefined}
                >
                  {filtered ? <InboxCountOf count={count} total={total} /> : undefined}
                </InboxCountChip>
              )}
            </>
          );
          return (
            <li key={id}>
              {keyLabel === null ? (
                <button {...rowProps}>{content}</button>
              ) : (
                <Tooltip>
                  <TooltipTrigger render={<button {...rowProps} />}>{content}</TooltipTrigger>
                  <TooltipPopup side="right">{`${labels[id]} · ${keyLabel}`}</TooltipPopup>
                </Tooltip>
              )}
            </li>
          );
        })}
        {filtered ? (
          <li>
            <button
              type="button"
              onClick={() => void openTab(tab)}
              className={cn(
                SECTION_ROW_CLASS,
                "h-7 ps-8 pe-2 text-sidebar-muted-foreground text-xs",
              )}
            >
              <FilterIcon aria-hidden className="size-3 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{gt`Filtered on the Inbox page`}</span>
            </button>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}

type SidebarTab = Exclude<InboxTab, "closed">;

/** The places the sidebar lists; Closed opens from the main panel's lists. */
const SIDEBAR_TABS = INBOX_TABS.filter((tab): tab is SidebarTab => tab !== "closed");

/** "3 of 5": what the picks leave of a count. */
function InboxCountOf(props: { count: number; total: number }) {
  const gt = useGT();
  const count = inboxCountLabel(props.count);
  return <>{gt`${{ count }} of ${{ total: inboxCountLabel(props.total) }}`}</>;
}
