import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { formatModelSlugName } from "@t3tools/shared/model";
import { T, useGT, useMessages } from "gt-react";
import {
  AlarmClockIcon,
  ArrowUpRightIcon,
  BotIcon,
  ChevronDownIcon,
  CheckIcon,
  CopyIcon,
  EllipsisIcon,
  MessagesSquareIcon,
  ReplyIcon,
  XIcon,
} from "lucide-react";
import {
  type RefCallback,
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
  type ComponentProps,
} from "react";
import { create } from "zustand";

import { useComposerHandleContext } from "~/composerHandleContext";
import ChatMarkdown from "~/components/ChatMarkdown";
import { AssistantSelectionToolbar } from "~/components/chat/AssistantSelectionToolbar";
import type { ComposerBannerStackItem } from "~/components/chat/ComposerBannerStack";
import type { TimelineViewport } from "~/components/chat/timelineViewport";
import { ContextChip, ContextChipLabel } from "~/components/ContextChip";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { toastManager } from "~/components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { queuedRunEditDraftId, type DraftId } from "~/composerDraftStore";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { useClientSettings } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  useProject,
  useProjects,
  useQuietThreadProjection,
  useQuietThreadShells,
  useThreadShell,
} from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { useProjectIconFallbacks } from "~/state/projects";
import { textDirection } from "~/textDirection";
import { useRouter } from "@tanstack/react-router";

import { askCitationMessageId } from "./askCitation";
import { AskQuestions } from "./AskQuestions";
import { AskReturnedFolds, AskReturnedText, AskText } from "./AskReturned";
import { AskBotTurn, AskFold, AskRounds, AskTurnLine } from "./AskTurns";
import { askReturnMark, askBack, askOpenRound, askReply } from "./askTurns.logic";
import { askDetails, splitAskQuestions } from "./askQuestions.logic";
import {
  askTextRevision,
  boardItemDomain,
  boardTodayContext,
  findBoardItem,
  findDeskThreadRef,
  plainBoardText,
  rewriteBoardThreadLinks,
  type BoardItemRow,
} from "./board.logic";
import {
  boardAnswerMessage,
  boardAnswerPreview,
  boardItemAnswers,
  boardRoutingRefs,
} from "./boardAnswer.logic";
import { answerPlaceName, confirmUncheckedAnswer } from "./boardAnswerSend";
import { BoardItemAnswer } from "./BoardItemAnswer";
import { BoardNotReadyNote } from "./BoardItemDetailPanel";
import { AskBoardLinks } from "./BoardItemLink";
import { rewriteAskItemLinks, type AskItemTarget } from "./boardLinks";
import { boardItemTypeLabel } from "./boardRows";
import { useForkSettings } from "./forkSettings";
import {
  inboxMovePlace,
  inboxSequence,
  isAsleep,
  isInboxAskInProgress,
  queuedAnswerRevision,
  stepInbox,
} from "./inbox.logic";
import {
  INBOX_CARD_CLASS,
  InboxDetailToolbar,
  InboxToolbarSteps,
  InboxToolbarButton,
} from "./InboxDetailToolbar";
import { useInboxShown, useScopedInboxItem } from "./InboxItemScope";
import { inboxKeyActs } from "./inboxKeys";
import { InboxMoveMenuItems } from "./InboxMoveMenu";
import { inboxThreadTitle } from "./InboxSidebar";
import {
  inboxDigitFromEvent,
  inboxAriaKeyShortcut,
  inboxShortcutLabel,
  matchesInboxShortcut,
} from "./inboxShortcuts.logic";
import type { ForkBoardAnswer } from "./inboxAnswer";
import {
  boardSentAsk,
  boardSentMessages,
  findBoardSentAnswer,
  type BoardSentAnswer,
  type BoardSentAnswers,
  type BoardStandingAnswer,
  readAnsweredBoardData,
  rememberBoardMessage,
  reviseBoardSentAnswer,
  useAnsweredBoardData,
  useBoardAnswerRoute,
} from "./boardSentAnswers";
import { useBoardThreads } from "./boardThreads";
import { clearBoardNewThreadChoice } from "./boardNewThread";
import {
  INBOX_PATH,
  readActiveSpaceViewKey,
  inboxScrollPlace,
  rememberInboxFocus,
  inboxReadMark,
  isInboxAskUnread,
  useInboxSplit,
  rememberInboxOpened,
  rememberInboxScroll,
  takeInboxScroll,
  toggleInboxConversation,
  useRouteInboxTab,
} from "./inboxView";
import { useInboxOpened } from "./inboxOpened";
import { releaseSentAnswerPlace, useInboxReplyHere } from "./inboxReply";
import { ASK_LINK_CLASS, SentAnswerLink, SentTime } from "./SentAnswerLink";
import { useInboxUiStore } from "./inboxUiStore";
import { askFileFolder, openInboxFile } from "./InboxFileTab";
import { useInboxPanelLink } from "./InboxRightPanel";
import {
  inboxMessageBlock,
  inboxAskThreadWaits,
  inboxItemThread,
  resolveInboxItemTarget,
  scopedLinkRef,
  useBackToInboxList,
  useInboxAdvanceWithNotice,
  useInboxAnswerBlock,
  useInboxMessageBlock,
  useInboxModel,
  useInboxStepKeys,
  useSearchedInboxModel,
  useMoveInboxAsk,
  useOpenInboxEntry,
  useOpenInboxItem,
  useOpenThread,
  useOpenLastAnswerKey,
} from "./useInbox";

/** The composer's handle, as far as the Inbox uses it. */
interface InboxComposerHandle {
  readonly insertTextAtEnd: (
    text: string,
    options?: { ensureLeadingBoundary?: boolean },
  ) => boolean;
  readonly focusAtEnd: () => void;
  readonly getSendContext: () => { readonly answeringPendingUserInput: boolean };
}
type InboxComposerRef = RefObject<InboxComposerHandle | null>;

/** What a chat in the Split layout's panel shows of the Inbox: an ask over its thread, or a request. */
export interface ForkInboxPane {
  readonly itemKey: string | null;
  readonly requestKey: string | null;
}

/**
 * The Inbox item ChatView shows over its thread: the Split layout's (`pane`), else the route's (see
 * ForkInboxItemScope), on the app's own chat only (not a side chat or pop-out). Its composer writes a draft of its own per item, so
 * several items answered in one desk thread never share text, nor touch the thread's own draft.
 */
