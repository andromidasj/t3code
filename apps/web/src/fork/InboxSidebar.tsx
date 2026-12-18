import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { InboxIcon } from "lucide-react";
import { useEffect, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { isCommandPaletteOpen } from "~/commandPaletteBus";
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
import { cn } from "~/lib/utils";
import { isModelPickerOpen } from "~/modelPickerVisibility";
import { blockConfirmationShortcut, isInsideKeybindingCapture } from "~/shortcuts/dispatcher";

import { boardItemDomain, plainBoardText } from "./board.logic";
import { boardItemTypeLabel } from "./boardRows";
import { useForkSettings } from "./forkSettings";
import {
  inboxSequence,
  inboxTabCount,
  INBOX_TABS,
  stepInbox,
  type InboxEntry,
  type InboxTab,
} from "./inbox.logic";
import {
  inboxAriaKeyShortcut,
  inboxShortcutLabel,
  matchesInboxShortcut,
  type InboxShortcutId,
} from "./inboxShortcuts.logic";
import {
  INBOX_PATH,
  moveInboxFocus,
  useRouteInboxItem,
  useRouteInboxTab,
  useSidebarView,
} from "./inboxView";
import { useInboxModel, useOpenInboxItem, useOpenInboxThread } from "./useInbox";

export function useInboxTabLabels(): Readonly<Record<InboxTab, string>> {
  const gt = useGT();
  return {
    needs: gt({ context: "inbox tab of asks waiting on the user" })`Needs you`,
    inflight: gt({ context: "inbox tab of asks a bot is acting on" })`In progress`,
    closed: gt({ context: "inbox tab of finished asks" })`Closed`,
    snoozed: gt({ context: "inbox tab of asks that come back later" })`Snoozed`,
    parked: gt({ context: "inbox tab of asks set aside" })`Parked`,
  };
}

export function Age(props: { at: string }) {
  const relative = useRelativeTimeState(props.at);
  return relative.status === "relative" ? <>{relative.label}</> : null;
}

/** Whether the shown Space's sidebar lists its Inbox instead of its threads. */
export function useForkInboxActive(spaceId: string | null): boolean {
  const { boardEnabled } = useForkSettings();
  const [view] = useSidebarView(spaceId);
  return boardEnabled && view === "inbox";
}

/**
 * `Inbox (n) | Threads` under the Space's header, kept per Space on this device; its key
 * (Settings, Keybindings, Inbox) switches. The Inbox opens on its main list unless an ask is
 * open; leaving it shows an open ask's thread as a plain chat, and leaves the main list.
 */
export function InboxViewSwitch(props: { readonly spaceId: string | null }) {
  const gt = useGT();
  const { boardEnabled, inboxShortcuts } = useForkSettings();
  const [view, setView] = useSidebarView(props.spaceId);
  const model = useInboxModel(boardEnabled);
  const routeItem = useRouteInboxItem();
  const onInboxPage = useLocation({ select: (location) => location.pathname === INBOX_PATH });
  const navigate = useNavigate();
  const choose = useStableCallback((next: "inbox" | "threads") => {
    if (next === view) return;
    setView(next);
    if (next === "inbox") {
      if (routeItem === null && !onInboxPage) void navigate({ to: INBOX_PATH });
      return;
    }
    if (onInboxPage) {
      void navigate({ to: "/" });
      return;
    }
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
    event.preventDefault();
    choose(view === "inbox" ? "threads" : "inbox");
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the window's Inbox/Threads shortcut while the switch is shown
  useEffect(() => {
    if (!boardEnabled) return;
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [boardEnabled, onKeyDown]);
  if (!boardEnabled) return null;
  const count = model.needs.length;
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
        <Toggle value="inbox" className="flex-1" aria-label={gt`Inbox, ${{ count }} need you`}>
          <InboxIcon className="size-3.5" />
          <T context="sidebar view that lists what needs the user">Inbox</T>
          {count > 0 ? (
            <span className="text-muted-foreground tabular-nums">
              ({count > 99 ? "99+" : count})
            </span>
          ) : null}
        </Toggle>
        <Toggle value="threads" className="flex-1">
          <T context="sidebar view that lists threads">Threads</T>
        </Toggle>
      </ToggleGroup>
    </div>
  );
}

/**
 * The sidebar beside the Inbox: links to the main list's tabs with their counts, and while an ask
 * is open, its tab's rows to jump between. Owns the keys that step through that tab.
 */
export function InboxSidebarNav() {
  const gt = useGT();
  const model = useInboxModel(true);
  const tab = useRouteInboxTab();
  const routeItem = useRouteInboxItem();
  const routeThread = useThreadRouteRef();
  const onInboxPage = useLocation({ select: (location) => location.pathname === INBOX_PATH });
  const openItem = useOpenInboxItem();
  const openThread = useOpenInboxThread();
  const navigate = useNavigate();
  const labels = useInboxTabLabels();
  const { isMobile, setOpenMobile } = useSidebar();
  const { inboxShortcuts } = useForkSettings();
  const sequence = inboxSequence(model, tab);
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
  const openTab = (next: InboxTab) => {
    if (isMobile) setOpenMobile(false);
    void navigate({ to: INBOX_PATH, search: next === "needs" ? {} : { inboxTab: next } });
  };

  const onStepKey = useStableCallback((event: KeyboardEvent) => {
    const platform = navigator.platform;
    const step = matchesInboxShortcut(event, inboxShortcuts, "next", platform)
      ? 1
      : matchesInboxShortcut(event, inboxShortcuts, "previous", platform)
        ? -1
        : null;
    if (step === null) return;
    // The same owners the sidebar's thread.previous/next yield to.
    if (event.defaultPrevented || event.repeat || isCommandPaletteOpen() || isModelPickerOpen()) {
      return;
    }
    if (isInsideKeybindingCapture(event.target) || blockConfirmationShortcut(event)) return;
    // Captured ahead of thread.previous/next, which keep these keys outside the Inbox.
    event.preventDefault();
    event.stopPropagation();
    const nextKey = stepInbox(sequence, currentKey, step);
    const entry = sequence.find((candidate) => candidate.key === nextKey);
    if (entry !== undefined) open(entry);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the Inbox's previous/next keys on the window, ahead of upstream's thread.previous/next, while the Inbox is shown
  useEffect(() => {
    window.addEventListener("keydown", onStepKey, { capture: true });
    return () => window.removeEventListener("keydown", onStepKey, { capture: true });
  }, [onStepKey]);

  const onListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const platform = navigator.platform;
    const step = matchesInboxShortcut(event, inboxShortcuts, "listDown", platform)
      ? 1
      : matchesInboxShortcut(event, inboxShortcuts, "listUp", platform)
        ? -1
        : null;
    if (step !== null && moveInboxFocus(event.currentTarget, step)) event.preventDefault();
  };

  const keyLabel = (id: InboxShortcutId) =>
    inboxShortcutLabel(inboxShortcuts, id, navigator.platform);
  const pairLabel = (a: InboxShortcutId, b: InboxShortcutId) => {
    const pair = [keyLabel(a), keyLabel(b)].filter((label) => label !== null);
    return pair.length === 0 ? null : pair.join(" ");
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col px-1" data-fork-space-slide>
      <nav aria-label={gt`Inbox sections`} className="py-1">
        <SidebarMenu className="[&_button]:cursor-pointer">
          {INBOX_TABS.map((id) => {
            const count = inboxTabCount(model, id);
            return (
              <SidebarMenuItem key={id}>
                <SidebarMenuButton
                  isActive={tab === id && (onInboxPage || routeItem !== null)}
                  aria-current={onInboxPage && tab === id ? "page" : undefined}
                  onClick={() => openTab(id)}
                >
                  <span className="min-w-0 flex-1 truncate">{labels[id]}</span>
                  {count === null || count === 0 ? null : (
                    <span className="text-sidebar-muted-foreground text-xs tabular-nums">
                      {count > 99 ? "99+" : count}
                    </span>
                  )}
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </nav>
      {routeItem === null ? null : (
        <div
          role="list"
          aria-label={labels[tab]}
          onKeyDown={onListKeyDown}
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
      </footer>
    </div>
  );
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
      : entry.thread.title.trim() === ""
        ? gt`Untitled thread`
        : entry.thread.title;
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
