import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, ChevronRightIcon, MessagesSquareIcon } from "lucide-react";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { create } from "zustand";

import ChatMarkdown from "~/components/ChatMarkdown";
import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { queuedRunEditDraftId, type DraftId } from "~/composerDraftStore";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { cn, isMacPlatform } from "~/lib/utils";
import { useThreadShell } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { useNavigate } from "@tanstack/react-router";

import {
  boardItemDomain,
  findBoardItem,
  plainBoardText,
  rewriteBoardThreadLinks,
  type BoardItemRow,
} from "./board.logic";
import { BoardItemAnswer, boardAnswerSending } from "./BoardItemAnswer";
import { boardOverlayOpen } from "./boardPanel.logic";
import { boardItemTypeLabel } from "./boardRows";
import { useForkInboxActive } from "./InboxSidebar";
import type { ForkBoardAnswer } from "./inboxAnswer";
import {
  boardAnswerFingerprint,
  findBoardSentAnswer,
  readBoardSentAnswers,
  rememberBoardSentAnswer,
  useAnsweredBoardData,
  useBoardSentAnswers,
} from "./boardSentAnswers";
import {
  focusInboxList,
  toggleInboxConversation,
  useActiveSpaceViewKey,
  useInboxUiStore,
  useRouteInboxItem,
  useSidebarView,
} from "./inboxView";
import {
  inboxTargetMatchesRoute,
  resolveInboxItemTarget,
  useInboxAdvance,
  useInboxModel,
  useOpenInboxItem,
} from "./useInbox";

/** The composer's handle, as far as the Inbox uses it. */
interface InboxComposerHandle {
  readonly insertTextAtEnd: (
    text: string,
    options?: { ensureLeadingBoundary?: boolean },
  ) => boolean;
  readonly focusAtEnd: () => void;
}
type InboxComposerRef = RefObject<InboxComposerHandle | null>;

/**
 * The Inbox item ChatView shows over its thread: from the route's `inboxItem`, on the app's own
 * chat only (not a side panel or pop-out), while the active Space's sidebar shows its Inbox. Its
 * composer writes a draft of its own per item, so several items answered in one desk thread
 * never share text, nor touch the thread's own draft.
 */
export function useForkInboxRoute(input: {
  readonly enabled: boolean;
  readonly routeKind: "server" | "draft";
  readonly routeThreadRef: ScopedThreadRef;
}) {
  const itemKey = useRouteInboxItem();
  const inboxShown = useForkInboxActive(useActiveSpaceViewKey());
  const expandedKey = useInboxUiStore((state) => state.expandedKey);
  const sendRef = useRef<ForkBoardAnswer | null>(null);
  const advanceRef = useRef<((answeredKey: string) => void) | null>(null);
  if (!input.enabled || !inboxShown || itemKey === null) return null;
  return {
    itemKey,
    /** A new thread's draft has no history to show. */
    expanded: input.routeKind === "server" && expandedKey === itemKey,
    draftTarget:
      input.routeKind === "server"
        ? (queuedRunEditDraftId(input.routeThreadRef, `inbox:${itemKey}`) as DraftId)
        : null,
    sendRef,
    /** Opens the next item once one is answered; the composer bar keeps it current. */
    advanceRef,
  };
}

type ForkInboxRoute = NonNullable<ReturnType<typeof useForkInboxRoute>>;

/** Why the item can't take an answer here now, or null. */
type InboxAnswerBlock = "answered" | "working" | "sending" | "moved";

function inboxAnswerBlock(
  row: BoardItemRow,
  route: { readonly routeKind: "server" | "draft"; readonly threadRef: ScopedThreadRef },
  environments: Parameters<typeof resolveInboxItemTarget>[1],
): InboxAnswerBlock | null {
  if (findBoardSentAnswer(readBoardSentAnswers(), row.key, row.item) !== null) return "answered";
  if (row.item.status === "working") return "working";
  if (boardAnswerSending(row.key)) return "sending";
  if (!inboxTargetMatchesRoute(resolveInboxItemTarget(row, environments), route)) return "moved";
  return null;
}

