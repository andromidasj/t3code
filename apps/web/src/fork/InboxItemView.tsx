import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  AlarmClockIcon,
  ArrowUpRightIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  MessagesSquareIcon,
} from "lucide-react";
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
import { Menu, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { queuedRunEditDraftId, type DraftId } from "~/composerDraftStore";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { isEditableFocused } from "~/lib/editableFocus";
import { isModelPickerOpen } from "~/modelPickerVisibility";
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
import { BoardItemAnswer } from "./BoardItemAnswer";
import { boardAnswerSending } from "./boardAnswerSend";
import { boardOverlayOpen } from "./boardPanel.logic";
import { boardItemTypeLabel } from "./boardRows";
import { useForkSettings } from "./forkSettings";
import { inboxAskTab } from "./inbox.logic";
import { useScopedInboxItem } from "./InboxItemScope";
import { InboxMoveMenuItems } from "./InboxMoveMenu";
import {
  inboxAnswerFromEvent,
  inboxAriaKeyShortcut,
  inboxShortcutLabel,
  matchesInboxShortcut,
} from "./inboxShortcuts.logic";
import type { ForkBoardAnswer } from "./inboxAnswer";
import {
  boardAnswerFingerprint,
  boardSentAsk,
  findBoardSentAnswer,
  readAnsweredBoardData,
  readBoardSentAnswers,
  rememberBoardSentAnswer,
  useAnsweredBoardData,
  useBoardAnswerRoute,
  useBoardSentAnswers,
} from "./boardSentAnswers";
import {
  toggleInboxConversation,
  useActiveSpaceViewKey,
  useInboxUiStore,
  useSidebarView,
} from "./inboxView";
import {
  inboxTargetIsThread,
  resolveInboxItemTarget,
  useBackToInboxList,
  useInboxAdvance,
  useInboxModel,
  useMoveInboxAsk,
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
 * The Inbox item ChatView shows over its thread (see ForkInboxItemScope), on the app's own chat
 * only (not a side panel or pop-out). Its composer writes a draft of its own per item, so
 * several items answered in one desk thread never share text, nor touch the thread's own draft.
 */
export function useForkInboxRoute(input: {
  readonly enabled: boolean;
  readonly routeKind: "server" | "draft";
  readonly routeThreadRef: ScopedThreadRef;
}) {
  const itemKey = useScopedInboxItem();
  const expandedKey = useInboxUiStore((state) => state.expandedKey);
  const sendRef = useRef<ForkBoardAnswer | null>(null);
  const advanceRef = useRef<((answeredKey: string) => void) | null>(null);
  if (!input.enabled || input.routeKind !== "server" || itemKey === null) {
    return null;
  }
  return {
    itemKey,
    expanded: expandedKey === itemKey,
    draftTarget: queuedRunEditDraftId(input.routeThreadRef, `inbox:${itemKey}`) as DraftId,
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
  threadRef: ScopedThreadRef,
  environments: Parameters<typeof resolveInboxItemTarget>[1],
  override?: Parameters<typeof resolveInboxItemTarget>[2],
): InboxAnswerBlock | null {
  if (findBoardSentAnswer(readBoardSentAnswers(), row.key, row.item) !== null) return "answered";
  if (row.item.status === "working") return "working";
  if (boardAnswerSending(row.key)) return "sending";
  if (!inboxTargetIsThread(resolveInboxItemTarget(row, environments, override), threadRef)) {
    return "moved";
  }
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
function InboxItemHeader(props: { readonly itemKey: string; readonly threadRef: ScopedThreadRef }) {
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
        {thread !== null ? (
          <>
            <span aria-hidden>·</span>
            <button
              type="button"
              className="inline-flex min-w-0 cursor-pointer items-center gap-0.5 rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => openInThreads(props.threadRef)}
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
 * numbered answers and where they go.
 */
export function InboxItemCard(props: {
  readonly inbox: ForkInboxRoute;
  readonly threadRef: ScopedThreadRef;
  readonly composerRef: InboxComposerRef;
}) {
  const gt = useGT();
  const { itemKey } = props.inbox;
  const { row, loaded } = useInboxItem(itemKey);
  const expanded = useInboxUiStore((state) => state.expandedKey === itemKey);
  const { inboxShortcuts } = useForkSettings();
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
        {loaded ? gt`This ask is no longer on the board.` : gt`Loading the board…`}
      </div>
    );
  }
  const { item } = row;
  const environmentId = props.threadRef.environmentId;
  const markdown = (text: string, inline = false) => (
    <ChatMarkdown
      inline={inline}
      text={rewriteBoardThreadLinks(text)}
      cwd={undefined}
      environmentId={environmentId}
      threadRef={props.threadRef}
    />
  );
  const details = item.details ?? item.body;
  const folds = item.details === null ? [] : item.folds;
  const toggleLabel = inboxShortcutLabel(inboxShortcuts, "conversation", navigator.platform);
  return (
    <article
      data-fork-inbox-card
      aria-label={gt`Ask`}
      className="chat-content-lane flex flex-col gap-3 py-4"
    >
      <InboxItemHeader itemKey={itemKey} threadRef={props.threadRef} />
      <div className="flex flex-wrap gap-1">
        <InboxCardMoves row={row} />
        <Button
          size="xs"
          variant="ghost-muted"
          aria-expanded={expanded}
          aria-keyshortcuts={inboxAriaKeyShortcut(
            inboxShortcuts,
            "conversation",
            navigator.platform,
          )}
          onClick={() => toggleInboxConversation(itemKey)}
        >
          <MessagesSquareIcon />
          {expanded ? gt`Hide conversation` : gt`Show full conversation`}
          {toggleLabel === null ? null : <Kbd className="ms-0.5">{toggleLabel}</Kbd>}
        </Button>
      </div>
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
            composerRef={props.composerRef}
          />
        </div>
      </div>
    </article>
  );
}

/** Snooze ▸ and Park, or their ways back, for the open ask; none once the Inbox doesn't list it. */
function InboxCardMoves(props: { readonly row: BoardItemRow }) {
  const gt = useGT();
  const model = useInboxModel(true);
  const moveAsk = useMoveInboxAsk(model);
  const tab = inboxAskTab(model, props.row.key);
  if (tab === null || tab === "closed") return null;
  const place =
    tab === "parked" && model.notReady.some((entry) => entry.key === props.row.key)
      ? "notReady"
      : tab;
  return (
    <Menu>
      <MenuTrigger render={<Button size="xs" variant="ghost-muted" />}>
        <AlarmClockIcon />
        {place === "snoozed"
          ? gt`Snoozed`
          : place === "parked"
            ? gt({ context: "an inbox ask set aside" })`Parked`
            : gt`Snooze or park`}
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="start">
        <InboxMoveMenuItems place={place} onMove={(move) => void moveAsk(props.row, move)} />
      </MenuPopup>
    </Menu>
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
  readonly composerRef: InboxComposerRef;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const openItem = useOpenInboxItem();
  const { row } = props;
  // The destination the buttons send to, so a change from another window flips this at once.
  const [override] = useBoardAnswerRoute(row.key, row.item.thread);
  const block = inboxAnswerBlock(row, props.threadRef, environments, override);
  if (block === "working") {
    return (
      <p className="text-muted-foreground text-xs">{gt`The bot is working on your answer.`}</p>
    );
  }
  if (block === "moved") {
    return (
      <p className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
        {gt`This ask's answers go elsewhere now.`}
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
      panelThreadRef={props.threadRef}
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
        composerRef={props.composerRef}
      />
    </div>
  );
}

/**
 * Above the composer: the Latest ask bar while the card's answers are scrolled away. Owns the
 * item view's keys (answers, conversation, back to the list) and hands the composer the item to
 * answer.
 */
export function InboxItemComposerBar(props: {
  readonly inbox: ForkInboxRoute;
  readonly threadRef: ScopedThreadRef;
  readonly composerRef: InboxComposerRef;
}) {
  const gt = useGT();
  const { itemKey } = props.inbox;
  const { row, sent } = useInboxItem(itemKey);
  const cardVisible = useCardVisibility((state) => state.visible);
  const advance = useInboxAdvance(useInboxModel(true));
  const thread = useThreadShell(props.threadRef);
  const { environments } = useEnvironments();
  const { inboxShortcuts } = useForkSettings();
  const backToList = useBackToInboxList();

  // Reads the Board at send time: a detached send can run after a refresh closed the item.
  const blockedReason = (answeredKey: string) => (): string | null => {
    const latest = findBoardItem(readAnsweredBoardData(), answeredKey);
    if (latest === null) return gt`This ask is no longer on the board.`;
    switch (inboxAnswerBlock(latest, props.threadRef, environments)) {
      case "answered":
        return gt`This ask is already answered.`;
      case "working":
        return gt`The bot is working on your answer.`;
      case "sending":
        return gt`This answer is still sending.`;
      case "moved":
        return gt`This ask's answers go to another thread now. Open it again from the Inbox.`;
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
          blockedReason: blockedReason(row.key),
          onSent: (answer) => {
            rememberBoardSentAnswer(row.key, {
              answer: answer.answer.trim() === "" ? gt`(see attached)` : answer.answer.trim(),
              ...boardSentAsk(row.item),
              fingerprint: boardAnswerFingerprint(row.item),
              sentAt: answer.sentAt,
              environmentId: answer.environmentId,
              threadId: answer.threadId,
            });
            // Through the mounted item view, so a send that lands after it closed opens nothing.
            props.inbox.advanceRef.current?.(row.key);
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
    const platform = navigator.platform;
    const digit =
      inboxAnswerFromEvent(event, inboxShortcuts, platform) ??
      (isEditableFocused(event.target)
        ? null
        : inboxAnswerFromEvent(event, inboxShortcuts, platform, "quickAnswer"));
    if (digit !== null) {
      // The stash drawer keeps focus in the editor, so its being open is what counts.
      if (
        boardOverlayOpen(document) ||
        isModelPickerOpen() ||
        document.querySelector("[data-composer-stash-drawer]")
      ) {
        return;
      }
      // Ahead of the sidebar's thread jumps, even from the composer.
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      document
        .querySelector<HTMLElement>(`[data-fork-inbox-card] [data-board-option="${digit}"]`)
        ?.click();
      return;
    }
    if (matchesInboxShortcut(event, inboxShortcuts, "conversation", platform)) {
      event.preventDefault();
      if (!event.repeat) toggleInboxConversation(itemKey);
    }
  });
  const onEscape = useStableCallback((event: KeyboardEvent) => {
    if (event.isComposing) return;
    if (!matchesInboxShortcut(event, inboxShortcuts, "back", navigator.platform)) return;
    // ProseMirror prevents every Escape's default; the composer's own uses (closing a menu,
    // cancelling a held send) also stop it, so one that reaches here is free.
    const editorEscape =
      event.key === "Escape" &&
      event.target instanceof Element &&
      event.target.closest(".ProseMirror") !== null;
    if (event.defaultPrevented && !editorEscape) return;
    if (boardOverlayOpen(document)) return;
    // Before upstream's Escape → thread.stop, which would stop the bot this item waits on.
    event.preventDefault();
    backToList();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the item view's document keys: answers and the conversation toggle in the capture phase, back to the list after the focused widget had its turn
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
            composerRef={props.composerRef}
          />
        </div>
      ) : null}
      {thread === null ? null : (
        <span className={ROUTE_CHIP_CLASS}>
          <span className="truncate">↳ {thread.title}</span>
          <span className="shrink-0">· {thread.modelSelection.model}</span>
        </span>
      )}
    </div>
  );
}

// Where the composer's answer goes: the thread keeps its own model, so this only names it. Its
// own background, as the timeline scrolls under the composer overlay around the input surface.
const ROUTE_CHIP_CLASS =
  "flex min-w-0 max-w-full items-center gap-1 self-start rounded-md bg-background px-1.5 py-0.5 text-muted-foreground text-xs";
