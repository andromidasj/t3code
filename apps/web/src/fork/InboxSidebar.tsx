import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { AlarmClockIcon, BotIcon, FolderKanbanIcon, InboxIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";

import { SidebarMenuButton, SidebarMenuItem, useSidebar } from "~/components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { useThreadRouteRef } from "~/hooks/useThreadRouteTarget";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { readThreadShell } from "~/state/entities";

import { boardAskState, parseBoardItemKey } from "./board.logic";
import { boardRunState } from "./inboxRuns.logic";
import { useAnsweredBoardData } from "./boardSentAnswers";
import { FORK_SIDEBAR_ICON, FORK_SIDEBAR_TEXT, ForkSidebarMenu } from "./ForkSidebarMenu";
import { InboxCountChip } from "./InboxCountChip";
import { useHiddenProjects } from "./hiddenProjects";
import { activeProjectCount } from "./homeProjects.logic";
import { readFocusTab, useFocusMode, useFocusStore } from "./focusView";
import { useFocus } from "./useFocus";
import { useForkSettings } from "./forkSettings";
import {
  findInboxRequest,
  inboxTabCount,
  inboxTabItems,
  readInboxTab,
  type InboxModel,
  type InboxTab,
} from "./inbox.logic";
import {
  inboxAriaKeyShortcut,
  inboxShortcutLabel,
  matchesInboxShortcut,
} from "./inboxShortcuts.logic";
import { inboxKeyActs } from "./inboxKeys";
import {
  armInboxScroll,
  focusInboxList,
  hasLanded,
  INBOX_PATH,
  inboxScrollPlace,
  inboxTabSearch,
  locationInboxTab,
  noteLanded,
  readSidebarViewRoute,
  rememberThreadsPlace,
  useActiveSpaceViewKey,
  useInboxMode,
  useLastSidebarView,
  useRouteInboxItem,
  useRouteInboxRequest,
  useRouteInboxTab,
  useSpacePeeked,
  type SidebarView,
} from "./inboxView";
import { RUNNING_DOT_CLASS } from "./runningLook";
import { SidebarArtifactsRow } from "./SidebarArtifactsRow";
import type { SpaceScope } from "./spacesView.logic";
import { useInboxShown } from "./InboxItemScope";
import { useInboxUiStore } from "./inboxUiStore";
import { useInbox, useOpenInboxItem, useOpenInboxRequest } from "./useInbox";

export function useInboxTabLabels(): Readonly<Record<InboxTab, string>> {
  const gt = useGT();
  const focus = useFocusMode();
  return {
    needs: focus
      ? gt({ context: "the place that shows what needs the user one at a time" })`Focus`
      : gt({ context: "inbox tab of asks waiting on the user" })`Needs you`,
    running: gt({ context: "inbox list of answered asks a bot is acting on" })`Running`,
    projects: gt({ context: "inbox list of the bots' projects" })`Projects`,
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

/**
 * Whether "/" lands on the shown Space's Inbox: the section it last showed, or with Focus the
 * app's first landing, so the first decision is on screen as it opens.
 */
export function useForkInboxHome(): boolean {
  const inboxMode = useInboxMode();
  const focus = useFocusMode();
  const view = useLastSidebarView(useActiveSpaceViewKey());
  const [first] = useState(() => !hasLanded());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the app's first landing is over once "/" has shown, for the rest of this page load
  useEffect(noteLanded, []);
  return inboxMode && (view === "inbox" || (focus && first));
}

/**
 * The Inbox | Threads switch for the shown Space: each comes back where it was left
 * (SidebarViewRoute), the Inbox's tab or listed ask, Threads' thread while it exists in the Space.
 * Else Threads shows an open ask's thread as a plain chat, or from the list starts the Space's new
 * thread. A Space switch to a Space left on its Inbox opens its place the same way.
 */
function useSidebarSection(
  spaceId: string | null,
  all: InboxModel,
  picked: InboxModel,
  space: SpaceScope | null,
  onNewThread: () => void,
) {
  const shown = useInboxShown();
  const routeItem = useRouteInboxItem();
  const routeRequest = useRouteInboxRequest();
  const routeThread = useThreadRouteRef();
  const onInboxPage = useLocation({ select: (location) => location.pathname === INBOX_PATH });
  const navigate = useNavigate();
  const openItem = useOpenInboxItem();
  const openRequest = useOpenInboxRequest();
  const board = useAnsweredBoardData(useInboxMode());
  const router = useRouter();
  // The tab's list where its open ask closed or left it puts focus near it (focusInboxList). A
  // Space switch also brings back where that place was scrolled. Either way a remembered ask its
  // Board hasn't read yet (or failed to) stays the place: its list shows meanwhile, under the
  // ask's route, which is returned to wait on. `replace` takes that route's place.
  const openInboxPlace = useStableCallback((spaceSwitch: boolean, replace: boolean = false) => {
    const left = readSidebarViewRoute(spaceId);
    const tab = readInboxTab(left.inbox?.tab) ?? "needs";
    const key = left.inbox?.item ?? null;
    // Focus goes through every ask, also those the list's filter leaves out.
    const focused = readFocusTab(tab);
    const model = focused ? all : picked;
    const wait = focused && left.inbox?.wait === true;
    const ask = inboxTabItems(model, tab).find((entry) => entry.key === key);
    // A thread request is Needs you's while its thread still waits; else the list.
    const request = tab === "needs" && key !== null ? findInboxRequest(model, key) : null;
    if (request !== null) {
      void openRequest(request, { replace });
      return null;
    }
    if (spaceSwitch) {
      armInboxScroll(spaceId, inboxScrollPlace(ask === undefined ? { tab } : { item: ask.key }));
    }
    if (ask !== undefined) {
      void openItem(ask.row, { tab, replace, wait });
      return null;
    }
    if (
      key !== null &&
      parseBoardItemKey(key) !== null &&
      boardAskState(board, key) === "unknown"
    ) {
      void navigate({
        to: INBOX_PATH,
        search: { ...inboxTabSearch(tab), inboxItem: key, ...(wait ? { inboxWait: true } : {}) },
        replace,
      });
      return { tab, key };
    }
    // A closed ask, job or project stays the place while it lists, or while its Board may list it.
    const closed = tab === "closed" ? (left.inbox?.closed ?? null) : null;
    const keepClosed =
      closed !== null &&
      (model.closed.some((entry) => entry.key === closed) ||
        boardAskState(board, closed) === "unknown");
    const run = tab === "running" ? (left.inbox?.run ?? null) : null;
    const keepRun = run !== null && boardRunState(board, run) !== "gone";
    const project = tab === "projects" ? (left.inbox?.project ?? null) : null;
    const keepProject =
      project !== null &&
      (model.projects.some((entry) => entry.key === project) ||
        boardAskState(board, project) === "unknown");
    void navigate({
      to: INBOX_PATH,
      search: {
        ...inboxTabSearch(tab),
        ...(keepClosed ? { inboxClosed: closed } : {}),
        ...(keepRun ? { inboxRun: run } : {}),
        ...(keepProject ? { inboxProject: project } : {}),
        ...(wait ? { inboxWait: true } : {}),
      },
      replace,
    });
    return null;
  });
  const spaceReturn = useInboxUiStore((state) => state.spaceReturn);
  const returning = spaceReturn?.spaceId === spaceId ? spaceReturn : null;
  const waitingFor = returning?.waitingFor ?? null;
  const waitedState =
    waitingFor === null
      ? null
      : inboxTabItems(picked, waitingFor.tab).some((entry) => entry.key === waitingFor.key)
        ? "listed"
        : boardAskState(board, waitingFor.key);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the Inbox place of the Space a switch just showed, once its Inbox is the one this renders, then the ask it waits on once its Board answers
  useLayoutEffect(() => {
    if (returning === null) return;
    if (returning.waitingFor === null) {
      const waiting = openInboxPlace(true);
      useInboxUiStore.setState({
        spaceReturn: waiting === null ? null : { spaceId: returning.spaceId, waitingFor: waiting },
      });
      return;
    }
    if (waitedState === "unknown") return;
    useInboxUiStore.setState({ spaceReturn: null });
    const { location } = router.state;
    // Moved on meanwhile: the ask's route is no longer what shows.
    if (
      location.pathname !== INBOX_PATH ||
      location.search.inboxItem !== returning.waitingFor.key
    ) {
      return;
    }
    openInboxPlace(returning.keepScroll !== true, true);
  }, [openInboxPlace, returning, router, waitedState]);
  // A chat whose ask's Board hasn't said (a read failed or not yet answered) may still be the
  // ask's: it keeps the Inbox's place until that Board says the ask is gone or another Space's.
  const staleThread =
    !shown &&
    routeItem !== null &&
    routeThread !== null &&
    boardAskState(board, routeItem) !== "unknown"
      ? scopedThreadKey(routeThread)
      : null;
  const peeked = useSpacePeeked();
  // The chat on screen is still the Space's before a switch.
  const switching = useInboxUiStore(
    (state) => state.threadReturn !== null || state.spaceReturn?.waitingFor === null,
  );
  const staleListed = staleThread !== null && (space === null || space.threadKeys.has(staleThread));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stores a chat whose ask left the Inbox under it as Threads' place, which the route tracking took for the Inbox's
  useEffect(() => {
    if (staleThread !== null && !peeked && !switching) {
      rememberThreadsPlace(spaceId, staleListed ? staleThread : null);
    }
  }, [peeked, spaceId, staleListed, staleThread, switching]);
  const choose = useStableCallback((next: SidebarView) => {
    if ((next === "inbox") === shown) return;
    if (next === "inbox") {
      const waiting = openInboxPlace(false);
      if (waiting !== null && spaceId !== null) {
        useInboxUiStore.setState({
          spaceReturn: { spaceId, waitingFor: waiting, keepScroll: true },
        });
      }
      return;
    }
    const left = readSidebarViewRoute(spaceId);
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
    if (onInboxPage || (routeItem === null && routeRequest === null)) {
      onNewThread();
      return;
    }
    void navigate({
      to: ".",
      search: (previous) => ({
        ...previous,
        inboxItem: undefined,
        inboxRequest: undefined,
        inboxTab: undefined,
      }),
      replace: true,
    });
  });
  // Needs you's list from another tab of the Inbox: its selection and scroll as last left.
  const openNeedsYou = () => {
    armInboxScroll(spaceId, inboxScrollPlace({ tab: "needs" }));
    void navigate({ to: INBOX_PATH, search: inboxTabSearch("needs") });
  };
  return { shown, choose, openNeedsYou };
}

/**
 * Inbox mode's sidebar under the Space's header, one flat list always shown: the Inbox's places
 * with their counts (the main panel's lists), then the Threads
 * label over the list below. Owns Open Needs you's key: from a thread the Space's last Inbox place, from another tab
 * of the Inbox Needs you, and from Needs you back to the last thread.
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
  const { all, model, space } = useInbox(inboxMode);
  const { shown, choose, openNeedsYou } = useSidebarSection(
    props.spaceId,
    all,
    model,
    space,
    props.onNewThread,
  );
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat) return;
    if (!matchesInboxShortcut(event, inboxShortcuts, "openInbox", navigator.platform)) return;
    const scope = { router };
    if (!inboxKeyActs(event, "openInbox", inboxShortcuts, scope)) return;
    event.preventDefault();
    const { asList } = useFocusStore.getState();
    useFocusStore.setState({ asList: false });
    // An ask is under the tab it was opened from (its route's inboxTab), a thread request Needs you's.
    if (!shown) choose("inbox");
    else if (locationInboxTab(router.state.location) !== "needs") openNeedsYou();
    // From Focus's list, first back to Focus.
    else if (!asList) choose("threads");
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the window's Open Needs you key, which goes back to the thread from the Inbox, while Inbox mode is on
  useEffect(() => {
    if (!inboxMode) return;
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inboxMode, onKeyDown]);
  if (!inboxMode || props.hidden) return null;
  return (
    <div data-fork-space-slide className="flex flex-col pt-1 not-pointer-fine:pt-4">
      <InboxSectionRows all={all} />
      <h2 className="px-2 pt-3 pb-1 font-medium text-sidebar-muted-foreground text-xs">
        <T context="sidebar section that lists threads">Threads</T>
      </h2>
    </div>
  );
}

const PLACE_ICONS: Readonly<Record<SidebarTab, React.ReactNode>> = {
  needs: <InboxIcon aria-hidden className={FORK_SIDEBAR_ICON} />,
  running: <BotIcon aria-hidden className={FORK_SIDEBAR_ICON} />,
  projects: <FolderKanbanIcon aria-hidden className={FORK_SIDEBAR_ICON} />,
  snoozed: <AlarmClockIcon aria-hidden className={FORK_SIDEBAR_ICON} />,
};

/**
 * The Inbox's places, each with its whole count (the main list's picks narrow only that list):
 * Needs you, amber while it holds any, Running, with a dot while it does, and Snoozed. Artifacts
 * is under them, then Projects, muted with none to work on and gone with none at all.
 */
function InboxSectionRows(props: { readonly all: InboxModel }) {
  const gt = useGT();
  const tab = useRouteInboxTab();
  const inboxShown = useInboxShown();
  // The open place is still the Space's the swipe leaves.
  const shown = !useSpacePeeked() && inboxShown;
  const navigate = useNavigate();
  const labels = useInboxTabLabels();
  const { isMobile, setOpenMobile } = useSidebar();
  const onInboxPage = useLocation({ select: (location) => location.pathname === INBOX_PATH });
  const { hidden } = useHiddenProjects();
  const { projects } = props.all;
  const activeProjects = activeProjectCount(projects, hidden);
  const focusMode = useFocusMode();
  const focus = useFocus(focusMode);
  const { inboxShortcuts } = useForkSettings();
  const openInboxLabel = inboxShortcutLabel(inboxShortcuts, "openInbox", navigator.platform);
  const openInboxAria = inboxAriaKeyShortcut(inboxShortcuts, "openInbox", navigator.platform);
  const openTab = async (next: InboxTab) => {
    if (isMobile) setOpenMobile(false);
    if (next === "needs") useFocusStore.setState({ asList: false });
    const listShown = onInboxPage && tab === next;
    await navigate({ to: INBOX_PATH, search: inboxTabSearch(next) });
    // The list's own focus runs as it opens on a tab, once its asks are read; a link to the tab
    // it already shows needs this.
    if (listShown) focusInboxList();
  };
  return (
    <nav aria-label={gt`Inbox sections`}>
      <ForkSidebarMenu>
        {SIDEBAR_ROWS.map((id) => {
          if (id === "artifacts") return <SidebarArtifactsRow key={id} />;
          const active = shown && tab === id;
          if (id === "projects" && projects.length === 0 && !active) return null;
          const muted = id === "projects" && activeProjects === 0;
          // Focus counts today's decisions, as its own page does.
          const count =
            id === "needs" && focusMode
              ? focus.today.length
              : id === "projects"
                ? activeProjects
                : inboxTabCount(props.all, id);
          // Needs you names Open Needs you's key, which opens the Space's last Inbox place.
          const keyLabel = id === "needs" ? openInboxLabel : null;
          const rowProps = {
            isActive: active,
            "aria-current": active ? "page" : undefined,
            "aria-keyshortcuts": keyLabel === null ? undefined : openInboxAria,
            "data-muted": muted || undefined,
            onClick: () => void openTab(id),
          } as const;
          const content = (
            <>
              <span className={cn("contents", muted && "*:opacity-60")}>
                {PLACE_ICONS[id]}
                <span className={cn("min-w-0 flex-1 truncate", FORK_SIDEBAR_TEXT)}>
                  {labels[id]}
                </span>
              </span>
              {id === "running" && count > 0 ? (
                <span
                  aria-hidden
                  data-inbox-running-dot
                  className={cn("size-1.5 shrink-0 rounded-full", RUNNING_DOT_CLASS)}
                />
              ) : null}
              {count === 0 ? null : (
                <InboxCountChip count={count} tone={id === "needs" ? "warning" : undefined} />
              )}
            </>
          );
          return (
            <SidebarMenuItem key={id}>
              {keyLabel === null ? (
                <SidebarMenuButton {...rowProps}>{content}</SidebarMenuButton>
              ) : (
                <Tooltip>
                  <TooltipTrigger render={<SidebarMenuButton {...rowProps} />}>
                    {content}
                  </TooltipTrigger>
                  <TooltipPopup side="right">
                    <span className="flex flex-col gap-0.5">
                      <span>{`${labels[id]} · ${keyLabel}`}</span>
                      <span className="text-muted-foreground">
                        {gt`From ${{ place: labels[id] }}, the same key goes back to your last thread.`}
                      </span>
                    </span>
                  </TooltipPopup>
                </Tooltip>
              )}
            </SidebarMenuItem>
          );
        })}
      </ForkSidebarMenu>
    </nav>
  );
}

type SidebarTab = Exclude<InboxTab, "closed">;

/** The sidebar's rows in order; Closed opens from the main panel's lists. */
const SIDEBAR_ROWS = [
  "needs",
  "running",
  "snoozed",
  "artifacts",
  "projects",
] as const satisfies ReadonlyArray<SidebarTab | "artifacts">;
