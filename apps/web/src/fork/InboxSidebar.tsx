import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ChevronRightIcon, InboxIcon } from "lucide-react";
import { useEffect, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { useSidebar } from "~/components/ui/sidebar";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useThreadRouteRef } from "~/hooks/useThreadRouteTarget";
import { cn } from "~/lib/utils";
import { isModelPickerOpen } from "~/modelPickerVisibility";
import { blockConfirmationShortcut, isInsideKeybindingCapture } from "~/shortcuts/dispatcher";
import { useThreadShell } from "~/state/entities";

import { boardItemDomain, parseBoardThreadHref, plainBoardText } from "./board.logic";
import { boardItemTypeLabel } from "./boardRows";
import { useForkSettings } from "./forkSettings";
import { inboxSequence, stepInbox, type InboxEntry, type InboxItemEntry } from "./inbox.logic";
import {
  inboxAriaKeyShortcut,
  inboxShortcutLabel,
  matchesInboxShortcut,
  type InboxShortcutId,
} from "./inboxShortcuts.logic";
import {
  INBOX_LIST_ATTRIBUTE,
  useInboxUiStore,
  useRouteInboxItem,
  useSidebarView,
} from "./inboxView";
import { useInboxModel, useOpenInboxItem, useOpenInboxThread } from "./useInbox";

/** Whether the shown Space's sidebar lists its Inbox instead of its threads. */
export function useForkInboxActive(spaceId: string | null): boolean {
  const { boardEnabled } = useForkSettings();
  const [view] = useSidebarView(spaceId);
  return boardEnabled && view === "inbox";
}

/**
 * `Inbox (n) | Threads` under the Space's header, kept per Space on this device; its key
 * (Settings, Keybindings, Inbox) switches. Leaving the Inbox shows an open item's thread as a
 * plain chat.
 */
