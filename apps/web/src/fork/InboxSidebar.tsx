import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { FilterIcon, InboxIcon, MessagesSquareIcon } from "lucide-react";
import { useEffect } from "react";

import { useSidebar } from "~/components/ui/sidebar";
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
import { inboxAriaKeyShortcut, matchesInboxShortcut } from "./inboxShortcuts.logic";
import { inboxKeyActs } from "./inboxKeys";
import {
  focusInboxList,
  INBOX_PATH,
  inboxTabSearch,
  readSidebarViewRoute,
  useActiveSpaceViewKey,
  useInboxMode,
  useInboxShown,
  useLastSidebarView,
  useRouteInboxItem,
  useRouteInboxTab,
  type SidebarView,
} from "./inboxView";
import type { SpaceScope } from "./spacesView.logic";
import { useInbox, useOpenInboxItem } from "./useInbox";

export function useInboxTabLabels(): Readonly<Record<InboxTab, string>> {
  const gt = useGT();
  return {
    needs: gt({ context: "inbox tab of asks waiting on the user" })`Needs you`,
    inflight: gt({ context: "inbox tab of asks a bot is acting on" })`In progress`,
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
 * Inbox mode's sidebar tree under the Space's header, both parts always shown: the Inbox, with
 * its Needs you count and its places with their counts (the main panel's lists), and Threads,
 * whose list follows below it. Owns the key that switches between them.
 */
export function InboxSections(props: {
  readonly spaceId: string | null;
  /** While search lists threads, the sections step aside; the key still switches. */
  readonly hidden: boolean;
  /** The sidebar's new thread, in the Space's own project: Threads' place with none to return to. */
  readonly onNewThread: () => void;
}) {
  const gt = useGT();
  const { inboxShortcuts } = useForkSettings();
  const inboxMode = useInboxMode();
  const router = useRouter();
  const { all, model, filter, space } = useInbox(inboxMode);
  const { shown, choose } = useSidebarSection(props.spaceId, model, space, props.onNewThread);
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat) return;
    if (!matchesInboxShortcut(event, inboxShortcuts, "switchView", navigator.platform)) return;
    if (!inboxKeyActs(event, "switchView", inboxShortcuts, { router })) return;
    event.preventDefault();
    choose(shown ? "threads" : "inbox");
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the window's Inbox/Threads shortcut while Inbox mode is on
  useEffect(() => {
    if (!inboxMode) return;
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inboxMode, onKeyDown]);
  if (!inboxMode || props.hidden) return null;
  const count = model.needs.length;
  // The main list's picks narrow this count too; say so, with the total they hide from.
  const total = isInboxFilterActive(filter) ? all.needs.length : null;
  const keys = inboxAriaKeyShortcut(inboxShortcuts, "switchView", navigator.platform);
  return (
    <div data-fork-space-slide className="flex flex-col gap-px px-1 pt-1 not-pointer-fine:pt-4">
      <SidebarSectionButton
        keyShortcuts={keys}
        label={
          total === null
            ? gt`Inbox, ${{ count }} need you`
            : gt`Inbox, ${{ count }} of ${{ total }} need you, filtered`
        }
        icon={<InboxIcon aria-hidden />}
        onClick={() => choose("inbox")}
        chip={
          total !== null ? (
            <InboxCountChip count={count}>
              <span className="inline-flex items-center gap-0.5">
                <FilterIcon aria-hidden className="size-2.5" />
                {inboxCountLabel(count)}
              </span>
            </InboxCountChip>
          ) : count > 0 ? (
            <InboxCountChip count={count} />
          ) : null
        }
      >
        <T context="sidebar section that lists what needs the user">Inbox</T>
      </SidebarSectionButton>
      <InboxSectionRows all={all} model={model} filter={filter} />
      <SidebarSectionButton
        keyShortcuts={keys}
        icon={<MessagesSquareIcon aria-hidden />}
        onClick={() => choose("threads")}
      >
        <T context="sidebar section that lists threads">Threads</T>
      </SidebarSectionButton>
    </div>
  );
}

const SECTION_ROW_CLASS =
  "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md text-left outline-none transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:bg-sidebar-row-hover focus-visible:text-sidebar-foreground";

/** A section's header: its icon, name and count. */
function SidebarSectionButton(props: {
  readonly icon: React.ReactNode;
  readonly label?: string;
  readonly keyShortcuts: string | undefined;
  readonly chip?: React.ReactNode;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      aria-keyshortcuts={props.keyShortcuts}
      onClick={props.onClick}
      className={cn(
        SECTION_ROW_CLASS,
        "h-8 px-2 font-medium text-sidebar-foreground text-sm [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-sidebar-foreground",
      )}
    >
      {props.icon}
      <span className="min-w-0 flex-1 truncate">{props.children}</span>
      {props.chip}
    </button>
  );
}

/**
 * The Inbox's places, each with its count (as "n of m" while the main list's picks narrow it):
 * Needs you, In progress and Snoozed. They open the main panel's list.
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
  const openTab = async (next: InboxTab) => {
    if (isMobile) setOpenMobile(false);
    await navigate({ to: INBOX_PATH, search: inboxTabSearch(next) });
    // The list's own focus runs as it opens on a tab; a link to the tab it shows needs this.
    focusInboxList();
  };
  return (
    <nav aria-label={gt`Inbox sections`}>
      <ul className="flex flex-col gap-px pb-1">
        {SIDEBAR_TABS.map((id, index) => {
          const count = inboxTabCount(model, id);
          const total = filtered ? inboxTabCount(all, id) : count;
          const active = shown && tab === id;
          const last = index === SIDEBAR_TABS.length - 1;
          return (
            <li
              key={id}
              data-tree-branch={last ? "last" : "middle"}
              className={cn(TREE_BRANCH_CLASS, last ? "before:h-3.5" : "before:-bottom-px")}
            >
              <button
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => void openTab(id)}
                className={cn(
                  SECTION_ROW_CLASS,
                  "ms-6 h-7 w-auto flex-1 ps-2 pe-2 text-sm",
                  active
                    ? "bg-sidebar-row-selected font-medium text-sidebar-foreground focus-visible:bg-sidebar-row-active"
                    : "text-sidebar-muted-foreground",
                )}
              >
                <span className="min-w-0 flex-1 truncate">{labels[id]}</span>
                {total === 0 ? null : (
                  <InboxCountChip count={count} onAccent={active}>
                    {filtered ? <InboxCountOf count={count} total={total} /> : undefined}
                  </InboxCountChip>
                )}
              </button>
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

/**
 * A place's tree connector: a rail down from under the Inbox's icon, centered on it, and an elbow
 * into the row (├, └ for the last); the selected row's background starts after it.
 */
const TREE_BRANCH_CLASS =
  "relative flex before:pointer-events-none before:absolute before:start-[15px] before:top-0 before:w-px before:bg-sidebar-border first:before:-top-1.5 after:pointer-events-none after:absolute after:start-[15px] after:top-[13px] after:h-px after:w-2 after:bg-sidebar-border";

/** The places the sidebar lists under the Inbox; Closed opens from the main panel's list. */
const SIDEBAR_TABS = INBOX_TABS.filter((tab) => tab !== "closed");

/** "3 of 5": what the picks leave of a count. */
function InboxCountOf(props: { count: number; total: number }) {
  const gt = useGT();
  const count = inboxCountLabel(props.count);
  return <>{gt`${{ count }} of ${{ total: inboxCountLabel(props.total) }}`}</>;
}
