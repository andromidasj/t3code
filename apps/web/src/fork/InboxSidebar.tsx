import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { FilterIcon, InboxIcon } from "lucide-react";
import { Fragment, useEffect, useRef } from "react";

import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "~/components/ui/sidebar";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useThreadRouteRef } from "~/hooks/useThreadRouteTarget";
import { threadShortcutContext } from "~/components/Sidebar.logic";
import { resolveShortcutCommand, threadTraversalDirectionFromCommand } from "~/keybindings";
import { cn } from "~/lib/utils";
import { isWorkspaceElementVisible } from "~/lib/workspaceFocus";
import { readThreadShell } from "~/state/entities";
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
} from "./inboxView";
import { useInbox, useOpenInboxItem, useOpenInboxThread } from "./useInbox";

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
 * `Inbox (n) | Threads` under the Space's header, kept per Space on this device; its key
 * switches. Each view comes back where it was left (see SidebarViewRoute): the Inbox's tab or
 * the ask it still lists, Threads' thread while it exists. Else leaving the Inbox shows an open
 * ask's thread as a plain chat, or keeps the plain thread on screen.
 */
export function InboxViewSwitch(props: { readonly spaceId: string | null }) {
  const gt = useGT();
  const { inboxShortcuts } = useForkSettings();
  const inboxMode = useInboxMode();
  const [view, setView] = useSidebarView(props.spaceId);
  const { all, model, filter } = useInbox(inboxMode);
  const routeItem = useRouteInboxItem();
  const onInboxPage = useLocation({ select: (location) => location.pathname === INBOX_PATH });
  const navigate = useNavigate();
  const router = useRouter();
  const openItem = useOpenInboxItem();
  const choose = useStableCallback((next: "inbox" | "threads") => {
    if (next === view) return;
    const left = readSidebarViewRoute(props.spaceId);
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
    const threadRef = left.thread ? parseScopedThreadKey(left.thread) : null;
    const thread = threadRef === null ? null : readThreadShell(threadRef);
    if (threadRef !== null && thread && !thread.deletedAt && !thread.archivedAt) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: threadRef.environmentId, threadId: threadRef.threadId },
      });
      return;
    }
    if (onInboxPage) {
      void navigate({ to: "/" });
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
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat) return;
    if (!matchesInboxShortcut(event, inboxShortcuts, "switchView", navigator.platform)) return;
    if (!inboxKeyActs(event, "switchView", inboxShortcuts, { router })) return;
    event.preventDefault();
    choose(view === "inbox" ? "threads" : "inbox");
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the window's Inbox/Threads shortcut while the switch is shown
  useEffect(() => {
    if (!inboxMode) return;
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inboxMode, onKeyDown]);
  if (!inboxMode) return null;
  const count = model.needs.length;
  // The main list's picks narrow this count too; say so, with the total they hide from.
  const total = isInboxFilterActive(filter) ? all.needs.length : null;
  return (
    <div data-fork-space-slide className="px-1 pt-1.5 pb-0.5 not-pointer-fine:pt-5">
      <ToggleGroup
        aria-label={gt`Sidebar view`}
        aria-keyshortcuts={inboxAriaKeyShortcut(inboxShortcuts, "switchView", navigator.platform)}
        className="w-full"
        value={[view]}
        onValueChange={(values) => {
          const next = values[0];
          if (next === "inbox" || next === "threads") choose(next);
        }}
      >
        <Toggle
          value="inbox"
          className="flex-1"
          aria-label={
            total === null
              ? gt`Inbox, ${{ count }} need you`
              : gt`Inbox, ${{ count }} of ${{ total }} need you, filtered`
          }
        >
          <InboxIcon className="size-3.5" />
          <T context="sidebar view that lists what needs the user">Inbox</T>
          {total !== null ? (
            <InboxCountChip count={count} onAccent={view === "inbox"}>
              <span className="inline-flex items-center gap-0.5">
                <FilterIcon aria-hidden className="size-2.5" />
                {inboxCountLabel(count)}
              </span>
            </InboxCountChip>
          ) : count > 0 ? (
            <InboxCountChip count={count} onAccent={view === "inbox"} />
          ) : null}
        </Toggle>
        <Toggle value="threads" className="flex-1">
          <T context="sidebar view that lists threads">Threads</T>
        </Toggle>
      </ToggleGroup>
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
 * The sidebar beside the Inbox: links to the main list's tabs with their counts, and while an ask
 * is open, its tab's rows to jump between. Owns the keys that step through that tab.
 */
export function InboxSidebarNav() {
  const gt = useGT();
  const { all, model, filter } = useInbox(true);
  const filtered = isInboxFilterActive(filter);
  const tab = useRouteInboxTab();
  const routeItem = useRouteInboxItem();
  const routeThread = useThreadRouteRef();
  const onInboxPage = useLocation({ select: (location) => location.pathname === INBOX_PATH });
  const openItem = useOpenInboxItem();
  const openThread = useOpenInboxThread();
  const navigate = useNavigate();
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
    if (entry.kind === "item") void openItem(entry.row, { tab });
    else void openThread({ environmentId: entry.thread.environmentId, threadId: entry.thread.id });
  };
  const openTab = async (next: InboxTab) => {
    if (isMobile) setOpenMobile(false);
    await navigate({ to: INBOX_PATH, search: inboxTabSearch(next) });
    // The list's own focus runs as it opens on a tab; a link to the tab it shows needs this.
    focusInboxList();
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
    <div className="flex min-h-0 flex-1 flex-col px-1" data-fork-space-slide>
      <nav aria-label={gt`Inbox sections`} className="py-1">
        <SidebarMenu className="[&_button]:cursor-pointer">
          {INBOX_TABS.map((id) => {
            const count = inboxTabCount(model, id);
            const total = filtered ? inboxTabCount(all, id) : count;
            const closed = id === "closed";
            const active = tab === id && (onInboxPage || routeItem !== null);
            return (
              <Fragment key={id}>
                {closed ? (
                  <li aria-hidden className="mx-2 my-1 border-sidebar-border border-t" />
                ) : null}
                <SidebarMenuItem>
                  <SidebarMenuButton
                    size={closed ? "sm" : "default"}
                    isActive={active}
                    aria-current={onInboxPage && tab === id ? "page" : undefined}
                    onClick={() => void openTab(id)}
                  >
                    <span className="min-w-0 flex-1 truncate">{labels[id]}</span>
                    {total === 0 ? null : (
                      <InboxCountChip count={count} onAccent={active}>
                        {filtered ? <InboxCountOf count={count} total={total} /> : undefined}
                      </InboxCountChip>
                    )}
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </Fragment>
            );
          })}
          {filtered ? (
            <SidebarMenuItem>
              <SidebarMenuButton size="sm" onClick={() => void openTab(tab)}>
                <FilterIcon aria-hidden />
                <span className="min-w-0 flex-1 truncate text-sidebar-muted-foreground">
                  {gt`Filtered on the Inbox page`}
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ) : null}
        </SidebarMenu>
      </nav>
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
                "flex w-full min-w-0 cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                props.current && "bg-sidebar-row-selected text-sidebar-foreground",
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