export function InboxViewSwitch(props: { readonly spaceId: string | null }) {
  const gt = useGT();
  const { boardEnabled, inboxShortcuts } = useForkSettings();
  const [view, setView] = useSidebarView(props.spaceId);
  const model = useInboxModel(boardEnabled);
  const routeItem = useRouteInboxItem();
  const navigate = useNavigate();
  const choose = useStableCallback((next: "inbox" | "threads") => {
    if (next === view) return;
    setView(next);
    if (next !== "threads" || routeItem === null) return;
    void navigate({
      to: ".",
      search: (previous) => ({ ...previous, inboxItem: undefined }),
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

/** The Space's Inbox: Needs you, Replies, In flight and a folded Later, with the keys under it. */
export function InboxList() {
  const gt = useGT();
  const model = useInboxModel(true);
  const laterOpen = useInboxUiStore((state) => state.laterOpen);
  const routeItem = useRouteInboxItem();
  const routeThread = useThreadRouteRef();
  const openItem = useOpenInboxItem();
  const openThread = useOpenInboxThread();
  const { isMobile, setOpenMobile } = useSidebar();
  const { inboxShortcuts } = useForkSettings();
  const routeThreadKey = routeThread === null ? null : scopedThreadKey(routeThread);
  const currentKey =
    routeItem ??
    (routeThreadKey !== null && model.replies.some((entry) => entry.key === routeThreadKey)
      ? routeThreadKey
      : null);
  const sequence = inboxSequence(model, laterOpen);

  const open = (entry: InboxEntry) => {
    if (isMobile) setOpenMobile(false);
    if (entry.kind === "item") void openItem(entry.row);
    else void openThread({ environmentId: entry.thread.environmentId, threadId: entry.thread.id });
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
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-inbox-row]")];
    if (rows.length === 0) return;
    event.preventDefault();
    const index = rows.findIndex((row) => row === document.activeElement);
    const next =
      index < 0
        ? event.key === "ArrowDown"
          ? rows[0]
          : rows.at(-1)
        : rows[
            Math.min(rows.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)))
          ];
    next?.focus();
    next?.scrollIntoView({ block: "nearest" });
  };

  const empty =
    model.needs.length + model.replies.length + model.inflight.length + model.later.length === 0;
  const keyLabel = (id: InboxShortcutId) =>
    inboxShortcutLabel(inboxShortcuts, id, navigator.platform);
  const stepLabels = [keyLabel("previous"), keyLabel("next")].filter((label) => label !== null);

  return (
    <div className="flex min-h-0 flex-1 flex-col px-1" data-fork-space-slide>
      <div
        {...{ [INBOX_LIST_ATTRIBUTE]: "" }}
        role="group"
        aria-label={gt`Inbox`}
        tabIndex={-1}
        onKeyDown={onListKeyDown}
        className="flex flex-col gap-3 py-1.5 outline-none"
      >
        {empty ? (
          <p className="px-2 py-6 text-center text-sidebar-muted-foreground text-xs">
            <T>Nothing needs you here.</T>
          </p>
        ) : null}
        <InboxSection title={gt`Needs you`} count={model.needs.length}>
          {model.needs.map((entry) => (
            <InboxItemRow
              key={entry.key}
              entry={entry}
              current={currentKey === entry.key}
              onOpen={open}
            />
          ))}
        </InboxSection>
        <InboxSection title={gt`Replies`} count={model.replies.length}>
          {model.replies.map((entry) => (
            <InboxRow
              key={entry.key}
              current={currentKey === entry.key}
              title={entry.thread.title.trim() === "" ? gt`Untitled thread` : entry.thread.title}
              detail={gt`Reply waiting`}
              at={entry.at}
              onOpen={() => open(entry)}
            />
          ))}
        </InboxSection>
        <InboxSection title={gt`In flight`} count={model.inflight.length}>
          {model.inflight.map((entry) => (
            <InboxItemRow
              key={entry.key}
              entry={entry}
              current={currentKey === entry.key}
              onOpen={open}
              inFlight
            />
          ))}
        </InboxSection>
        {model.later.length === 0 ? null : (
          <section className="flex flex-col gap-0.5">
            <button
              type="button"
              aria-expanded={laterOpen}
              onClick={() => useInboxUiStore.setState({ laterOpen: !laterOpen })}
              className="flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-medium text-2xs text-sidebar-muted-foreground uppercase tracking-wide outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <ChevronRightIcon className={cn("size-3", laterOpen && "rotate-90")} />
              <T context="inbox section of items for later">Later</T>
              <span className="tabular-nums">{model.later.length}</span>
            </button>
            {laterOpen ? (
              <div role="list" aria-label={gt`Later`} className="flex flex-col gap-0.5">
                {model.later.map((entry) => (
                  <InboxItemRow
                    key={entry.key}
                    entry={entry}
                    current={currentKey === entry.key}
                    onOpen={open}
                  />
                ))}
              </div>
            ) : null}
          </section>
        )}
      </div>
      <footer
        aria-label={gt`Inbox keys`}
        className="mt-auto flex flex-wrap gap-x-2 gap-y-0.5 border-sidebar-border border-t px-2 pt-1.5 pb-1 text-2xs text-sidebar-muted-foreground"
      >
        <span>
          ↑↓ <T context="inbox key hint">move</T>
        </span>
        <span>
          ↵ <T context="inbox key hint">open</T>
        </span>
        <KeyHint label={keyLabel("answer")}>
          <T context="inbox key hint">answer</T>
        </KeyHint>
        <KeyHint label={keyLabel("conversation")}>
          <T context="inbox key hint">conversation</T>
        </KeyHint>
        <KeyHint label={stepLabels.length === 0 ? null : stepLabels.join(" ")}>
          <T context="inbox key hint">prev/next</T>
        </KeyHint>
        <KeyHint label={keyLabel("switchView")}>
          <T context="inbox key hint">threads</T>
        </KeyHint>
        <KeyHint label={keyLabel("back")}>
          <T context="inbox key hint">back to list</T>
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

function InboxSection(props: { title: string; count: number; children: React.ReactNode }) {
  if (props.count === 0) return null;
  return (
    <section aria-label={props.title} className="flex flex-col gap-0.5">
      <h3 className="flex items-center gap-1 px-2 py-0.5 font-medium text-2xs text-sidebar-muted-foreground uppercase tracking-wide">
        {props.title}
        <span className="tabular-nums">{props.count}</span>
      </h3>
      <div role="list" className="flex flex-col gap-0.5">
        {props.children}
      </div>
    </section>
  );
}

function InboxItemRow(props: {
  entry: InboxItemEntry;
  current: boolean;
  inFlight?: boolean;
  onOpen: (entry: InboxEntry) => void;
}) {
  const gt = useGT();
  const { item, desk } = props.entry.row;
  const domain = boardItemDomain(desk, item);
  const typeLabel = boardItemTypeLabel(item.type, gt);
  const sent = props.entry.sent;
  const answeredIn = !props.inFlight
    ? null
    : sent !== null
      ? { environmentId: sent.environmentId, threadId: sent.threadId }
      : item.thread === null
        ? null
        : parseBoardThreadHref(item.thread);
  const answeredThread = useThreadShell(
    answeredIn === null
      ? null
      : scopeThreadRef(
          EnvironmentId.make(answeredIn.environmentId),
          ThreadId.make(answeredIn.threadId),
        ),
  );
  const detail = props.inFlight
    ? `→ ${answeredThread?.title ?? desk.name}`
    : [domain?.label, typeLabel].filter(Boolean).join(" · ");
  return (
    <InboxRow
      current={props.current}
      title={plainBoardText(item.ask)}
      detail={detail}
      at={props.entry.at}
      onOpen={() => props.onOpen(props.entry)}
    />
  );
}

function InboxRow(props: {
  current: boolean;
  title: string;
  detail: string;
  at: string | null;
  onOpen: () => void;
}) {
  return (
    <div role="listitem" className="flex">
      <button
        type="button"
        data-inbox-row
        aria-current={props.current ? "page" : undefined}
        onClick={props.onOpen}
        className={cn(
          "flex w-full min-w-0 cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          props.current && "bg-sidebar-row-selected text-sidebar-foreground",
        )}
      >
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate font-medium text-sidebar-foreground text-sm">
            {props.title}
          </span>
          {props.at === null ? null : <InboxAge at={props.at} />}
        </span>
        <span className="truncate text-2xs text-sidebar-muted-foreground">{props.detail}</span>
      </button>
    </div>
  );
}

function InboxAge(props: { at: string }) {
  const relative = useRelativeTimeState(props.at);
  if (relative.status !== "relative") return null;
  return (
    <span className="shrink-0 text-2xs text-sidebar-muted-foreground tabular-nums">
      {relative.label}
    </span>
  );
}
