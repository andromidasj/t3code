import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { FilterIcon, InboxIcon, MessagesSquareIcon } from "lucide-react";
import { Fragment, useEffect, useRef } from "react";

import { useSidebar } from "~/components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useThreadRouteRef } from "~/hooks/useThreadRouteTarget";
import { threadShortcutContext } from "~/components/Sidebar.logic";
import { resolveShortcutCommand, threadTraversalDirectionFromCommand } from "~/keybindings";
import { cn } from "~/lib/utils";
import { isWorkspaceElementVisible } from "~/lib/workspaceFocus";
import { readThreadShell, useQuietThreadShells } from "~/state/entities";
import { primaryServerKeybindingsAtom } from "~/state/server";

import { boardItemDomain, plainBoardText } from "./board.logic";
import { boardItemTypeLabel } from "./boardRows";
import { InboxCountChip, inboxCountLabel } from "./InboxCountChip";
import { useForkSettings } from "./forkSettings";
import {
  inboxSequence,
  inboxTabCount,
  inboxTabItems,
  INBOX_TABS,
  isInboxFilterActive,
  readInboxTab,
  stepInbox,
  EMPTY_INBOX,
  type InboxFilter,
  type InboxModel,
  type InboxEntry,
  type InboxTab,
} from "./inbox.logic";
import {
  inboxAriaKeyShortcut,
  inboxDigitFromEvent,
  inboxShortcutLabel,
  matchesInboxShortcut,
  type InboxShortcutId,
} from "./inboxShortcuts.logic";
import {
  inboxKeyActs,
  inboxPendingQuestionShown,
  onInboxListKeyDown,
  pressedShortcut,
} from "./inboxKeys";
import {
  focusInboxList,
  INBOX_PATH,
  inboxTabSearch,
  readSidebarViewRoute,
  useRouteInboxItem,
  useInboxMode,
  useRouteInboxTab,
  useSidebarView,
  type SidebarView,
} from "./inboxView";
import type { SpaceScope } from "./spacesView.logic";
import { useInbox, useOpenInboxEntry, useOpenInboxItem } from "./useInbox";
import { useSpaceScope } from "./useSpaceScope";