export function useForkInboxRoute(input: {
  readonly enabled: boolean;
  readonly routeKind: "server" | "draft";
  readonly routeThreadRef: ScopedThreadRef;
  readonly pane: ForkInboxPane | undefined;
}) {
  const scopedItem = useScopedInboxItem();
  const itemKey = input.pane === undefined ? scopedItem : input.pane.itemKey;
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

/**
 * The open item for one of the item view's parts; null while the board loads, once it closed, or
 * without one (`itemKey` null), which reads nothing.
 */
function useInboxItem(itemKey: string | null) {
  const board = useAnsweredBoardData(itemKey !== null);
  const row = itemKey === null ? null : findBoardItem(board.data, itemKey);
  const sent = row === null ? null : findBoardSentAnswer(board.sent, row.key, row.item);
  return { row, sent, sentAnswers: board.sent, loaded: board.data !== null };
}

/** A card-alone ask's key while its reply field is shown, so a file's quote has somewhere to go. */
export function useAnswerableAskKey(itemKey: string | null): string | null {
  const { row, sent } = useInboxItem(itemKey);
  return row === null || isInboxAskInProgress(row.item, sent) ? null : row.key;
}

/** Marks the ask a card shows as read on this device, as it reads now. */
export function useMarkInboxAskRead(row: BoardItemRow | null) {
  const opened = useInboxOpened();
  const unread = row !== null && isInboxAskUnread(opened, row.key, row.item);
  const readMark = row === null ? null : `${row.key} ${inboxReadMark(row.item)}`;
  const markRead = useStableCallback(() => {
    if (row !== null) rememberInboxOpened(row.key, row.item);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an ask counts as read once its card is on screen, not when a way in asked for it, and stays read while its bot hands it back
  useEffect(() => {
    if (readMark !== null && unread) markRead();
  }, [markRead, readMark, unread]);
}

/**
 * The answer the open ask's "Sent to" bar names, so a wrong answer can be stopped in its thread:
 * the ask answered just before, right after the Inbox advanced here from it (sentNotice).
 */
function useSentBarAnswer(itemKey: string): BoardSentAnswer | null {
  const { sentAnswers } = useInboxItem(itemKey);
  const notice = useInboxUiStore((state) => state.sentNotice);
  return notice !== null && notice.href !== null && notice.nextKey === itemKey
    ? (sentAnswers[notice.answeredKey] ?? null)
    : null;
}

/** The answer the last-answer key opens: the newer of the bar's and this ask's own, else (null) the last one. */
function useKeyedAnswer(itemKey: string): BoardStandingAnswer | null {
  const { sent } = useInboxItem(itemKey);
  const previous = useSentBarAnswer(itemKey);
  return previous !== null && (sent === null || previous.sentAt > sent.sentAt) ? previous : sent;
}

/** Whether the card's answers show in full above the composer, which hides the Latest ask bar. */
const useCardVisibility = create<{ readonly visible: boolean }>(() => ({ visible: true }));

function Age(props: { at: string | null }) {
  const relative = useRelativeTimeState(props.at);
  return relative.status === "relative" ? <span>{relative.label}</span> : null;
}

/**
 * The item's ask, its domain, type and age, and where it came from: the thread it names, else
 * its desk, never the thread its answers happen to go to.
 */
export function InboxItemHeader(props: { readonly itemKey: string }) {
  const gt = useGT();
  const { row } = useInboxItem(props.itemKey);
  const ownRef = row === null ? null : scopedLinkRef(row.item.thread);
  const thread = useThreadShell(ownRef);
  const openThread = useOpenThread();
  if (row === null) return null;
  const domain = boardItemDomain(row.desk, row.item);
  const meta: Array<{ readonly key: string; readonly node: ReactNode }> = [];
  if (domain !== null) meta.push({ key: "domain", node: domain.label });
  meta.push({ key: "type", node: boardItemTypeLabel(row.item.type, gt) });
  // The turn line above, when it shows, says since when.
  if (row.item.checked !== null && row.item.turn !== "bot" && askReply(row.item) === null)
    meta.push({ key: "age", node: <Age at={row.item.checked} /> });
  return (
    <header data-fork-inbox-header className="flex min-w-0 flex-col gap-1">
      <h2 className="font-semibold text-base leading-snug">{plainBoardText(row.item.ask)}</h2>
      <AskTurnLine item={row.item} desk={row.desk} />
      <div
        data-ask-chrome
        className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-muted-foreground text-xs"
      >
        {meta.map((part, index) => (
          <Fragment key={part.key}>
            {index === 0 ? null : <span aria-hidden>·</span>}
            <span>{part.node}</span>
          </Fragment>
        ))}
        <span aria-hidden>·</span>
        {ownRef !== null && thread !== null ? (
          <button
            type="button"
            className="inline-flex min-w-0 cursor-pointer items-center gap-0.5 rounded-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            onClick={() => void openThread(ownRef)}
          >
            <span className="truncate">
              <T context="inbox item header, followed by a thread title">from</T> {thread.title}
            </span>
            <ArrowUpRightIcon aria-hidden className="size-3 shrink-0" />
          </button>
        ) : (
          <span className="truncate">
            {gt({
              context: "inbox item header, followed by the name of the bot desk it came from",
            })`from ${{ desk: row.desk.name }}`}
          </span>
        )}
      </div>
    </header>
  );
}

/**
 * The toolbar over an open ask: Snooze, its thread's conversation, and under ••• its ID (which
 * answers name it by) and its thread as a plain chat. `threadRef` is the thread it shows over.
 */
export function InboxAskToolbar(props: {
  readonly itemKey: string;
  readonly threadRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const { itemKey, threadRef } = props;
  const { row, sentAnswers } = useInboxItem(itemKey);
  const tab = useRouteInboxTab();
  const backToList = useBackToInboxList();
  const openThread = useOpenThread();
  const expanded = useInboxUiStore((state) => state.expandedKey === itemKey);
  const { copyToClipboard } = useCopyToClipboard<string>({
    onCopy: (askId) => toastManager.add({ type: "success", title: gt`Copied`, description: askId }),
  });
  const conversationLabel = expanded ? gt`Hide conversation` : gt`Show full conversation`;
  return (
    <InboxDetailToolbar tab={tab} onBack={backToList} steps={<InboxAskSteps itemKey={itemKey} />}>
      {row === null ? null : (
        <>
          <InboxCardMoves row={row} threadRef={threadRef} sent={sentAnswers} />
          {threadRef === null ? null : (
            <InboxToolbarButton
              label={conversationLabel}
              shortcut="conversation"
              size="xs"
              aria-expanded={expanded}
              onClick={() => toggleInboxConversation(itemKey)}
            >
              <MessagesSquareIcon />
              <span className="@max-lg/detail-toolbar:sr-only">{conversationLabel}</span>
            </InboxToolbarButton>
          )}
          <Menu>
            <MenuTrigger
              render={<Button size="icon-xs" variant="ghost-muted" aria-label={gt`More`} />}
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => copyToClipboard(row.item.id, row.item.id)}>
                <CopyIcon />
                {gt`Copy ID`}
              </MenuItem>
              {threadRef === null ? null : (
                <MenuItem onClick={() => void openThread(threadRef)}>
                  <ArrowUpRightIcon />
                  {gt`Open thread`}
                </MenuItem>
              )}
            </MenuPopup>
          </Menu>
        </>
      )}
    </InboxDetailToolbar>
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
  /** What the composer covers of the card's scroller, from its bottom. */
  readonly bottomInset?: number;
  /** The thread waits on an approval whose controls only its conversation shows. */
  readonly pendingApproval?: boolean;
  /** The thread shows a provider question, which owns the composer and its digit keys. */
  readonly pendingQuestion: boolean;
}) {
  const gt = useGT();
  const { itemKey } = props.inbox;
  const { row, sentAnswers, loaded } = useInboxItem(itemKey);
  useMarkInboxAskRead(row);
  useInboxReplyHere(row, props.threadRef);
  const messageBlock = useInboxMessageBlock(row, props.threadRef, sentAnswers);
  const expanded = useInboxUiStore((state) => state.expandedKey === itemKey);
  const { bottomInset = 0 } = props;
  // The composer floats over the timeline, so only what clears it counts as shown.
  const observeAnswers = (node: HTMLElement | null) => {
    if (node === null) return;
    const observer = new IntersectionObserver(
      (entries) => useCardVisibility.setState({ visible: entries.at(-1)!.isIntersecting }),
      {
        root: node.closest("[data-fork-inbox-pane], .messages-timeline-scroll"),
        rootMargin: `0px 0px -${bottomInset}px 0px`,
        // Short of 1, which a fraction of a pixel can keep a fully shown element from reaching.
        threshold: 0.98,
      },
    );
    observer.observe(node);
    return () => observer.disconnect();
  };
  const resetVisibility = useStableCallback((node: HTMLDivElement | null) =>
    node === null ? undefined : () => useCardVisibility.setState({ visible: true }),
  );
  if (row === null) {
    return (
      <div data-fork-inbox-card className="chat-content-lane py-4 text-muted-foreground text-sm">
        {loaded ? gt`This ask is no longer on the board.` : gt`Loading the board…`}
      </div>
    );
  }
  const content = (
    <>
      <InboxItemHeader itemKey={itemKey} />
      <div className={INBOX_CARD_CLASS}>
        <InboxAskBody
          row={row}
          environmentId={props.threadRef.environmentId}
          threadRef={props.threadRef}
        >
          {props.pendingApproval && !expanded ? (
            <p
              data-ask-chrome
              className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs"
            >
              {gt`This thread is waiting for your approval.`}
              <Button size="xs" variant="outline" onClick={() => toggleInboxConversation(itemKey)}>
                {gt`Show conversation`}
              </Button>
            </p>
          ) : null}
          <div ref={resetVisibility} data-ask-chrome>
            <InboxAnswerButtons
              answersRef={observeAnswers}
              row={row}
              sent={sentAnswers}
              inbox={props.inbox}
              threadRef={props.threadRef}
              composerRef={props.composerRef}
              pendingQuestion={props.pendingQuestion}
            />
          </div>
        </InboxAskBody>
      </div>
    </>
  );
  const messageId = askCitationMessageId(row);
  // Its text is citable, as a reply's is, while the composer below takes a message on it.
  const citationSource =
    messageBlock === null && !props.pendingQuestion
      ? {
          "data-assistant-citation-source": messageId,
          "data-assistant-citation-environment": props.threadRef.environmentId,
          "data-assistant-citation-thread": props.threadRef.threadId,
        }
      : {};
  return (
    <article
      {...(expanded ? { ref: (node: HTMLElement | null) => showExpandedAsk(node, itemKey) } : {})}
      {...citationSource}
      data-fork-inbox-card
      data-ask-message={messageId}
      // Where a click on a quote of it puts focus.
      tabIndex={-1}
      aria-label={gt`Ask`}
      className="chat-content-lane flex flex-col gap-3 py-4 outline-none"
    >
      {expanded ? (
        // Under the conversation, its own surface keeps the ask from reading as a chat message.
        <div className="flex flex-col gap-1.5">
          <p
            data-ask-chrome
            className="px-1 font-medium text-2xs text-muted-foreground uppercase tracking-wide"
          >
            <T context="label above the user's open ask, under the thread's conversation">
              Your ask
            </T>
          </p>
          <div className="flex flex-col gap-3 rounded-2xl border border-primary/20 bg-primary/4 p-4 dark:bg-primary/8">
            {content}
          </div>
        </div>
      ) : (
        content
      )}
    </article>
  );
}

/** Details up to this long, a few lines, read in place where longer ones fold. */
const SHORT_DETAILS = 280;

/**
 * An ask's text on its card, with its links opening beside it (`panelRef` for one with no thread).
 * `children`, its answers, go under that text, and above it while its bot has the ask.
 */
export function InboxAskBody(props: {
  readonly row: BoardItemRow;
  /** Where its links open; the thread it shows over, if any. */
  readonly environmentId: EnvironmentId | null;
  readonly threadRef: ScopedThreadRef | undefined;
  /** The page's own right panel, for an ask without a thread or beside a list. */
  readonly panelRef?: ScopedThreadRef | null;
  /** Folds long details, for one of several open in a list. */
  readonly foldsDetails?: boolean;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { item, desk } = props.row;
  const panelRef = props.panelRef ?? props.threadRef ?? null;
  const linkClicks = useInboxPanelLink(panelRef);
  const folder = askFileFolder(item.path);
  const resolved = new Map<string, AskItemTarget>();
  const askLinks = {
    environmentId: desk.environmentId ?? null,
    resolved,
    open: (target: AskItemTarget) => {
      if (panelRef !== null) {
        useRightPanelStore
          .getState()
          .openBoard(panelRef, { itemKey: target.key, itemDone: target.done, scope: null });
      }
    },
  };
  // Its files are the desk's, on the desk's own machine in whichever panel hosts the ask, even when
  // its answers go to a thread on another machine.
  const projects = useProjects();
  const threads = useQuietThreadShells();
  const { environmentId: deskEnvironment, mediaThread } = boardTodayContext(
    desk,
    findDeskThreadRef(desk, projects, threads),
    threads,
    props.environmentId,
  );
  const filesEnvironmentId =
    deskEnvironment === null ? undefined : EnvironmentId.make(deskEnvironment);
  const onOpenFile =
    panelRef === null || folder === null || filesEnvironmentId === undefined
      ? undefined
      : (path: string, line: number | undefined) =>
          openInboxFile(panelRef, filesEnvironmentId, folder, path, line);
  const markdown = (text: string, inline = false) => (
    <ChatMarkdown
      inline={inline}
      text={rewriteAskItemLinks(rewriteBoardThreadLinks(text), desk, resolved)}
      cwd={folder ?? undefined}
      environmentId={props.environmentId ?? undefined}
      threadRef={props.threadRef}
      filesEnvironmentId={filesEnvironmentId}
      mediaThreadRef={
        mediaThread === null
          ? undefined
          : scopeThreadRef(
              EnvironmentId.make(mediaThread.environmentId),
              ThreadId.make(mediaThread.threadId),
            )
      }
      pullRequestPanelRef={props.panelRef ?? undefined}
      onOpenFileInPanel={onOpenFile}
      // A linked ask stays a link: an inline card would answer it outside this Space's Inbox.
      boardItemCards={false}
    />
  );
  const { details, questions } = splitAskQuestions(askDetails(item));
  const folds = item.details === null ? [] : item.folds;
  const returned = askBack(item);
  const open = askOpenRound(item);
  const earlier = open?.earlier ?? [];
  const foldsDetails =
    props.foldsDetails === true && item.summary !== "" && details.length > SHORT_DETAILS;
  const text = (
    <>
      <AskText
        summary={item.summary}
        details={foldsDetails ? "" : details}
        renderMarkdown={markdown}
      />
      {foldsDetails ? <AskFold title={gt`Details`}>{markdown(details)}</AskFold> : null}
      {folds.map((fold) => (
        <AskFold key={fold.title} title={fold.title}>
          {markdown(fold.text)}
        </AskFold>
      ))}
      <AskQuestions questions={questions} renderMarkdown={markdown} />
    </>
  );
  return (
    <AskBoardLinks value={askLinks}>
      {/* One gallery across the banner, summary, details and folds. */}
      <div className="contents" data-image-gallery {...linkClicks}>
        {item.banner === null ? null : (
          <BoardNotReadyNote>{markdown(item.banner, true)}</BoardNotReadyNote>
        )}
        {returned !== null ? (
          <AskReturnedText item={item} returned={returned} renderMarkdown={markdown} />
        ) : open === null ? (
          text
        ) : null}
      </div>
      {props.children}
      {returned === null ? null : (
        <div className="contents" data-image-gallery {...linkClicks}>
          <AskReturnedFolds item={item} desk={desk} returned={returned} renderMarkdown={markdown} />
        </div>
      )}
      {open === null ? null : (
        <div className="contents" data-image-gallery {...linkClicks}>
          <AskFold title={gt({ context: "heading over an ask's text" })`The ask`}>
            <div className="flex flex-col gap-3">{text}</div>
          </AskFold>
          {earlier.length === 0 ? null : (
            <AskFold title={gt`Earlier rounds (${{ count: earlier.length }})`}>
              <AskRounds rounds={earlier} deskName={desk.name} renderMarkdown={markdown} />
            </AskFold>
          )}
        </div>
      )}
    </AskBoardLinks>
  );
}

/**
 * An ask whose answers start a new thread, or have nowhere to go: laid out as one over its thread,
 * with its reply field where that one has the thread's composer. The field says where answers go
 * (Change picks elsewhere, and a thread picked reopens the ask over it), sends through the same
 * checks, and opens the next ask in the tab. Owns its answer keys and Escape back to the list.
 */
export function InboxAskPanel(props: {
  readonly itemKey: string;
  /** The Inbox page's right panel, where its links open beside the card. */
  readonly panelRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const { itemKey } = props;
  const { row, sent, loaded } = useInboxItem(itemKey);
  const sentBar = useSentBarAnswer(itemKey);
  useMarkInboxAskRead(row);
  const { environments } = useEnvironments();
  const { inboxShortcuts } = useForkSettings();
  const openItem = useOpenInboxItem();
  const advanceWithNotice = useInboxAdvanceWithNotice(useInboxModel(true));
  const backToList = useBackToInboxList();
  const router = useRouter();
  const ref = useRef<HTMLDivElement>(null);
  const [dock, setDock] = useState<HTMLElement | null>(null);
  // Decided as it opens: an answer that starts a thread must not pull this card over to it.
  const split = useInboxSplit();
  const [overThread, setOverThread] = useState<boolean | null>(null);
  const [override] = useBoardAnswerRoute(itemKey, row?.item.thread ?? null, row !== null);
  const connectedIds = useConnectedEnvironmentIds();
  const refs = row === null || sent !== null ? [] : boardRoutingRefs(row, override);
  const findThread = useBoardThreads(refs);
  const lookingUp =
    !split &&
    refs.some(
      (ref) =>
        ref !== null &&
        connectedIds.some((id) => id === ref.environmentId) &&
        findThread(ref) === undefined,
    );
  if (overThread === null && row !== null && !lookingUp) {
    setOverThread(!split && inboxItemThread(row, environments, sent) !== null);
  }
  // Opened by its address, no list brought along what was typed over the thread it had.
  useInboxReplyHere(!split && overThread === false ? row : null, null);
  const openOverThread = useStableCallback(() => {
    if (row !== null) void openItem(row, { replace: true });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a link straight to this card's address moves on to the ask over its thread, as the list opens it, once the board says it has one
  useEffect(() => {
    if (overThread) openOverThread();
  }, [openOverThread, overThread]);
  // Set while this card is mounted, so an answer that lands after it closed opens nothing.
  const advanceRef = useRef<((answeredKey: string) => void) | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the answer form's send, which can finish after this card closed, what opens next while the card is still shown
  useLayoutEffect(() => {
    advanceRef.current = advanceWithNotice;
    return () => {
      advanceRef.current = null;
    };
  });
  useOpenLastAnswerKey(useKeyedAnswer(itemKey), () => ref.current);
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    const platform = navigator.platform;
    const scope = { router, surface: ref.current };
    const digit = inboxDigitFromEvent(event, inboxShortcuts, platform, "answer");
    if (digit !== null && inboxKeyActs(event, "answer", inboxShortcuts, scope)) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) {
        ref.current?.querySelector<HTMLElement>(`[data-board-option="${digit}"]`)?.click();
      }
      return;
    }
    if (
      matchesInboxShortcut(event, inboxShortcuts, "back", platform) &&
      inboxKeyActs(event, "back", inboxShortcuts, scope)
    ) {
      event.preventDefault();
      backToList();
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the panel's document keys: its answers, and back to the list after a focused field had its turn
  useEffect(() => {
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onKeyDown]);
  // Its desk's machine, where its links were written, whatever its answers go to.
  const target = row === null ? null : resolveInboxItemTarget(row, environments);
  const inProgress = row !== null && isInboxAskInProgress(row.item, sent);
  const environmentId =
    row?.desk.environmentId != null
      ? EnvironmentId.make(row.desk.environmentId)
      : target !== null && (target.kind === "thread" || target.kind === "new")
        ? EnvironmentId.make(target.environmentId)
        : null;
  if (overThread) return null;
  return (
    <div
      ref={ref}
      data-board-keys
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col outline-none"
    >
      <InboxAskToolbar itemKey={itemKey} threadRef={null} />
      <InboxAskScroll
        itemKey={itemKey}
        className="chat-composer-lane min-h-0 flex-1 overflow-y-auto"
      >
        <article
          data-fork-inbox-card
          data-ask-message={row === null ? undefined : askCitationMessageId(row)}
          aria-label={gt`Ask`}
          tabIndex={-1}
          className="chat-content-lane flex flex-col gap-3 pt-4 pb-8 outline-none"
        >
          {row === null ? (
            <p className="text-muted-foreground text-sm">
              {loaded ? gt`This ask is no longer on the board.` : gt`Loading the board…`}
            </p>
          ) : (
            <>
              <InboxItemHeader itemKey={itemKey} />
              <div className={INBOX_CARD_CLASS}>
                <InboxAskBody
                  row={row}
                  environmentId={environmentId}
                  threadRef={undefined}
                  panelRef={props.panelRef}
                >
                  {inProgress ? (
                    <InboxAskProgress row={row} panelThreadRef={null} />
                  ) : (
                    <BoardItemAnswer
                      key={row.key}
                      itemKey={row.key}
                      item={row.item}
                      desk={row.desk}
                      markdownEnvironmentId={environmentId}
                      panelThreadRef={null}
                      dock={dock}
                      numbered
                      onSent={() => advanceRef.current?.(row.key)}
                      onPickDestination={() => void openItem(row, { replace: true, changed: true })}
                    />
                  )}
                </InboxAskBody>
              </div>
            </>
          )}
        </article>
      </InboxAskScroll>
      {/* Under the ask, where one over a thread has its composer. */}
      <div className="chat-composer-lane relative shrink-0">
        <div aria-hidden className={cn(ASK_FADE_CLASS, "bottom-full")} />
        {sentBar === null ? null : (
          <div className="chat-composer-lane pointer-events-none absolute inset-x-0 bottom-full pb-1.5">
            <div className="chat-content-lane pointer-events-auto">
              <InboxSentBar entry={sentBar} />
            </div>
          </div>
        )}
        <div ref={setDock} className="not-empty:pt-1.5" />
      </div>
    </div>
  );
}

/** How long the "Sent to" bar stays, not counting while it's hovered or focused. */
const SENT_BAR_MS = 8_000;

const endSentBar = () => useInboxUiStore.setState({ sentNotice: null });

/** The thread the answer went to, by name, as the card's Sent row links it; opens at the answer. */
function SentThreadLink(props: { readonly entry: BoardSentAnswer }) {
  const gt = useGT();
  const { entry } = props;
  const environmentId = EnvironmentId.make(entry.environmentId);
  const threadId = ThreadId.make(entry.threadId);
  const thread = useThreadShell(scopeThreadRef(environmentId, threadId));
  const project = useProject(
    thread === null ? null : scopeProjectRef(environmentId, thread.projectId),
  );
  const iconFallbacks = useProjectIconFallbacks(
    project,
    useClientSettings(selectProjectGroupingSettings),
  );
  const { inboxShortcuts } = useForkSettings();
  const keyLabel = inboxShortcutLabel(inboxShortcuts, "openLastAnswer", navigator.platform);
  const title = thread === null ? gt`its thread` : inboxThreadTitle(thread.title, gt);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ContextChip
            kind="thread"
            render={<SentAnswerLink sent={entry} />}
            aria-label={title}
            aria-keyshortcuts={inboxAriaKeyShortcut(
              inboxShortcuts,
              "openLastAnswer",
              navigator.platform,
            )}
            className="min-w-0 leading-4 no-underline"
          >
            {project ? (
              <ProjectFavicon
                project={project}
                fallbackProjects={iconFallbacks}
                className="size-[1em] self-center"
              />
            ) : (
              <MessagesSquareIcon />
            )}
            <ContextChipLabel dir={textDirection(title)} className="self-center">
              {title}
            </ContextChipLabel>
            {keyLabel === null ? null : <Kbd className="ms-1 shrink-0">{keyLabel}</Kbd>}
          </ContextChip>
        }
      />
      <TooltipPopup side="top">{gt`Open ${{ thread: title }}`}</TooltipPopup>
    </Tooltip>
  );
}

/**
 * "Sent to <thread>" for the open ask (useSentBarAnswer), floating just above its composer,
 * or the foot of a card-alone ask's panel, out of the content's flow so nothing moves as it comes
 * and goes. For the answer that just went out from this Mac, for SENT_BAR_MS or until dismissed.
 */
function InboxSentBar(props: { readonly entry: BoardSentAnswer }) {
  const gt = useGT();
  const { entry } = props;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const remaining = useRef(SENT_BAR_MS);
  const paused = hovered || focused;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one timer for the bar's time on screen, held while it is hovered or focused
  useEffect(() => {
    if (paused) return;
    const started = performance.now();
    const timer = setTimeout(endSentBar, remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current -= performance.now() - started;
    };
  }, [paused]);
  // It floats over content, so its tint sits on an opaque surface; it fades in, never slides.
  return (
    <div className="rounded-xl bg-popover shadow-sm transition-opacity duration-200 ease-out starting:opacity-0">
      <div
        role="status"
        data-fork-inbox-sent
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
        }}
        // Dismiss keeps corners concentric with it: its radius less the 1px border and 4px padding.
        className="flex min-w-0 items-center gap-1.5 rounded-xl border border-success/24 bg-success/8 py-1 ps-2.5 pe-1 text-xs [--control-radius:calc(var(--radius-xl)-5px)] dark:bg-success/16"
      >
        <CheckIcon aria-hidden className="size-3.5 shrink-0 text-success" />
        <span className="shrink-0">
          {gt({ context: "followed by the name of the thread an answer went to" })`Sent to`}
        </span>{" "}
        <SentThreadLink entry={entry} />
        {entry.ask === undefined ? null : (
          // Its share of the bar holds, so a long thread name gives way first.
          <span className="ms-1 min-w-1/4 flex-1 truncate text-muted-foreground">
            {plainBoardText(entry.ask)}
          </span>
        )}
        <Button
          size="icon-xs"
          variant="ghost"
          className="ms-auto"
          aria-label={gt`Dismiss`}
          onClick={endSentBar}
        >
          <XIcon />
        </Button>
      </div>
    </div>
  );
}

/**
 * Snooze's times, after Wake now on a snoozed ask, for the open ask while it could take an answer here;
 * none once the Inbox doesn't list it. `threadRef` is the thread it opens over, else null.
 */
function InboxCardMoves(props: {
  readonly row: BoardItemRow;
  readonly threadRef: ScopedThreadRef | null;
  readonly sent: BoardSentAnswers;
}) {
  const gt = useGT();
  const model = useInboxModel(true);
  const moveAsk = useMoveInboxAsk(model, { threadRef: props.threadRef });
  const { block } = useInboxAnswerBlock(props.row, props.threadRef, props.sent);
  const place = useInboxShown() ? inboxMovePlace(model, props.row.key) : null;
  if (place === null || block !== null) return null;
  return (
    <Menu>
      <MenuTrigger render={<Button size="xs" variant="ghost-muted" />}>
        <AlarmClockIcon />
        <span className="@max-sm/detail-toolbar:sr-only">
          {isAsleep(place) ? gt`Snoozed` : gt({ context: "verb, opens a menu of times" })`Snooze`}
        </span>
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <InboxMoveMenuItems
          place={place}
          onMove={(move) => void moveAsk(props.row, move)}
          submenu={false}
        />
      </MenuPopup>
    </Menu>
  );
}

/**
 * Where the ask sits in its tab ("2 of 5"), and ↑ and ↓: one step through the tab, exactly as its
 * step keys take it (stepInbox over inboxSequence); off where they open nothing.
 */
export function InboxAskSteps(props: { readonly itemKey: string }) {
  const gt = useGT();
  const model = useSearchedInboxModel(useInboxModel(true));
  const tab = useRouteInboxTab();
  const openEntry = useOpenInboxEntry();
  const sequence = inboxSequence(model, tab);
  const target = (step: 1 | -1) => {
    const key = stepInbox(sequence, props.itemKey, step);
    return sequence.find((entry) => entry.key === key);
  };
  const step = (id: "previous" | "next", entry: ReturnType<typeof target>, label: string) => ({
    label,
    shortcut: id,
    open: entry === undefined ? null : () => void openEntry(entry, tab),
  });
  const position = sequence.findIndex((entry) => entry.key === props.itemKey) + 1;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stores the open ask as its tab's selection, where the list (and a Space switch back) puts focus, or near it once it closes
  useEffect(() => {
    if (position > 0) rememberInboxFocus(tab, props.itemKey, position - 1);
  }, [position, props.itemKey, tab]);
  return (
    <InboxToolbarSteps
      position={position}
      count={sequence.length}
      previous={step("previous", target(-1), gt`Previous ask`)}
      next={step("next", target(1), gt`Next ask`)}
    />
  );
}

/**
 * The item's answers: the card's buttons (numbered, with where answers go), or for the Latest ask
 * bar (`bar`) one line of them. An item Running lists shows its answer instead; one whose answers
 * now go elsewhere takes none here.
 */
export function InboxAnswerButtons({
  answersRef,
  ...props
}: {
  readonly bar?: boolean;
  /** The card's answers, or what stands in for them, for the Latest ask bar to watch. */
  readonly answersRef?: RefCallback<HTMLElement>;
  readonly row: BoardItemRow;
  readonly sent: BoardSentAnswers;
  readonly inbox: Pick<ForkInboxRoute, "advanceRef">;
  readonly threadRef: ScopedThreadRef;
  readonly composerRef: InboxComposerRef;
  readonly pendingQuestion: boolean;
}) {
  const gt = useGT();
  const openItem = useOpenInboxItem();
  const { row } = props;
  const { block } = useInboxAnswerBlock(row, props.threadRef, props.sent);
  if (block === "answered" || block === "working") {
    return props.bar ? (
      <InboxAskProgressLine row={row} />
    ) : (
      <div ref={answersRef}>
        <InboxAskProgress row={row} panelThreadRef={props.threadRef} />
      </div>
    );
  }
  if (block === "moved") {
    const open = (
      <Button
        size="xs"
        variant="outline"
        onClick={() => void openItem(row, { replace: true, changed: true })}
      >
        {gt`Open it there`}
      </Button>
    );
    return props.bar ? (
      open
    ) : (
      <p
        ref={answersRef}
        className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs"
      >
        {gt`This ask's answers go elsewhere now.`}
        {open}
      </p>
    );
  }
  const card = !props.bar;
  const buttonless = boardItemAnswers(row.item).length === 0;
  return (
    <>
      {card && buttonless && block === null ? (
        <p className="text-muted-foreground text-sm">
          {props.pendingQuestion
            ? gt`This ask has no answer buttons. Finish the thread's question first.`
            : gt`This ask has no answer buttons. Type your answer below.`}
        </p>
      ) : null}
      <BoardItemAnswer
        key={row.key}
        itemKey={row.key}
        item={row.item}
        desk={row.desk}
        markdownEnvironmentId={props.threadRef.environmentId}
        panelThreadRef={props.threadRef}
        optionsOnly={card}
        numbered={card}
        pendingQuestion={props.pendingQuestion}
        oneLine={!card}
        answersRef={answersRef}
        onAddToDraft={(answer) => {
          // The thread's own question owns the editor, so the line would become its answer.
          if (props.composerRef.current?.getSendContext().answeringPendingUserInput) {
            toastManager.add({
              type: "info",
              title: gt`Add this option once the thread's question is answered.`,
            });
            return false;
          }
          return addAnswerToComposer(props.composerRef, answer);
        }}
        onSent={() => props.inbox.advanceRef.current?.(row.key)}
        {...(card
          ? { onPickDestination: () => void openItem(row, { replace: true, changed: true }) }
          : {})}
      />
    </>
  );
}

/**
 * An ask Running lists, in place of its answers: the answer this Mac sent, when and where it went,
 * and that the bot is on it, or that its thread waits on the user (Needs you lists that request).
 */
export function InboxAskProgress(props: {
  readonly row: BoardItemRow;
  readonly panelThreadRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const { row } = props;
  const { sent } = useInboxItem(row.key);
  const { environments } = useEnvironments();
  const waiting = inboxAskThreadWaits(useQuietThreadShells(), row, environments, sent);
  useQueuedAnswerRevision(row, sent);
  if (row.item.turn === "bot") return <AskBotTurn item={row.item} waiting={waiting} />;
  return (
    <div data-inbox-ask-progress className="flex flex-col gap-1.5">
      {sent === null ? null : (
        <BoardItemAnswer
          key={row.key}
          itemKey={row.key}
          item={row.item}
          desk={row.desk}
          markdownEnvironmentId={props.panelThreadRef?.environmentId ?? null}
          panelThreadRef={props.panelThreadRef}
          collapseWhenSent
        />
      )}
      <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
        <BotIcon aria-hidden className="size-3.5 shrink-0" />
        {waiting
          ? gt`Waiting on you: its thread needs your answer first.`
          : gt`The bot is working on your answer.`}
      </p>
    </div>
  );
}

/** InboxAskProgress in the Latest ask bar: the newest message sent, else that its bot is on it. */
function InboxAskProgressLine(props: { readonly row: BoardItemRow }) {
  const gt = useGT();
  const { sent } = useInboxItem(props.row.key);
  if (sent === null) {
    return (
      <span className="min-w-0 truncate text-muted-foreground text-xs">
        {gt`The bot is working on your answer.`}
      </span>
    );
  }
  return (
    <span className="flex min-w-0 max-w-[70%] items-center gap-1.5 text-muted-foreground text-xs">
      <CheckIcon aria-hidden className="size-3.5 shrink-0 text-success" />
      <span className="min-w-0 truncate text-foreground">{boardAnswerPreview(sent.answer)}</span>
      <SentAnswerLink sent={sent} className={cn("shrink-0", ASK_LINK_CLASS)}>
        <T context="when an answer was sent, linking to it">
          Sent <SentTime at={sent.sentAt} />
        </T>
      </SentAnswerLink>
    </span>
  );
}

/**
 * Keeps what was sent on an open ask as its thread has it: each message edited while queued, or
 * dropped once removed, which lets go of the ask when it was the only one.
 */
function useQueuedAnswerRevision(row: BoardItemRow, sent: BoardStandingAnswer | null) {
  const thread = useQuietThreadProjection(
    sent === null
      ? null
      : scopeThreadRef(EnvironmentId.make(sent.environmentId), ThreadId.make(sent.threadId)),
  );
  // One at a time: each write renders the ask again, which finds the next.
  const revised =
    sent === null || thread === null
      ? undefined
      : boardSentMessages(sent)
          .filter((message) => message.threadId === sent.threadId)
          .map((message) => ({
            sentAt: message.sentAt,
            answer: queuedAnswerRevision(thread.projection, row.item.id, message),
          }))
          .find((message) => message.answer !== undefined);
  const sentAt = revised?.sentAt ?? null;
  const revision = revised?.answer;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the thread records what was sent: this Mac's receipt follows its queued messages being edited or removed there
  useEffect(() => {
    if (sentAt !== null && revision !== undefined) {
      reviseBoardSentAnswer(row.key, sentAt, revision);
    }
  }, [revision, row.key, sentAt]);
}

function addAnswerToComposer(composerRef: InboxComposerRef, answer: string): boolean {
  const composer = composerRef.current;
  if (composer === null) return false;
  if (!composer.insertTextAtEnd(answer, { ensureLeadingBoundary: true })) return false;
  composer.focusAtEnd();
  return true;
}

/**
 * An ask's scrolling container, which opens each ask at its top, as a new ask opens, however the
 * last one was scrolled; a Space switch back to the ask brings back its scroll (takeInboxScroll).
 */
function InboxAskScroll(
  props: { readonly itemKey: string } & Omit<ComponentProps<"div">, "ref" | "onScroll">,
) {
  const { itemKey, ...rest } = props;
  const place = inboxScrollPlace({ item: itemKey });
  return (
    <div
      {...rest}
      // Before paint, once per ask its container shows (the container can outlive an ask).
      ref={(node) => {
        if (node === null || node.dataset.inboxAskPlace === place) return;
        node.dataset.inboxAskPlace = place;
        node.scrollTop = takeInboxScroll(place) ?? 0;
        rememberInboxScroll(place, node.scrollTop);
      }}
      onScroll={(event) => rememberInboxScroll(place, event.currentTarget.scrollTop)}
    />
  );
}

const askTimelines = new WeakMap<HTMLElement, TimelineViewport>();

/** The thread timeline's viewport attach, which an unfolded ask positions through as well. */
export function withInboxAskTimeline(
  attach: (viewport: TimelineViewport) => () => void,
): (viewport: TimelineViewport) => () => void {
  return (viewport) => {
    askTimelines.set(viewport.scrollNode, viewport);
    const detach = attach(viewport);
    return () => {
      detach();
      askTimelines.delete(viewport.scrollNode);
    };
  };
}

// Where each unfolded ask's card keeps its top in the timeline as it opens; null once the user
// moves the timeline.
const askHolds = new WeakMap<HTMLElement, { readonly place: string; target: number | null }>();

/**
 * An unfolded ask, under its thread's conversation in the timeline: each ask it shows opens at its
 * start, and a Space switch back finds it where it was left. The timeline's own opening and
 * restore land after it, and keep no place inside its footer, so the ask holds its place until
 * the user moves the timeline or focus moves into the ask.
 */
function showExpandedAsk(node: HTMLElement | null, itemKey: string) {
  const scrollNode = node?.closest<HTMLElement>(".messages-timeline-scroll") ?? null;
  if (node === null || scrollNode === null) return;
  const place = inboxScrollPlace({ item: itemKey });
  let hold = askHolds.get(node);
  if (hold?.place !== place) {
    hold = { place, target: takeInboxScroll(place) ?? 0 };
    askHolds.set(node, hold);
    rememberInboxScroll(place, hold.target ?? 0);
  }
  const held = hold;
  const askTop = () => node.getBoundingClientRect().top - scrollNode.getBoundingClientRect().top;
  let stopListening: (() => void) | null = null;
  const keep = () => {
    const viewport = askTimelines.get(scrollNode);
    // The user's own gestures; the timeline's restore and ours move it by command.
    stopListening ??=
      viewport?.subscribe((navigation) => {
        if (navigation.source !== "command" && navigation.source !== "scroll") {
          held.target = null;
        }
      }) ?? null;
    if (held.target === null) {
      rememberInboxScroll(place, askTop());
      return;
    }
    const offset = askTop() - held.target;
    if (Math.abs(offset) < 1) return;
    scrollNode.scrollTop += offset;
    // Then through the timeline, so its opening at the end, its restore (which stops where the
    // timeline is) and its follow let go.
    viewport?.navigate({ releasesFollow: true });
  };
  // Focus moving into the ask (Tab, which the timeline hears no key for) lets the browser reveal
  // the focused control, so an answer Enter would press is never held offscreen.
  const release = () => {
    held.target = null;
  };
  const frame = requestAnimationFrame(keep);
  scrollNode.addEventListener("scroll", keep, { passive: true });
  node.addEventListener("focusin", release);
  return () => {
    cancelAnimationFrame(frame);
    scrollNode.removeEventListener("scroll", keep);
    node.removeEventListener("focusin", release);
    stopListening?.();
  };
}

type SelectionToolbarProps = ComponentProps<typeof AssistantSelectionToolbar>;

/** The soft edge where an ask scrolls out of sight above its composer. */
const ASK_FADE_CLASS =
  "pointer-events-none absolute inset-x-0 h-4 bg-linear-to-t from-background to-transparent";

/** The collapsed item view: the card alone where the conversation would be. */
export function InboxItemPane(props: {
  readonly inbox: ForkInboxRoute;
  readonly threadRef: ScopedThreadRef;
  readonly composerRef: InboxComposerRef;
  /** The composer's height. */
  readonly bottomInset: number;
  readonly pendingApproval: boolean;
  readonly pendingQuestion: boolean;
  /** The chat's own Cite, its shortcut's context, and Ask in side chat where it is offered. */
  readonly onCite: NonNullable<SelectionToolbarProps["onCite"]>;
  readonly getShortcutContext: SelectionToolbarProps["getShortcutContext"];
  readonly onAskInSideChat: SelectionToolbarProps["onAskInSideChat"] | undefined;
}) {
  // The covered timeline's toolbar can't see the card, so the pane has its own for its selections.
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  return (
    <div
      ref={setViewport}
      data-fork-inbox-cover
      data-assistant-citation-viewport="true"
      className="absolute inset-0 z-[5] bg-background"
    >
      <AssistantSelectionToolbar
        viewport={viewport}
        isWorking={false}
        threadRef={props.threadRef}
        onCite={props.onCite}
        {...(props.onAskInSideChat ? { onAskInSideChat: props.onAskInSideChat } : {})}
        getShortcutContext={props.getShortcutContext}
      />
      <InboxAskScroll
        itemKey={props.inbox.itemKey}
        data-fork-inbox-pane
        // It ends at the composer, whose glass would show the ask's text and buttons through it.
        className="chat-composer-lane absolute inset-x-0 top-0 scroll-pb-4 overflow-y-auto pb-4"
        style={{ bottom: props.bottomInset }}
      >
        <InboxItemCard
          inbox={props.inbox}
          threadRef={props.threadRef}
          composerRef={props.composerRef}
          pendingApproval={props.pendingApproval}
          pendingQuestion={props.pendingQuestion}
        />
      </InboxAskScroll>
      <div aria-hidden className={ASK_FADE_CLASS} style={{ bottom: props.bottomInset }} />
    </div>
  );
}

/** What an ask asks: its own words, and its bot's last reply. */
const askRevision = (item: BoardItemRow["item"]) => askTextRevision(item) + askReturnMark(item);

/**
 * Hands the composer the open ask to answer, and the card's buttons what opens next once it is
 * answered (`advance`, null to stay on it).
 */
function usePublishInboxAnswer(
  props: { readonly inbox: ForkInboxRoute; readonly threadRef: ScopedThreadRef },
  advance: ((answeredKey: string) => void) | null,
) {
  const gt = useGT();
  const messages = useMessages();
  const { row, sent } = useInboxItem(props.inbox.itemKey);
  const { environments } = useEnvironments();
  // Reads the Board at send time: a detached send can run after a refresh closed the item, and
  // one that waited on uploads must still answer the ask as it was when sent.
  const blockedReason =
    (answeredKey: string, revision: string): ForkBoardAnswer["blockedReason"] =>
    (options) => {
      const latest = findBoardItem(readAnsweredBoardData(), answeredKey);
      if (latest === null) return gt`This ask is no longer on the board.`;
      // Answered or at work, the ask's buttons stop; a typed message still goes to its bot.
      const block = inboxMessageBlock(latest, props.threadRef, {
        environments,
        ownSend: options?.ownSend === true,
      });
      switch (block) {
        case "sending":
          return gt`This answer is still sending.`;
        case "moved":
          return gt`This ask's answers go to another thread now. Open it again from the Inbox.`;
        case null:
          return askRevision(latest.item) === revision
            ? null
            : gt`This ask changed. Read it again before you answer.`;
      }
    };
  const followUp = row !== null && isInboxAskInProgress(row.item, sent);
  const publish = useStableCallback((): ForkBoardAnswer | null =>
    row === null
      ? null
      : {
          itemKey: row.key,
          itemId: row.item.id,
          followUp,
          blockedReason: blockedReason(row.key, askRevision(row.item)),
          confirmUnchecked: (answer) =>
            confirmUncheckedAnswer(messages, {
              ask: row.item.ask,
              to: answerPlaceName(messages, {
                kind: "thread",
                environmentId: props.threadRef.environmentId,
                threadId: props.threadRef.threadId,
              }),
              answer,
            }),
          uncheckedReason: gt`Not sent. Your answer is still here.`,
          onSent: (answer) => {
            rememberBoardMessage(row.key, row.item, {
              answer: answer.answer.trim() === "" ? gt`(see attached)` : answer.answer.trim(),
              ...boardSentAsk(row.item),
              sentAt: answer.sentAt,
              environmentId: answer.environmentId,
              threadId: answer.threadId,
              messageId: answer.messageId,
            });
            clearBoardNewThreadChoice(row.key);
            releaseSentAnswerPlace(row.key);
            // Through the mounted item view, so a send that lands after it closed opens nothing.
            // A follow-up's ask stays, showing what went out.
            if (!followUp) props.inbox.advanceRef.current?.(row.key);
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
}

/** The ask Front desk's docked composer answers. Its card and keys are the page's own. */
export function InboxDockAnswer(props: {
  readonly inbox: ForkInboxRoute;
  readonly threadRef: ScopedThreadRef;
  readonly pendingQuestion: boolean;
}) {
  usePublishInboxAnswer(props, null);
  // Marks a question of the thread's own, which takes the digits from the ask (see inboxKeys).
  return props.pendingQuestion ? (
    <span hidden data-fork-inbox-composer-bar data-pending-question />
  ) : null;
}

const NO_ADVANCE: Pick<ForkInboxRoute, "advanceRef"> = { advanceRef: { current: null } };

/**
 * An ask opened in place on Front desk, under its row: its text, and how it stands once answered. Its
 * answers sit over the page's message box (InboxDockAnswers).
 */
export function InboxAskInPlace(props: {
  readonly row: BoardItemRow;
  /** The thread its answers go to; null when they start one. */
  readonly threadRef: ScopedThreadRef | null;
  /** The page's right side, where its links open. */
  readonly panelRef: ScopedThreadRef;
}) {
  const { row, threadRef } = props;
  const { sent } = useInboxItem(row.key);
  useMarkInboxAskRead(row);
  return (
    <div data-fork-inbox-card className="flex min-w-0 flex-col gap-3">
      <AskTurnLine item={row.item} desk={row.desk} />
      <InboxAskBody
        row={row}
        environmentId={threadRef?.environmentId ?? deskMachine(row)}
        threadRef={threadRef ?? undefined}
        panelRef={props.panelRef}
        foldsDetails
      >
        {isInboxAskInProgress(row.item, sent) ? (
          <InboxAskProgress row={row} panelThreadRef={threadRef} />
        ) : null}
      </InboxAskBody>
    </div>
  );
}

const deskMachine = (row: BoardItemRow) =>
  row.desk.environmentId == null ? null : EnvironmentId.make(row.desk.environmentId);

/**
 * The answers of the ask Front desk's message box writes to, right over that box. One whose answers
 * start a new thread puts its reply field in `slot`.
 */
export function InboxDockAnswers(props: {
  readonly row: BoardItemRow;
  readonly threadRef: ScopedThreadRef | null;
  readonly slot: HTMLElement | null;
}) {
  const { row, threadRef } = props;
  const { sentAnswers } = useInboxItem(row.key);
  const composerRef = useComposerHandleContext();
  const openItem = useOpenInboxItem();
  const reopen = () => void openItem(row, { replace: true, changed: true });
  const router = useRouter();
  const [spaceId] = useState(readActiveSpaceViewKey);
  if (threadRef === null) {
    return (
      <BoardItemAnswer
        key={row.key}
        itemKey={row.key}
        item={row.item}
        desk={row.desk}
        markdownEnvironmentId={deskMachine(row)}
        panelThreadRef={null}
        dock={props.slot}
        numbered
        // The thread the answer started takes the next message on it, unless the user went on.
        onSent={() => {
          const { pathname, search } = router.state.location;
          if (
            pathname === INBOX_PATH &&
            search.inboxItem === row.key &&
            readActiveSpaceViewKey() === spaceId
          ) {
            reopen();
          }
        }}
        onPickDestination={reopen}
      />
    );
  }
  return (
    <InboxAnswerButtons
      row={row}
      sent={sentAnswers}
      inbox={NO_ADVANCE}
      threadRef={threadRef}
      composerRef={composerRef ?? NO_COMPOSER}
      pendingQuestion={false}
    />
  );
}

/** Whether an ask still takes one of its answers over `threadRef`, for the message box to show them. */
export function useHasDockAnswers(row: BoardItemRow | null, threadRef: ScopedThreadRef | null) {
  const { sent } = useAnsweredBoardData(true);
  const { block } = useInboxAnswerBlock(row, threadRef, sent);
  if (row === null || block === "answered" || block === "working") return false;
  // With no thread to write to, its answers also hold the reply field and where that goes.
  return threadRef === null || (block !== "moved" && boardItemAnswers(row.item).length > 0);
}

const NO_COMPOSER: InboxComposerRef = { current: null };

/**
 * Above the composer: the Latest ask bar while the card's answers are scrolled away. Owns the
 * item view's keys (answers, conversation, steps and jumps, back to the list) and hands the
 * composer the item to answer.
 */
export function InboxItemComposerBar(props: {
  readonly inbox: ForkInboxRoute;
  readonly threadRef: ScopedThreadRef;
  readonly composerRef: InboxComposerRef;
  /** The thread shows a provider question, whose options take the bare digits. */
  readonly pendingQuestion: boolean;
}) {
  const { itemKey } = props.inbox;
  const { row, sent, sentAnswers } = useInboxItem(itemKey);
  const sentBar = useSentBarAnswer(itemKey);
  const cardVisible = useCardVisibility((state) => state.visible);
  const model = useInboxModel(true);
  usePublishInboxAnswer(props, useInboxAdvanceWithNotice(model));
  useInboxStepKeys(useSearchedInboxModel(model));
  const { inboxShortcuts } = useForkSettings();
  const backToList = useBackToInboxList();
  const router = useRouter();

  const barRef = useRef<HTMLDivElement>(null);
  // The bar has no height of its own, so the composer it is on says whether the ask is on screen.
  const surface = () => barRef.current?.closest<HTMLElement>("[data-chat-composer-stack]") ?? null;
  useOpenLastAnswerKey(useKeyedAnswer(itemKey), surface);
  const keyScope = () => ({
    router,
    surface: surface(),
    pendingQuestion: props.pendingQuestion,
  });
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    const platform = navigator.platform;
    const scope = keyScope();
    const pressed = inboxDigitFromEvent(event, inboxShortcuts, platform, "answer");
    const digit =
      pressed !== null && inboxKeyActs(event, "answer", inboxShortcuts, scope) ? pressed : null;
    if (digit !== null) {
      // Ahead of the sidebar's thread jumps, even from the composer.
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      document
        .querySelector<HTMLElement>(`[data-fork-inbox-card] [data-board-option="${digit}"]`)
        ?.click();
      return;
    }
    if (
      matchesInboxShortcut(event, inboxShortcuts, "conversation", platform) &&
      inboxKeyActs(event, "conversation", inboxShortcuts, scope)
    ) {
      event.preventDefault();
      if (!event.repeat) toggleInboxConversation(itemKey);
    }
  });
  const onEscape = useStableCallback((event: KeyboardEvent) => {
    if (event.isComposing) return;
    if (!matchesInboxShortcut(event, inboxShortcuts, "back", navigator.platform)) return;
    // An editor handler may prevent an Escape's default; the composer's own uses (closing a
    // menu, cancelling a held send) also stop it, so one that reaches here is free.
    const editorEscape =
      event.key === "Escape" &&
      event.target instanceof Element &&
      event.target.closest(".ProseMirror") !== null;
    if (event.defaultPrevented && !editorEscape) return;
    if (!inboxKeyActs(event, "back", inboxShortcuts, keyScope())) return;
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

  // Without answer buttons the bar would hold only the ask; the composer below takes the answer.
  const showBar =
    row !== null &&
    !cardVisible &&
    (isInboxAskInProgress(row.item, sent) || boardItemAnswers(row.item).length > 0);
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
    <div
      ref={barRef}
      data-fork-inbox-composer-bar
      // Open Ask 1–9 reads it to leave a question's keys to the question.
      data-pending-question={props.pendingQuestion || undefined}
      className="relative"
    >
      {/* Floats above the composer: growing it would re-follow the timeline to its end and
          bring the card, and so the Latest ask bar's reason to show, straight back; the Sent to
          bar would push the thread up as it came and drop it as it went. */}
      {showBar || sentBar !== null ? (
        <div
          ref={liftScrollToEnd}
          className="absolute inset-x-0 bottom-full mb-1.5 flex min-w-0 flex-col gap-1.5"
        >
          {sentBar === null ? null : <InboxSentBar entry={sentBar} />}
          {showBar ? (
            <LatestAskBar row={row} inProgress={isInboxAskInProgress(row.item, sent)}>
              <InboxAnswerButtons
                bar
                row={row}
                sent={sentAnswers}
                inbox={props.inbox}
                threadRef={props.threadRef}
                composerRef={props.composerRef}
                pendingQuestion={props.pendingQuestion}
              />
            </LatestAskBar>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** More answers than this never fit one line of the bar beside the ask, whose lane is 46rem. */
const BAR_ANSWERS = 4;

/**
 * One line: the ask's name, then its answers (`children`), or where they don't fit a button that
 * goes to the card's.
 */
function LatestAskBar(props: {
  readonly row: BoardItemRow;
  readonly inProgress: boolean;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { item } = props.row;
  const roomy = boardItemAnswers(item).length <= BAR_ANSWERS;
  return (
    <div
      role="region"
      aria-label={gt`Latest ask`}
      className="@container/ask-bar min-w-0 rounded-xl border border-border bg-popover/95 px-3 py-1.5 shadow-sm backdrop-blur-sm"
    >
      <div className="flex h-8 min-w-0 items-center gap-2 sm:h-7">
        <span className="min-w-[25%] flex-1 basis-0 truncate text-muted-foreground text-xs">
          <T context="inbox bar above the composer, followed by the item's question">Latest ask:</T>{" "}
          <span className="text-foreground">{plainBoardText(item.ask)}</span>
        </span>
        {props.inProgress ? (
          props.children
        ) : (
          <>
            {roomy ? (
              <div className="hidden min-w-0 @xl/ask-bar:block">{props.children}</div>
            ) : null}
            <div className={cn("shrink-0", roomy && "@xl/ask-bar:hidden")}>
              <Button size="sm" variant="outline" onClick={showCardAnswers}>
                {gt({ context: "button that goes to an ask's answer buttons" })`Answers`}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Brings the card's answers into view, focus on their group: never an answer a held key would press. */
function showCardAnswers() {
  const answers = document.querySelector<HTMLElement>("[data-fork-inbox-card] [data-ask-answers]");
  // Focus first: an ask under its thread's conversation holds its place until focus is in it.
  answers?.focus({ preventScroll: true });
  answers?.scrollIntoView({ block: "center" });
}

/**
 * The composer over an ask: its banner, which says what a send does and where it goes (the ask's
 * `Board <id>:` prefix only in its tooltip; null while the ask takes no message here), and whether
 * that send is a follow-up on an ask already answered or worked on.
 */
export function useForkInboxComposer(
  inbox: ForkInboxRoute | null,
  threadRef: ScopedThreadRef,
): { readonly banner: ComposerBannerStackItem | null; readonly followUp: boolean } {
  const { row, sent, sentAnswers } = useInboxItem(inbox?.itemKey ?? null);
  const block = useInboxMessageBlock(row, threadRef, sentAnswers);
  const thread = useThreadShell(inbox === null ? null : threadRef);
  const followUp = row !== null && isInboxAskInProgress(row.item, sent);
  if (row === null || block !== null) return { banner: null, followUp };
  return {
    followUp,
    banner: {
      id: "fork-inbox-answer",
      variant: "info",
      icon: <ReplyIcon />,
      title: (
        <InboxAnswerBannerTitle
          followUp={followUp}
          ask={plainBoardText(row.item.ask)}
          prefix={boardAnswerMessage(row.item.id, "").trimEnd()}
          threadTitle={thread?.title ?? null}
          model={thread?.modelSelection.model ?? null}
        />
      ),
    },
  };
}

function InboxAnswerBannerTitle(props: {
  readonly followUp: boolean;
  readonly ask: string;
  readonly prefix: string;
  readonly threadTitle: string | null;
  /** The thread's own, which an answer never changes. */
  readonly model: string | null;
}) {
  const gt = useGT();
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span data-fork-inbox-answer-banner className="flex min-w-0 items-baseline" />}
      >
        <span className="shrink-0 whitespace-pre text-muted-foreground">
          {props.followUp ? (
            <T context="composer banner, followed by an ask already answered">Following up on:</T>
          ) : (
            <T context="composer banner, followed by the ask the send answers">Answering:</T>
          )}{" "}
        </span>
        {/* The ask gives way first, down to a word or two, then where the answer goes. */}
        <span className="min-w-16 truncate">{props.ask}</span>
        {props.threadTitle === null ? null : (
          <span className="max-w-[min(45%,100%-9rem)] shrink-0 truncate whitespace-pre font-normal text-muted-foreground">
            {" · "}
            {gt({ context: "where a composer answer goes, before a thread title" })`in ${{
              thread: props.threadTitle,
            }}`}
          </span>
        )}
      </TooltipTrigger>
      <TooltipPopup>
        <p>{gt`Sends as “${{ prefix: props.prefix }}” and your text`}</p>
        {props.model === null ? null : (
          <p>{gt`Model: ${{ model: formatModelSlugName(props.model) }}`}</p>
        )}
      </TooltipPopup>
    </Tooltip>
  );
}