/** The open item for one of the item view's parts; null while the board loads or once it closed. */
function useInboxItem(itemKey: string) {
  const board = useAnsweredBoardData();
  const [sentAnswers] = useBoardSentAnswers();
  const row = findBoardItem(board.data, itemKey);
  const sent = row === null ? null : findBoardSentAnswer(sentAnswers, itemKey, row.item);
  return { row, sent, loaded: board.data !== null };
}

/** Whether the card's answer buttons are on screen, which hides the Latest ask bar. */
const useCardVisibility = create<{ readonly visible: boolean }>(() => ({ visible: true }));

/** Opens a thread full screen in the Threads view, leaving the Inbox for this Space. */
function useOpenInThreads() {
  const navigate = useNavigate();
  const [, setView] = useSidebarView(useActiveSpaceViewKey());
  return (ref: ScopedThreadRef) => {
    setView("threads");
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    });
  };
}

function Age(props: { at: string | null }) {
  const relative = useRelativeTimeState(props.at);
  return relative.status === "relative" ? <span>{relative.label}</span> : null;
}

/** The item's ask, its domain, type and age, and the thread it came from. */
function InboxItemHeader(props: {
  readonly itemKey: string;
  readonly threadRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const { row } = useInboxItem(props.itemKey);
  const thread = useThreadShell(props.threadRef);
  const openInThreads = useOpenInThreads();
  if (row === null) return null;
  const domain = boardItemDomain(row.desk, row.item);
  const meta: Array<{ readonly key: string; readonly node: ReactNode }> = [];
  if (domain !== null) meta.push({ key: "domain", node: domain.label });
  meta.push({ key: "type", node: boardItemTypeLabel(row.item.type, gt) });
  if (row.item.checked !== null) meta.push({ key: "age", node: <Age at={row.item.checked} /> });
  return (
    <header data-fork-inbox-header className="flex min-w-0 flex-col gap-1">
      <h2 className="font-semibold text-base leading-snug">{plainBoardText(row.item.ask)}</h2>
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-muted-foreground text-xs">
        {meta.map((part, index) => (
          <Fragment key={part.key}>
            {index === 0 ? null : <span aria-hidden>·</span>}
            <span>{part.node}</span>
          </Fragment>
        ))}
        {thread !== null && props.threadRef !== null ? (
          <>
            <span aria-hidden>·</span>
            <button
              type="button"
              className="inline-flex min-w-0 cursor-pointer items-center gap-0.5 rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => openInThreads(props.threadRef!)}
            >
              <span className="truncate">
                <T context="inbox item header, followed by a thread title">from</T> {thread.title}
              </span>
              <ArrowUpRightIcon aria-hidden className="size-3 shrink-0" />
            </button>
          </>
        ) : null}
      </div>
    </header>
  );
}

/**
 * The item as the thread's last entry: its summary, details and folded sections, then its
 * answers (⌘1–⌘9) and where they go. A new thread's draft has no conversation to unfold.
 */
export function InboxItemCard(props: {
  readonly inbox: ForkInboxRoute;
  readonly threadRef: ScopedThreadRef;
  readonly routeKind: "server" | "draft";
  readonly composerRef: InboxComposerRef;
}) {
  const gt = useGT();
  const { itemKey } = props.inbox;
  const { row, loaded } = useInboxItem(itemKey);
  const expanded = useInboxUiStore((state) => state.expandedKey === itemKey);
  // Whether the answer buttons are on screen, for the Latest ask bar above the composer.
  const observeAnswers = useStableCallback((node: HTMLDivElement | null) => {
    if (node === null) return;
    const observer = new IntersectionObserver(
      ([entry]) => useCardVisibility.setState({ visible: entry?.isIntersecting ?? true }),
      { rootMargin: "0px 0px -120px 0px" },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      useCardVisibility.setState({ visible: true });
    };
  });
  if (row === null) {
    return (
      <div data-fork-inbox-card className="chat-content-lane py-4 text-muted-foreground text-sm">
        {loaded ? gt`This item is no longer on the board.` : gt`Loading the board…`}
      </div>
    );
  }
  const { item } = row;
  const environmentId = props.threadRef.environmentId;
  const mediaThreadRef = props.routeKind === "server" ? props.threadRef : undefined;
  const markdown = (text: string, inline = false) => (
    <ChatMarkdown
      inline={inline}
      text={rewriteBoardThreadLinks(text)}
      cwd={undefined}
      environmentId={environmentId}
      mediaThreadRef={mediaThreadRef}
    />
  );
  const details = item.details ?? item.body;
  const folds = item.details === null ? [] : item.folds;
  const isMac = isMacPlatform(navigator.platform);
  return (
    <article
      data-fork-inbox-card
      aria-label={gt`Board item`}
      className="chat-content-lane flex flex-col gap-3 py-4"
    >
      <InboxItemHeader
        itemKey={itemKey}
        threadRef={props.routeKind === "server" ? props.threadRef : null}
      />
      {props.routeKind === "server" ? (
        <div className="flex">
          <Button
            size="xs"
            variant="ghost-muted"
            aria-expanded={expanded}
            aria-keyshortcuts={isMac ? "Meta+E" : "Control+E"}
            onClick={() => toggleInboxConversation(itemKey)}
          >
            <MessagesSquareIcon />
            {expanded ? gt`Hide conversation` : gt`Show full conversation`}
            <Kbd className="ms-0.5">{isMac ? "⌘E" : "Ctrl+E"}</Kbd>
          </Button>
        </div>
      ) : null}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-xs/5">
        {item.summary === "" ? null : (
          <div className="text-sm leading-relaxed">{markdown(item.summary, true)}</div>
        )}
        {details.trim() === "" ? null : (
          <div className="border-border border-t pt-3 text-sm">{markdown(details)}</div>
        )}
        {folds.map((fold) => (
          <details key={fold.title} className="group/fold rounded-lg border border-border">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-3 py-2 font-medium text-muted-foreground text-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
              <ChevronRightIcon className="size-3.5 shrink-0 group-open/fold:rotate-90" />
              {fold.title}
            </summary>
            <div className="border-border border-t px-3 py-3">{markdown(fold.text)}</div>
          </details>
        ))}
        <div ref={observeAnswers}>
          <InboxAnswerButtons
            variant="card"
            row={row}
            inbox={props.inbox}
            threadRef={props.threadRef}
            routeKind={props.routeKind}
            composerRef={props.composerRef}
          />
        </div>
      </div>
    </article>
  );
}

/**
 * The item's answer buttons, for the card (numbered, with where answers go) and the Latest ask
 * bar. An item the bot is working on, or whose answers now go elsewhere, takes none here.
 */
function InboxAnswerButtons(props: {
  readonly variant: "card" | "bar";
  readonly row: BoardItemRow;
  readonly inbox: ForkInboxRoute;
  readonly threadRef: ScopedThreadRef;
  readonly routeKind: "server" | "draft";
  readonly composerRef: InboxComposerRef;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const openItem = useOpenInboxItem();
  const { row } = props;
  const block = inboxAnswerBlock(row, props, environments);
  if (block === "working") {
    return (
      <p className="text-muted-foreground text-xs">{gt`The bot is working on your answer.`}</p>
    );
  }
  if (block === "moved") {
    return (
      <p className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
        {gt`This item's answers go elsewhere now.`}
        <Button size="xs" variant="outline" onClick={() => void openItem(row, { replace: true })}>
          {gt`Open it there`}
        </Button>
      </p>
    );
  }
  const card = props.variant === "card";
  return (
    <BoardItemAnswer
      key={row.key}
      itemKey={row.key}
      item={row.item}
      desk={row.desk}
      markdownEnvironmentId={props.threadRef.environmentId}
      panelThreadRef={props.routeKind === "server" ? props.threadRef : null}
      optionsOnly={card}
      numbered={card}
      buttonsOnly={!card}
      onAddToDraft={(answer) => addAnswerToComposer(props.composerRef, answer)}
      onSent={() => props.inbox.advanceRef.current?.(row.key)}
      {...(card ? { onPickDestination: () => void openItem(row, { replace: true }) } : {})}
    />
  );
}

function addAnswerToComposer(composerRef: InboxComposerRef, answer: string): boolean {
  const composer = composerRef.current;
  if (composer === null) return false;
  if (!composer.insertTextAtEnd(answer, { ensureLeadingBoundary: true })) return false;
  composer.focusAtEnd();
  return true;
}

/** The collapsed item view: the card alone where the conversation would be. */
export function InboxItemPane(props: {
  readonly inbox: ForkInboxRoute;
  readonly threadRef: ScopedThreadRef;
  readonly routeKind: "server" | "draft";
  readonly composerRef: InboxComposerRef;
  readonly bottomInset: number;
}) {
  return (
    <div
      data-fork-inbox-pane
      className="chat-composer-lane absolute inset-0 z-[5] overflow-y-auto bg-background pt-2"
      style={{ paddingBottom: props.bottomInset + 16 }}
    >
      <InboxItemCard
        inbox={props.inbox}
        threadRef={props.threadRef}
        routeKind={props.routeKind}
        composerRef={props.composerRef}
      />
    </div>
  );
}

/**
 * Above the composer: the Latest ask bar while the card's answers are scrolled away. Owns the
 * item view's keys (⌘1–⌘9, ⌘E, Escape) and hands the composer the item to answer.
 */
export function InboxItemComposerBar(props: {
  readonly inbox: ForkInboxRoute;
  readonly threadRef: ScopedThreadRef;
  readonly routeKind: "server" | "draft";
  readonly composerRef: InboxComposerRef;
}) {
  const gt = useGT();
  const { itemKey } = props.inbox;
  const { row, sent } = useInboxItem(itemKey);
  const cardVisible = useCardVisibility((state) => state.visible);
  const advance = useInboxAdvance(useInboxModel(true));
  const thread = useThreadShell(props.routeKind === "server" ? props.threadRef : null);
  const { environments } = useEnvironments();

  const route = { routeKind: props.routeKind, threadRef: props.threadRef };
  const blockedReason = (answered: BoardItemRow) => (): string | null => {
    switch (inboxAnswerBlock(answered, route, environments)) {
      case "answered":
        return gt`This item is already answered.`;
      case "working":
        return gt`The bot is working on your answer.`;
      case "sending":
        return gt`This answer is still sending.`;
      case "moved":
        return gt`This item's answers go to another thread now. Open it again from the Inbox.`;
      case null:
        return null;
    }
  };
  const publish = useStableCallback((): ForkBoardAnswer | null =>
    row === null
      ? null
      : {
          itemKey: row.key,
          itemId: row.item.id,
          title: plainBoardText(row.item.ask),
          blockedReason: blockedReason(row),
          onSent: (answer) => {
            rememberBoardSentAnswer(row.key, {
              answer: answer.answer.trim() === "" ? gt`(see attached)` : answer.answer.trim(),
              fingerprint: boardAnswerFingerprint(row.item),
              sentAt: answer.sentAt,
              environmentId: answer.environmentId,
              threadId: answer.threadId,
            });
            advance(row.key);
          },
        },
  );
  const { sendRef, advanceRef } = props.inbox;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the composer's send and the card's buttons, which run outside React, the item they answer and what opens next
  useLayoutEffect(() => {
    sendRef.current = publish();
    advanceRef.current = advance;
    return () => {
      sendRef.current = null;
      advanceRef.current = null;
    };
  });

  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    const isMac = isMacPlatform(navigator.platform);
    const primary = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    if (primary && !event.altKey && !event.shiftKey) {
      const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
      if (digit !== undefined) {
        if (boardOverlayOpen(document)) return;
        if (document.activeElement?.closest("[data-composer-stash-drawer]")) return;
        // Ahead of the sidebar's ⌘1–9 thread jumps, even from the composer.
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        document
          .querySelector<HTMLElement>(`[data-fork-inbox-card] [data-board-option="${digit}"]`)
          ?.click();
        return;
      }
      if (event.code === "KeyE" && props.routeKind === "server") {
        event.preventDefault();
        if (!event.repeat) toggleInboxConversation(itemKey);
      }
    }
  });
  const onEscape = useStableCallback((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.isComposing) return;
    // ProseMirror prevents every Escape's default; the composer's own uses (closing a menu,
    // cancelling a held send) also stop it, so one that reaches here is free.
    const fromEditor = event.target instanceof Element && event.target.closest(".ProseMirror");
    if (event.defaultPrevented && !fromEditor) return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (boardOverlayOpen(document)) return;
    // Before upstream's Escape → thread.stop, which would stop the bot this item waits on, even
    // while sidebar search hides the list.
    event.preventDefault();
    focusInboxList();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the item view's document keys: ⌘1–9 and ⌘E in the capture phase, Escape after the focused widget had its turn
  useEffect(() => {
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("keydown", onEscape);
    };
  }, [onKeyDown, onEscape]);

  const showBar = row !== null && sent === null && !cardVisible;
  // The floating bar sits where the timeline's Scroll to end pill rests; lift the pill above it.
  const liftScrollToEnd = useStableCallback((node: HTMLDivElement | null) => {
    const canvas = node?.closest<HTMLElement>("[data-chat-canvas]");
    if (!node || !canvas) return;
    const stop = observeResize(node, () =>
      canvas.style.setProperty("--fork-inbox-ask-lift", `${node.offsetHeight + 6}px`),
    );
    return () => {
      stop();
      canvas.style.removeProperty("--fork-inbox-ask-lift");
    };
  });
  return (
    <div data-fork-inbox-composer-bar className="relative flex flex-col gap-1 pb-1.5">
      {/* Floats above the composer: growing it would re-follow the timeline to its end and
          bring the card, and so this bar's reason to show, straight back. */}
      {showBar ? (
        <div
          ref={liftScrollToEnd}
          role="region"
          aria-label={gt`Latest ask`}
          className="absolute inset-x-0 bottom-full mb-1.5 flex min-w-0 flex-col gap-1.5 rounded-xl border border-border bg-popover/95 px-3 py-2 shadow-sm backdrop-blur-sm"
        >
          <span className="truncate text-muted-foreground text-xs">
            <T context="inbox bar above the composer, followed by the item's question">
              Latest ask:
            </T>{" "}
            <span className="text-foreground">{plainBoardText(row.item.ask)}</span>
          </span>
          <InboxAnswerButtons
            variant="bar"
            row={row}
            inbox={props.inbox}
            threadRef={props.threadRef}
            routeKind={props.routeKind}
            composerRef={props.composerRef}
          />
        </div>
      ) : null}
      <RouteChip
        routeKind={props.routeKind}
        threadTitle={thread?.title ?? null}
        model={thread?.modelSelection.model ?? null}
      />
    </div>
  );
}

/**
 * Where the composer's answer goes: an existing thread keeps its own model, so the chip only
 * names it; a new thread's draft shows the normal model picker in the composer instead.
 */
// Its own background: the timeline scrolls under the composer overlay, around the input surface.
const ROUTE_CHIP_CLASS =
  "max-w-full self-start rounded-md bg-background px-1.5 py-0.5 text-muted-foreground text-xs";

function RouteChip(props: {
  readonly routeKind: "server" | "draft";
  readonly threadTitle: string | null;
  readonly model: string | null;
}) {
  const gt = useGT();
  if (props.routeKind === "server" && props.threadTitle === null) return null;
  if (props.routeKind !== "server") {
    return <span className={ROUTE_CHIP_CLASS}>{gt`↳ A new thread; pick its model below`}</span>;
  }
  return (
    <span className={cn(ROUTE_CHIP_CLASS, "flex min-w-0 items-center gap-1")}>
      <span className="truncate">↳ {props.threadTitle}</span>
      {props.model === null ? null : <span className="shrink-0">· {props.model}</span>}
    </span>
  );
}