export function useInboxTabLabels(): Readonly<Record<InboxTab, string>> {
  const gt = useGT();
  return {
    needs: gt({ context: "inbox tab of asks waiting on the user" })`Needs you`,
    inflight: gt({ context: "inbox tab of asks a bot is acting on" })`In progress`,
    closed: gt({ context: "inbox tab of finished asks" })`Closed`,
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

/** Whether the shown Space's sidebar has its Inbox open instead of its threads. */
export function useForkInboxActive(spaceId: string | null): boolean {
  const inboxMode = useInboxMode();
  const [view] = useSidebarView(spaceId);
  return inboxMode && view === "inbox";
}

/**
 * The Space's open section, Inbox or Threads, kept per Space on this device, and the switch.
 * Each comes back where it was left (SidebarViewRoute): the Inbox's tab or listed ask, Threads'
 * thread while it exists in the Space. Else Threads shows an open ask's thread as a plain chat,
 * keeps a plain thread, or from the list starts the Space's new thread.
 */
function useSidebarSection(
  spaceId: string | null,
  model: InboxModel,
  space: SpaceScope | null,
  onNewThread: () => void,
) {
  const [view, setView] = useSidebarView(spaceId);
  const routeItem = useRouteInboxItem();
  const onInboxPage = useLocation({ select: (location) => location.pathname === INBOX_PATH });
  const navigate = useNavigate();
  const openItem = useOpenInboxItem();
  const choose = useStableCallback((next: SidebarView) => {
    if (next === view) return;
    const left = readSidebarViewRoute(spaceId);
    setView(next);
    if (next === "inbox") {
      if (routeItem !== null || onInboxPage) return;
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
    if (onInboxPage) {
      onNewThread();
      return;
    }
    // A plain thread the Inbox opened (a reply) stays on screen.
    if (routeItem === null) return;
    void navigate({
      to: ".",
      search: (previous) => ({ ...previous, inboxItem: undefined, inboxTab: undefined }),
      replace: true,
    });
  });
  return { view, choose };
}

/**
 * Inbox mode's two stacked sections under the Space's header, one open at a time: the Inbox,
 * whose open body lists its sections with their counts (the main panel's places), and Threads,
 * the Space's thread list. Collapsed, the Inbox shows its Needs you count. While the Inbox is
 * open, Threads waits at the bottom of the sidebar (InboxThreadsDock). Owns the key that switches.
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
  const { view, choose } = useSidebarSection(props.spaceId, model, space, props.onNewThread);
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat) return;
    if (!matchesInboxShortcut(event, inboxShortcuts, "switchView", navigator.platform)) return;
    if (!inboxKeyActs(event, "switchView", inboxShortcuts, { router })) return;
    event.preventDefault();
    choose(view === "inbox" ? "threads" : "inbox");
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the window's Inbox/Threads shortcut while Inbox mode is on
  useEffect(() => {
    if (!inboxMode) return;
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inboxMode, onKeyDown]);
  if (!inboxMode || props.hidden) return null;
  const open = view === "inbox";
  const count = model.needs.length;
  // The main list's picks narrow this count too; say so, with the total they hide from.
  const total = isInboxFilterActive(filter) ? all.needs.length : null;
  const keys = inboxAriaKeyShortcut(inboxShortcuts, "switchView", navigator.platform);
  return (
    <div data-fork-space-slide className="flex flex-col gap-px px-1 pt-1 not-pointer-fine:pt-4">
      <SidebarSectionButton
        open={open}
        keyShortcuts={keys}
        label={
          total === null
            ? gt`Inbox, ${{ count }} need you`
            : gt`Inbox, ${{ count }} of ${{ total }} need you, filtered`
        }
        icon={<InboxIcon aria-hidden />}
        onClick={() => choose("inbox")}
        chip={
          open ? null : total !== null ? (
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
      {open ? (
        <InboxSectionRows all={all} model={model} filter={filter} />
      ) : (
        <SidebarSectionButton
          open
          keyShortcuts={keys}
          icon={<MessagesSquareIcon aria-hidden />}
          onClick={() => choose("threads")}
        >
          <T context="sidebar section that lists threads">Threads</T>
        </SidebarSectionButton>
      )}
    </div>
  );
}

/** Threads, collapsed at the bottom of the sidebar while the Inbox is open above it. */
export function InboxThreadsDock(props: {
  readonly spaceId: string | null;
  /** As InboxSections takes it. */
  readonly onNewThread: () => void;
}) {
  const { inboxShortcuts } = useForkSettings();
  // Leaving for Threads reads no ask, only what the Space lists.
  const space = useSpaceScope(useQuietThreadShells());
  const { choose } = useSidebarSection(props.spaceId, EMPTY_INBOX, space, props.onNewThread);
  return (
    <div data-fork-space-slide className="shrink-0 border-sidebar-border border-t px-1 py-1">
      <SidebarSectionButton
        open={false}
        keyShortcuts={inboxAriaKeyShortcut(inboxShortcuts, "switchView", navigator.platform)}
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

/** A section's header: its icon, name and, collapsed, its count; expanded while it's open. */
function SidebarSectionButton(props: {
  readonly open: boolean;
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
      aria-expanded={props.open}
      aria-label={props.label}
      aria-keyshortcuts={props.keyShortcuts}
      onClick={props.onClick}
      className={cn(
        SECTION_ROW_CLASS,
        "h-8 px-2 font-medium text-sm [&>svg]:size-4 [&>svg]:shrink-0",
        props.open
          ? "text-sidebar-foreground [&>svg]:text-sidebar-foreground"
          : "text-sidebar-muted-foreground [&>svg]:text-(--sidebar-icon-color)",
      )}
    >
      {props.icon}
      <span className="min-w-0 flex-1 truncate">{props.children}</span>
      {props.chip}
    </button>
  );
}

/**
 * The open Inbox's places, each with its count (as "n of m" while the main list's picks narrow
 * it): Needs you, In progress and Snoozed, then Closed apart. They open the main panel's list.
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
  const routeItem = useRouteInboxItem();
  const onInboxPage = useLocation({ select: (location) => location.pathname === INBOX_PATH });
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
    <div className="grid grid-rows-[1fr] transition-[grid-template-rows] duration-200 ease-out starting:grid-rows-[0fr] motion-reduce:transition-none">
      <nav aria-label={gt`Inbox sections`} className="min-h-0 overflow-hidden">
        <ul className="flex flex-col gap-px pb-1">
          {INBOX_TABS.map((id) => {
            const count = inboxTabCount(model, id);
            const total = filtered ? inboxTabCount(all, id) : count;
            const closed = id === "closed";
            const active = tab === id && (onInboxPage || routeItem !== null);
            return (
              <Fragment key={id}>
                {closed ? (
                  <li aria-hidden className="my-1 ms-8 me-2 border-sidebar-border border-t" />
                ) : null}
                <li>
                  <button
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => void openTab(id)}
                    className={cn(
                      SECTION_ROW_CLASS,
                      "h-7 ps-8 pe-2",
                      closed ? "text-xs" : "text-sm",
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
              </Fragment>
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
    </div>
  );
}

/** The Inbox surface on screen that ask jumps and steps act from: the main list, compact list or open ask. */
function shownInboxSurface(compactList: HTMLElement | null): HTMLElement | null {
  const surfaces = [
    document.querySelector<HTMLElement>("[data-inbox-list]"),
    compactList,
    document.querySelector<HTMLElement>("[data-fork-inbox-card]"),
  ];
  return surfaces.find((node) => node !== null && isWorkspaceElementVisible(node)) ?? null;
}

/**
 * The open Inbox's body under its sections (InboxSections): while an ask is open, its tab's rows
 * to jump between, and the Inbox's key hints. Owns the keys that step through that tab.
 */
export function InboxSidebarNav() {
  const gt = useGT();
  const { model } = useInbox(true);
  const tab = useRouteInboxTab();
  const routeItem = useRouteInboxItem();
  const routeThread = useThreadRouteRef();
  const openEntry = useOpenInboxEntry();
  const router = useRouter();
  const labels = useInboxTabLabels();
  const { isMobile, setOpenMobile } = useSidebar();
  const { inboxShortcuts } = useForkSettings();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const sequence = inboxSequence(model, tab);
  const compactListRef = useRef<HTMLDivElement>(null);
  const routeThreadKey = routeThread === null ? null : scopedThreadKey(routeThread);
  const currentKey =
    routeItem ??
    (routeThreadKey !== null && model.replies.some((entry) => entry.key === routeThreadKey)
      ? routeThreadKey
      : null);

  const open = (entry: InboxEntry) => {
    if (isMobile) setOpenMobile(false);
    void openEntry(entry, tab);
  };

  const onStepKey = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat) return;
    const platform = navigator.platform;
    const jump = inboxDigitFromEvent(event, inboxShortcuts, platform, "jumpToAsk");
    const surface = shownInboxSurface(compactListRef.current);
    if (
      jump !== null &&
      inboxKeyActs(event, "jumpToAsk", inboxShortcuts, {
        router,
        surface,
        pendingQuestion: inboxPendingQuestionShown(),
      })
    ) {
      // Ahead of upstream's thread.jump, which keeps these keys outside the Inbox; a digit
      // past the tab's last ask opens nothing.
      event.preventDefault();
      event.stopPropagation();
      const entry = inboxTabItems(model, tab)[jump - 1];
      if (entry !== undefined) open(entry);
      return;
    }
    // The app's thread.previous/next chords (Ctrl+Tab on desktop) step the rows the sidebar lists.
    const inboxId = matchesInboxShortcut(event, inboxShortcuts, "next", platform)
      ? "next"
      : matchesInboxShortcut(event, inboxShortcuts, "previous", platform)
        ? "previous"
        : null;
    const id =
      inboxId ??
      threadTraversalDirectionFromCommand(
        resolveShortcutCommand(event, keybindings, {
          platform,
          matchCommand: (candidate) => threadTraversalDirectionFromCommand(candidate) !== null,
          readContext: () => threadShortcutContext(routeThread),
        }),
      );
    // An app binding is gated on the key pressed: a bare letter bound to thread.next still types.
    const pressed = inboxId === null ? pressedShortcut(event) : undefined;
    if (id === null || !inboxKeyActs(event, id, inboxShortcuts, { router, surface }, pressed)) {
      return;
    }
    // Captured ahead of thread.previous/next, which keep these keys outside the Inbox.
    event.preventDefault();
    event.stopPropagation();
    const nextKey = stepInbox(sequence, currentKey, id === "next" ? 1 : -1);
    const entry = sequence.find((candidate) => candidate.key === nextKey);
    if (entry !== undefined) open(entry);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the Inbox's previous/next and ask-jump keys on the window, ahead of upstream's thread.previous/next and thread.jump, while the Inbox is shown
  useEffect(() => {
    window.addEventListener("keydown", onStepKey, { capture: true });
    return () => window.removeEventListener("keydown", onStepKey, { capture: true });
  }, [onStepKey]);

  const keyLabel = (id: InboxShortcutId) =>
    inboxShortcutLabel(inboxShortcuts, id, navigator.platform);
  const pairLabel = (a: InboxShortcutId, b: InboxShortcutId) => {
    const pair = [keyLabel(a), keyLabel(b)].filter((label) => label !== null);
    if (pair.length === 0) return null;
    // Two glyphs read as one hint (↑↓); chords keep a space between them.
    return pair.join(pair.every((label) => label.length === 1) ? "" : " ");
  };

  return (
    <div
      className="flex min-h-0 flex-1 flex-col px-1"
      data-fork-section-reveal
      data-fork-space-slide
    >
      {routeItem === null ? null : (
        <div
          ref={compactListRef}
          role="list"
          aria-label={labels[tab]}
          onKeyDown={(event) => onInboxListKeyDown(event, inboxShortcuts, { router })}
          className="flex min-h-0 flex-col gap-0.5 overflow-y-auto border-sidebar-border border-t py-1.5"
        >
          {sequence.map((entry) => (
            <InboxCompactRow
              key={entry.key}
              entry={entry}
              current={currentKey === entry.key}
              onOpen={() => open(entry)}
            />
          ))}
        </div>
      )}
      <footer
        aria-label={gt`Inbox keys`}
        className="mt-auto flex flex-wrap gap-x-2 gap-y-0.5 border-sidebar-border border-t px-2 pt-1.5 pb-1 text-2xs text-sidebar-muted-foreground"
      >
        <KeyHint label={pairLabel("listUp", "listDown")}>
          <T context="inbox key hint">move</T>
        </KeyHint>
        <KeyHint label={keyLabel("listOpen")}>
          <T context="inbox key hint">open</T>
        </KeyHint>
        <KeyHint label={keyLabel("jumpToAsk")}>
          <T context="inbox key hint, opens the ask at that place in the list">go to ask</T>
        </KeyHint>
        <KeyHint label={keyLabel("answer")}>
          <T context="inbox key hint">answer</T>
        </KeyHint>
        <KeyHint label={keyLabel("conversation")}>
          <T context="inbox key hint">conversation</T>
        </KeyHint>
        <KeyHint label={pairLabel("previous", "next")}>
          <T context="inbox key hint">prev/next</T>
        </KeyHint>
        <KeyHint label={keyLabel("back")}>
          <T context="inbox key hint, returns from an ask to the list">list</T>
        </KeyHint>
        <KeyHint label={keyLabel("openLastAnswer")}>
          <T context="inbox key hint, opens the thread the last answer went to">last answer</T>
        </KeyHint>
      </footer>
    </div>
  );
}

/** "3 of 5": what the picks leave of a count. */
function InboxCountOf(props: { count: number; total: number }) {
  const gt = useGT();
  const count = inboxCountLabel(props.count);
  return <>{gt`${{ count }} of ${{ total: inboxCountLabel(props.total) }}`}</>;
}

function KeyHint(props: { label: string | null; children: React.ReactNode }) {
  if (props.label === null) return null;
  return (
    <span>
      {props.label} {props.children}
    </span>
  );
}

/** One row of the open ask's tab: the ask, wrapped to three lines, its age, domain and type. */
function InboxCompactRow(props: { entry: InboxEntry; current: boolean; onOpen: () => void }) {
  const gt = useGT();
  const { entry } = props;
  const title =
    entry.kind === "item"
      ? plainBoardText(entry.row.item.ask)
      : inboxThreadTitle(entry.thread.title, gt);
  const detail =
    entry.kind === "item"
      ? [
          boardItemDomain(entry.row.desk, entry.row.item)?.label,
          boardItemTypeLabel(entry.row.item.type, gt),
        ]
          .filter(Boolean)
          .join(" · ")
      : gt`Reply waiting`;
  return (
    <div role="listitem" className="flex">
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              data-inbox-row
              data-inbox-key={entry.key}
              aria-current={props.current ? "page" : undefined}
              onClick={props.onOpen}
              className={cn(
                "flex w-full min-w-0 cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:bg-sidebar-row-hover",
                props.current &&
                  "bg-sidebar-row-selected text-sidebar-foreground focus-visible:bg-sidebar-row-active",
              )}
            />
          }
        >
          <span className="flex min-w-0 items-start gap-2">
            <span className="line-clamp-3 min-w-0 flex-1 font-medium text-sidebar-foreground text-sm leading-snug">
              {title}
            </span>
            {entry.at === null ? null : (
              <span className="shrink-0 pt-0.5 text-2xs text-sidebar-muted-foreground tabular-nums">
                <Age at={entry.at} />
              </span>
            )}
          </span>
          <span className="truncate text-2xs text-sidebar-muted-foreground">{detail}</span>
        </TooltipTrigger>
        <TooltipPopup side="right" className="max-w-80">
          {title}
        </TooltipPopup>
      </Tooltip>
    </div>
  );
}
