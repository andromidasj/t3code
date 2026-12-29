import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  MessageCircleQuestionMarkIcon,
  MessagesSquareIcon,
  ReplyIcon,
  SquarePenIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useDeferredValue, useEffect, useState, type ReactNode } from "react";

import ChatView from "~/components/ChatView";
import { movePreparingComposerImagesToThread } from "~/components/chat/preparingComposerImages";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import { Button, InlineButton } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { toastManager } from "~/components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import {
  composerDraftHasUserContent,
  composerTargetKey,
  queuedRunEditDraftId,
  useComposerDraftStore,
  type ComposerThreadTarget,
  type DraftId,
} from "~/composerDraftStore";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useStableCallback } from "~/hooks/useStableCallback";
import type { SideChatParentPanel } from "~/lib/sideChatPane";
import { readThreadShell, useHiddenThreadKeys, useThreadShell } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";

import { boardProjectKey, plainBoardText, type BoardItemRow } from "./board.logic";
import { boardDestinationKey } from "./boardAnswer.logic";
import { boardAnswerSending } from "./boardAnswerSend";
import { findBoardSentAnswer, useAnsweredBoardData } from "./boardSentAnswers";
import { matchDeskThreads, type DeskHubChoice } from "./frontDesk.logic";
import {
  readDeskDrafts,
  rememberAnswerPlace,
  rememberDeskDraft,
  useAnswerPlace,
  useDeskDrafts,
  useDeskFocus,
} from "./frontDeskStore";
import { isInboxAskInProgress } from "./inbox.logic";
import { InboxDockAnswers, useHasDockAnswers } from "./InboxItemView";
import {
  askDraftKeys,
  REPLY_DRAFT_KEY,
  replyAttachmentsDraftId,
  ReplyDraft,
  replyFieldDraft,
  useHasInboxReply,
  useInboxReplyHere,
} from "./inboxReply";
import { useAskThread } from "./InboxSplit";
import { InboxSplitChat } from "./InboxSplitChat";
import { countSplitOpen } from "./inboxUiStore";
import { inboxThreadTitle } from "./InboxSidebar";
import { resolveInboxItemTarget, useInboxMessageBlock, useOpenThread } from "./useInbox";

/** What a composer holds, taken along with the images still being read into it. */
function moveDraft(from: ComposerThreadTarget, to: ComposerThreadTarget): void {
  useComposerDraftStore.getState().moveComposerContent(from, to);
  movePreparingComposerImagesToThread(composerTargetKey(from), to);
}

const useHasDraft = (target: ComposerThreadTarget): boolean =>
  useComposerDraftStore((store) => composerDraftHasUserContent(store.getComposerDraft(target)));

/** The page around the composer: where its side opens, and how its target changes. */
interface DeskDockPage {
  /** The page's right side (its panel's own entry), where links and conversations open. */
  readonly hostRef: ScopedThreadRef;
  readonly spaceKey: string | null;
  /** What the target thread last said is on screen: its conversation, or its reply's open row. */
  readonly seen: boolean;
  /** Goes to the approval the target's thread waits for, which has its own row; null for none. */
  readonly onApproval: (() => void) | null;
  /** The right side's conversation tab, while it shows. */
  readonly conversation: HTMLElement | null;
  readonly conversationOpen: boolean;
  readonly onToggleConversation: () => void;
  readonly onReply: (threadRef: ScopedThreadRef) => void;
  readonly onNew: () => void;
  /** Whether new work already has a draft of its own. */
  readonly newWorkTaken: () => boolean;
  /** Runs once a target's composer is there. */
  readonly onComposer: () => void;
}

/** One line over the composer: who a send goes to, in words, and what else can be done about them. */
function TargetLine(props: {
  readonly icon: LucideIcon;
  /** The whole of it as one sentence, announced when it changes. */
  readonly spoken: string;
  readonly children: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <div
      data-desk-target
      className="chat-content-lane flex h-8 items-center gap-2 px-1 text-muted-foreground text-sm"
    >
      <span role="status" className="sr-only">
        {props.spoken}
      </span>
      <props.icon aria-hidden className="size-4 shrink-0" />
      <div className="flex min-w-0 flex-1 items-center gap-1.5">{props.children}</div>
      {props.actions}
    </div>
  );
}

/** Under the target line, when its message can't go where it was going any more: what to do instead. */
function TargetNotice(props: { readonly children: ReactNode; readonly action?: ReactNode }) {
  return (
    <div
      role="alert"
      className="chat-content-lane flex min-h-8 flex-wrap items-center gap-2 px-1 pb-1 text-sm text-warning-foreground"
    >
      <span className="min-w-0 flex-1">{props.children}</span>
      {props.action}
    </div>
  );
}

function IconAction(props: {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly pressed?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={props.label}
            aria-pressed={props.pressed}
            onClick={props.onClick}
          />
        }
      >
        <props.icon />
      </TooltipTrigger>
      <TooltipPopup side="top">{props.label}</TooltipPopup>
    </Tooltip>
  );
}

function ThreadActions(props: {
  readonly page: DeskDockPage;
  readonly threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const openThread = useOpenThread();
  const { page } = props;
  return (
    <span className="flex shrink-0 items-center gap-0.5">
      <IconAction
        icon={MessagesSquareIcon}
        label={page.conversationOpen ? gt`Hide conversation` : gt`Show conversation`}
        pressed={page.conversationOpen}
        onClick={page.onToggleConversation}
      />
      <IconAction
        icon={ArrowUpRightIcon}
        label={gt`Open thread`}
        onClick={() => void openThread(props.threadRef)}
      />
      <IconAction icon={XIcon} label={gt`Back to new work`} onClick={page.onNew} />
    </span>
  );
}

/** A machine's name after what runs on it, and that it is offline while it is. */
function Machine(props: { readonly environmentId: string }) {
  const gt = useGT();
  const { label, offline } = useMachine(props.environmentId);
  return (
    <span className="max-w-2/5 shrink-0 truncate">
      {`· ${label}`}
      {offline ? (
        <span className="text-warning-foreground">
          {" "}
          {gt({ context: "after a machine's name" })`(offline)`}
        </span>
      ) : null}
    </span>
  );
}

function useMachine(environmentId: string) {
  const { environments } = useEnvironments();
  const connected: ReadonlyArray<string> = useConnectedEnvironmentIds();
  return {
    label: environments.find((entry) => entry.environmentId === environmentId)?.label ?? "",
    offline: !connected.includes(environmentId),
  };
}

/** The thread also waits for an approval, whose controls show only once that is what's chosen. */
function ApprovalNote(props: { readonly onOpen: () => void }) {
  const gt = useGT();
  return (
    <div className="chat-content-lane flex min-h-7 items-center gap-1.5 px-1 pb-1 text-muted-foreground text-xs">
      <span>{gt`Its thread also waits for your approval.`}</span>
      <InlineButton onClick={props.onOpen}>{gt`Show it`}</InlineButton>
    </div>
  );
}

/** What is typed for one of a thread's requests, apart from its reply and its next request. */
export const deskRequestDraftId = (threadRef: ScopedThreadRef, requestKey: string): DraftId =>
  queuedRunEditDraftId(threadRef, `request:${requestKey}`);

/** Writes to a thread: a reply, or an answer to what it asks for. */
export function DeskThreadDock(props: {
  readonly page: DeskDockPage;
  readonly threadRef: ScopedThreadRef;
  readonly requestKey: string | null;
  /** The request still waits. Once answered, what is typed is a reply to its thread. */
  readonly waiting: boolean;
}) {
  const gt = useGT();
  const { page, threadRef, requestKey } = props;
  const shell = useThreadShell(threadRef);
  const machine = useMachine(threadRef.environmentId);
  const title = shell === null ? gt`this thread` : inboxThreadTitle(shell.title, gt);
  const reply = requestKey === null || (shell !== null && !props.waiting);
  const requestDraft = requestKey === null ? null : deskRequestDraftId(threadRef, requestKey);
  const draftTarget = reply ? null : requestDraft;
  return (
    <>
      <TargetLine
        icon={reply ? ReplyIcon : MessageCircleQuestionMarkIcon}
        spoken={
          reply
            ? gt`Replying to ${{ thread: title }} on ${{ machine: machine.label }}`
            : gt`Answering ${{ thread: title }} on ${{ machine: machine.label }}`
        }
        actions={<ThreadActions page={page} threadRef={threadRef} />}
      >
        <span className="shrink-0">
          {reply ? (
            <T context="over the message box, followed by a thread's title">Reply to</T>
          ) : (
            <T context="over the message box, followed by the thread whose question it answers">
              Answer
            </T>
          )}
        </span>
        <span className="min-w-0 truncate font-medium text-foreground">{title}</span>
        <Machine environmentId={threadRef.environmentId} />
      </TargetLine>
      {reply && requestDraft !== null ? (
        <AnsweredRequestNotice from={requestDraft} threadRef={threadRef} />
      ) : null}
      {page.onApproval === null ? null : <ApprovalNote onOpen={page.onApproval} />}
      <div className="flex min-w-0">
        <InboxSplitChat
          key={`${scopedThreadKey(threadRef)}|${draftTarget ?? ""}`}
          threadRef={threadRef}
          hostRef={page.hostRef}
          itemKey={null}
          requestKey={requestKey}
          dock={{
            conversation: page.conversation,
            seen: page.seen,
            draftTarget,
            onComposer: page.onComposer,
          }}
          fallback={<GoneDraft from={threadRef} page={page} />}
        />
      </div>
    </>
  );
}

/** What was typed for a request that is answered by now, which no one but the user sends on. */
function AnsweredRequestNotice(props: {
  readonly from: DraftId;
  readonly threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const { from, threadRef } = props;
  const kept = useComposerDraftStore((store) => store.getComposerDraft(from)?.prompt ?? "");
  const hasDraft = useHasDraft(from);
  const taken = useHasDraft(threadRef);
  if (!hasDraft) return null;
  return (
    <>
      <TargetNotice
        action={
          // A reply already being written there is never written over.
          taken ? undefined : (
            <Button size="xs" variant="outline" onClick={() => moveDraft(from, threadRef)}>
              {gt`Use it as a reply`}
            </Button>
          )
        }
      >
        {gt`This request was answered. What you wrote for it is still here.`}
      </TargetNotice>
      <KeptText text={kept} />
    </>
  );
}

function KeptText(props: { readonly text: string }) {
  return props.text.trim() === "" ? null : (
    <p className="chat-content-lane mb-2 line-clamp-4 whitespace-pre-wrap rounded-2xl border border-border bg-card p-4 text-muted-foreground text-sm wrap-anywhere">
      {props.text}
    </p>
  );
}

/** In place of the composer of a thread that is gone: what was typed for it, and a way to keep it. */
function GoneDraft(props: { readonly from: ComposerThreadTarget; readonly page: DeskDockPage }) {
  const gt = useGT();
  const kept = useComposerDraftStore((store) => store.getComposerDraft(props.from)?.prompt ?? "");
  const hasDraft = useHasDraft(props.from);
  return (
    <div className="chat-content-lane flex flex-col gap-2 rounded-2xl border border-border bg-card p-4 text-sm">
      <p>
        {hasDraft
          ? gt`This thread is gone. What you wrote is still here.`
          : gt`This thread is gone.`}
      </p>
      {kept.trim() === "" ? null : (
        <p className="line-clamp-4 whitespace-pre-wrap text-muted-foreground wrap-anywhere">
          {kept}
        </p>
      )}
      <div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            if (hasDraft) carryToNew(props.page, () => props.from, gt);
            else props.page.onNew();
          }}
        >
          {hasDraft ? gt`Use it for new work` : gt`Start new work`}
        </Button>
      </div>
    </div>
  );
}

/**
 * A draft on its way to its Space's new work, whose own draft exists only once that shows. It is
 * taken from where it was typed (`take`) only as it lands.
 */
const pendingCarry: {
  current: { readonly take: () => ComposerThreadTarget; readonly spaceKey: string | null } | null;
} = { current: null };

function toastNewWorkTaken(gt: ReturnType<typeof useGT>) {
  toastManager.add({
    type: "info",
    title: gt`New work already has a draft. Send or clear that one first.`,
    description: gt`This text stays where it is.`,
  });
}

/** Takes a draft to new work, or leaves both where they are while new work has one of its own. */
function carryToNew(
  page: DeskDockPage,
  take: () => ComposerThreadTarget,
  gt: ReturnType<typeof useGT>,
) {
  if (page.newWorkTaken()) {
    toastNewWorkTaken(gt);
    return;
  }
  pendingCarry.current = { take, spaceKey: page.spaceKey };
  page.onNew();
}

/** An ask the message box answers, and where that goes. */
export interface DeskAsk {
  /** The ask as last listed: one that closes while it is answered keeps its message box. */
  readonly row: BoardItemRow | null;
  /** The thread its answers go to; null when they start one. */
  readonly threadRef: ScopedThreadRef | null;
  /** Its answers go elsewhere now, though something is typed for where they went. */
  readonly moved: boolean;
  /** The thread it goes to now where it was to start one, by its key; null for neither. */
  readonly joins: string | null;
  /** Its answers start a thread. With no thread either, nowhere takes them yet. */
  readonly starts: boolean;
}

/**
 * Pins where an ask's answers go while something is typed for it, whether to a thread or to a new
 * one in a project: a Board edit or a thread that is gone never takes the text along, nor does
 * leaving the ask or the app, nor an answer sent from another device. It follows the ask while
 * nothing is typed, and once the user says so (`answerThere`).
 */
export function useDeskAsk(itemKey: string | null, listed: BoardItemRow | null): DeskAsk {
  const [held, setHeld] = useState(listed);
  // Each look-up makes a new row around the Board's own item, which only a new read replaces.
  if (
    listed !== null &&
    (listed.key !== held?.key || listed.item !== held.item || listed.desk !== held.desk)
  ) {
    setHeld(listed);
  }
  const row = listed ?? (held?.key === itemKey ? held : null);
  const now = useAskThread(row);
  const { environments } = useEnvironments();
  const drafted = useHasInboxReply(row?.key ?? "");
  const pinned = useAnswerPlace(row?.key ?? null);
  const starts = row === null || now !== null ? null : resolveInboxItemTarget(row, environments);
  const place =
    now !== null
      ? scopedThreadKey(now)
      : starts?.kind === "new" || starts?.kind === "thread"
        ? boardDestinationKey(starts)
        : null;
  const key = row?.key ?? null;
  const pin = useStableCallback(() => {
    // One on its way comes back to where it was going if it fails.
    if (key === null || boardAnswerSending(key)) return;
    if (!drafted) {
      if (pinned !== null) rememberAnswerPlace(key, null);
    } else if (pinned === null && place !== null) rememberAnswerPlace(key, place);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the composer's draft store says when something is first typed for the ask, or nothing is any more, and where it was going is kept with it from then
  useEffect(pin, [pin, key, drafted, pinned, place]);
  if (row === null) return { row, threadRef: null, moved: false, joins: null, starts: false };
  if (pinned !== null && drafted) {
    const toNew = pinned.startsWith("new:") || pinned.startsWith("thread:");
    return {
      row,
      threadRef: toNew ? null : parseScopedThreadKey(pinned),
      // Nowhere to go says nothing yet: the Board or its projects may still be coming.
      moved: place !== null && pinned !== place,
      joins: null,
      starts: toNew,
    };
  }
  // It was to start a thread, and names one by now: with nothing typed it opens over that one.
  const joins = starts?.kind === "thread" ? place : null;
  return { row, threadRef: now, moved: false, joins, starts: starts?.kind === "new" };
}

/** Takes what is typed for an ask to where its answers go now. */
function answerThere(itemKey: string): void {
  rememberAnswerPlace(itemKey, null);
  countSplitOpen();
}

/** Answers an ask, over the thread it was opened with: that never changes under what is typed. */
export function DeskAskDock(props: {
  readonly page: DeskDockPage;
  readonly itemKey: string;
  readonly ask: DeskAsk;
  /** The ask as listed now; null once its Board drops it, or before it is read. */
  readonly row: BoardItemRow | null;
  /** Its Board has been read, so a missing ask is gone. */
  readonly loaded: boolean;
}) {
  const gt = useGT();
  const { page, itemKey, loaded } = props;
  const { row, threadRef, moved, joins, starts } = props.ask;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the Board gave the ask a thread while nothing was typed for it: its composer opens over that one, once per thread
  useEffect(() => {
    if (joins !== null) countSplitOpen();
  }, [joins]);
  const shell = useThreadShell(threadRef);
  const hidden = useHiddenThreadKeys();
  // The thread's own question takes the message box, and its Submit, before any ask does.
  const questionFirst = shell?.source.pendingRuntimeRequest?.kind === "user_input";
  // What was typed for a thread that is gone waits there for the user to say where it goes.
  const gone =
    threadRef !== null && (shell?.deletedAt != null || hidden.has(scopedThreadKey(threadRef)));
  useInboxReplyHere(moved || gone ? null : props.row, threadRef);
  const { sent } = useAnsweredBoardData(true);
  // Where an ask that starts a new thread puts its reply field.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const answersShow = useHasDockAnswers(props.row, threadRef) && !questionFirst && !moved;
  const onField = useStableCallback(() => page.onComposer());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the reply field sits in this element once it is there, and only a chat's composer says when it can take focus
  useEffect(() => {
    if (slot === null || !answersShow) return;
    const frame = requestAnimationFrame(onField);
    return () => cancelAnimationFrame(frame);
  }, [slot, answersShow, onField]);
  if (row === null) {
    return loaded ? (
      <LostAsk itemKey={itemKey} page={page} />
    ) : (
      <p className="chat-content-lane px-1 py-3 text-muted-foreground text-sm">
        {gt`Loading the board…`}
      </p>
    );
  }
  const answer = findBoardSentAnswer(sent, row.key, row.item);
  const followUp = isInboxAskInProgress(row.item, answer);
  const ask = plainBoardText(row.item.ask);
  const line = (
    <TargetLine
      icon={MessageCircleQuestionMarkIcon}
      spoken={
        questionFirst
          ? gt`Answering the thread's own question first`
          : followUp
            ? gt`Following up on ${{ ask }}`
            : gt`Answering ${{ ask }}`
      }
      actions={
        threadRef === null ? (
          <IconAction icon={XIcon} label={gt`Back to new work`} onClick={page.onNew} />
        ) : (
          <ThreadActions page={page} threadRef={threadRef} />
        )
      }
    >
      <span className={questionFirst ? "min-w-0 truncate" : "shrink-0"}>
        {questionFirst ? (
          <T context="over the message box, when the thread an ask's answer goes to has a question of its own waiting; followed by its thread's title">
            First, the thread's own question
          </T>
        ) : followUp ? (
          <T context="over the message box, followed by an ask already answered">Follow up on</T>
        ) : (
          <T context="over the message box, followed by the ask it answers">Answer</T>
        )}
      </span>
      {questionFirst ? null : (
        <span className="min-w-0 truncate font-medium text-foreground">{ask}</span>
      )}
      {starts && answersShow ? (
        <span className="shrink-0">{gt`· starts a new thread`}</span>
      ) : threadRef === null || answersShow ? null : (
        // Its answers say where they go, and let that be changed.
        <AskThreadName threadRef={threadRef} />
      )}
    </TargetLine>
  );
  const answers = answersShow ? (
    <div className="chat-composer-lane">
      <div
        data-desk-answers
        className="chat-content-lane max-h-[30dvh] overflow-y-auto px-1 pt-0.5 pb-2"
      >
        <InboxDockAnswers key={row.key} row={row} threadRef={threadRef} slot={slot} />
      </div>
    </div>
  ) : null;
  if (threadRef === null) {
    return (
      <>
        {line}
        {props.row === null && loaded ? (
          <HeldReply itemKey={itemKey} page={page} why="closed" />
        ) : moved ? (
          <HeldReply itemKey={itemKey} page={page} why="moved" />
        ) : (
          (answers ?? <HeldReply itemKey={itemKey} page={page} why="busy" />)
        )}
        <div ref={setSlot} className="chat-composer-lane pb-4 sm:pb-5" />
      </>
    );
  }
  return (
    <>
      {line}
      {props.row === null && loaded ? (
        <ClosedAskNotice itemKey={itemKey} threadRef={threadRef} onReply={page.onReply} />
      ) : (
        <MovedAskNotice row={row} threadRef={threadRef} moved={moved} />
      )}
      {page.onApproval === null ? null : <ApprovalNote onOpen={page.onApproval} />}
      {answers}
      <div className="flex min-w-0">
        <InboxSplitChat
          key={`${scopedThreadKey(threadRef)}|${itemKey}`}
          threadRef={threadRef}
          hostRef={page.hostRef}
          itemKey={itemKey}
          requestKey={null}
          dock={{ conversation: page.conversation, seen: page.seen, onComposer: page.onComposer }}
          fallback={
            <GoneDraft from={queuedRunEditDraftId(threadRef, `inbox:${itemKey}`)} page={page} />
          }
        />
      </div>
    </>
  );
}

function AskThreadName(props: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const shell = useThreadShell(props.threadRef);
  const { offline } = useMachine(props.threadRef.environmentId);
  if (shell === null) return null;
  return (
    <span className="max-w-2/5 shrink-0 truncate">
      {gt({ context: "where an answer goes, before a thread title" })`· in ${{
        thread: inboxThreadTitle(shell.title, gt),
      }}`}
      {offline ? (
        <span className="text-warning-foreground">
          {" "}
          {gt({ context: "after a machine's name" })`(offline)`}
        </span>
      ) : null}
    </span>
  );
}

function ClosedAskNotice(props: {
  readonly itemKey: string;
  readonly threadRef: ScopedThreadRef;
  readonly onReply: (threadRef: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const { threadRef, itemKey } = props;
  const from = queuedRunEditDraftId(threadRef, `inbox:${itemKey}`);
  const hasDraft = useHasDraft(from);
  const taken = useHasDraft(threadRef);
  return (
    <TargetNotice
      action={
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            // A reply already being written there is never written over.
            if (hasDraft && !taken) moveDraft(from, threadRef);
            props.onReply(threadRef);
          }}
        >
          {gt`Reply to its thread`}
        </Button>
      }
    >
      {hasDraft
        ? gt`This ask closed while you were writing. Your text is still here.`
        : gt`This ask closed.`}
    </TargetNotice>
  );
}

/** An ask the Board no longer has, opened again: what is still typed for it, by its key alone. */
function LostAsk(props: { readonly itemKey: string; readonly page: DeskDockPage }) {
  const gt = useGT();
  const { itemKey, page } = props;
  const overThread = useComposerDraftStore(() => askDraftKeys(itemKey)[0] ?? null);
  const kept = useComposerDraftStore((store) =>
    overThread === null ? "" : (store.getComposerDraft(overThread)?.prompt ?? ""),
  );
  const hasReply = useHasInboxReply(itemKey);
  if (overThread === null && hasReply) {
    return <HeldReply itemKey={itemKey} page={page} why="closed" />;
  }
  if (overThread === null) {
    return (
      <p className="chat-content-lane px-1 py-3 text-muted-foreground text-sm">
        {gt`This ask is no longer on the board.`}
      </p>
    );
  }
  return (
    <div className="chat-composer-lane">
      <TargetNotice
        action={
          <Button
            size="xs"
            variant="outline"
            onClick={() => carryToNew(page, () => overThread, gt)}
          >
            {gt`Use it for new work`}
          </Button>
        }
      >
        {gt`This ask closed while you were writing. Your text is still here.`}
      </TargetNotice>
      <KeptText text={kept} />
    </div>
  );
}

/** What was typed for an ask that was to start a thread, now that it can't be sent as it was. */
function HeldReply(props: {
  readonly itemKey: string;
  readonly page: DeskDockPage;
  /** Its answers go elsewhere, it closed, or it takes no answer while its bot works. */
  readonly why: "moved" | "closed" | "busy";
}) {
  const gt = useGT();
  const { itemKey, page, why } = props;
  const [text] = useLocalStorage(REPLY_DRAFT_KEY + itemKey, null, ReplyDraft);
  const files = useHasDraft(replyAttachmentsDraftId(itemKey));
  const kept = text !== null || files;
  if (!kept && why !== "closed") return null;
  return (
    <div className="chat-composer-lane">
      <TargetNotice
        action={
          why === "moved" ? (
            <Button size="xs" variant="outline" onClick={() => answerThere(itemKey)}>
              {gt`Answer there`}
            </Button>
          ) : kept ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => carryToNew(page, () => replyFieldDraft(itemKey), gt)}
            >
              {gt`Use it for new work`}
            </Button>
          ) : undefined
        }
      >
        {why === "moved"
          ? gt`This ask's answers go somewhere else now. Your text is still here.`
          : why === "busy"
            ? gt`This ask takes no answer right now. Your text is still here.`
            : kept
              ? gt`This ask closed while you were writing. Your text is still here.`
              : gt`This ask closed.`}
      </TargetNotice>
      <KeptText text={text ?? ""} />
    </div>
  );
}

/** Its answers go to another thread now. Nothing typed moves until the user says so. */
function MovedAskNotice(props: {
  readonly row: BoardItemRow;
  readonly threadRef: ScopedThreadRef;
  readonly moved: boolean;
}) {
  const gt = useGT();
  const { row, threadRef } = props;
  const { sent } = useAnsweredBoardData(true);
  const blocked = useInboxMessageBlock(row, threadRef, sent) === "moved";
  const moved = props.moved || blocked;
  const hasDraft = useHasInboxReply(row.key);
  const follow = moved && !hasDraft;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the Board moved where this ask's answers go while nothing was typed for it: its composer opens over the new place
  useEffect(() => {
    if (follow) countSplitOpen();
  }, [follow]);
  if (!moved || !hasDraft) return null;
  return (
    <TargetNotice
      action={
        <Button size="xs" variant="outline" onClick={() => answerThere(row.key)}>
          {gt`Answer there`}
        </Button>
      }
    >
      {gt`This ask's answers go to another thread now. Your text is still here.`}
    </TargetNotice>
  );
}

function openNewWorkDraft(
  store: ReturnType<typeof useComposerDraftStore.getState>,
  drafts: ReadonlyArray<DraftId>,
  project: EnvironmentProject,
): DraftId | null {
  const open = drafts.filter((id) => {
    const session = store.getDraftSession(id);
    return (
      session !== null &&
      session.promotedTo == null &&
      // The app may have handed an empty one on to another project, or another machine's copy.
      session.environmentId === project.environmentId &&
      session.projectId === project.id &&
      readThreadShell(scopeThreadRef(session.environmentId, session.threadId)) === null
    );
  });
  return (
    open.find((id) => composerDraftHasUserContent(store.getComposerDraft(id))) ?? open[0] ?? null
  );
}

const newWorkPlace = (spaceKey: string | null, project: EnvironmentProject) =>
  `${spaceKey ?? ""}|${boardProjectKey(project.environmentId, project.id)}`;

/** Whether new work in a Space's project already has something written. */
export function newWorkTaken(spaceKey: string | null, project: EnvironmentProject | null): boolean {
  if (project === null) return false;
  const store = useComposerDraftStore.getState();
  const draftId = openNewWorkDraft(store, readDeskDrafts(newWorkPlace(spaceKey, project)), project);
  return draftId !== null && composerDraftHasUserContent(store.getComposerDraft(draftId));
}

/** The draft new work is written in: the newest not sent, or one whose send failed and came back. */
function useNewWorkDraft(
  at: string,
  project: EnvironmentProject,
): {
  readonly draftId: DraftId | null;
  readonly sending: boolean;
} {
  const drafts = useDeskDrafts(at);
  const picked = useComposerDraftStore((store) => openNewWorkDraft(store, drafts, project));
  const sending = useComposerDraftStore((store) =>
    drafts.some((id) => store.getDraftSession(id)?.promotedTo != null),
  );
  return { draftId: picked, sending };
}

/** Starts new work in the Space's project, or asks which one that is. */
export function DeskNewDock(props: {
  readonly page: DeskDockPage;
  readonly spaceKey: string | null;
  readonly hub: DeskHubChoice<EnvironmentProject>;
  readonly onPickHub: (project: EnvironmentProject) => void;
  /** Its Board hasn't been read yet, so which project that is may still come. */
  readonly pending: boolean;
  /** The Space's threads new work may already belong to. */
  readonly threads: ReadonlyArray<DeskThreadChoice>;
}) {
  const gt = useGT();
  const { hub } = props.hub;
  const connected: ReadonlyArray<string> = useConnectedEnvironmentIds();
  if (hub !== null) {
    const at = newWorkPlace(props.spaceKey, hub);
    return <DeskDraftDock key={at} {...props} at={at} project={hub} />;
  }
  if (props.pending) return <div aria-hidden className="h-44" />;
  return (
    <div className="chat-composer-lane pb-5">
      <div className="chat-content-lane flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
        <p className="text-sm">
          {props.hub.choices.length === 0
            ? gt`Add a project to this Space to start work from here.`
            : gt`Where should new work in this Space start?`}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {props.hub.choices.slice(0, 6).map((project) => (
            <Button
              key={boardProjectKey(project.environmentId, project.id)}
              size="sm"
              variant="outline"
              className="max-w-full"
              disabled={!connected.includes(project.environmentId)}
              onClick={() => props.onPickHub(project)}
            >
              <ProjectFavicon project={project} className="size-4" />
              <span className="truncate">{project.title}</span>
              <MachineName environmentId={project.environmentId} />
            </Button>
          ))}
          {props.hub.choices.length > 6 ? (
            <HubMenu {...props} label={gt`More projects`} from={6} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function MachineName(props: { readonly environmentId: string }) {
  const { label } = useMachine(props.environmentId);
  return <span className="shrink-0 text-muted-foreground">{label}</span>;
}

function HubMenu(props: {
  readonly hub: DeskHubChoice<EnvironmentProject>;
  readonly onPickHub: (project: EnvironmentProject) => void;
  readonly label: string;
  readonly from?: number;
}) {
  const gt = useGT();
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="xs"
            variant="ghost"
            className="min-w-0"
            aria-label={gt`New work starts in ${{ project: props.label }}. Change it`}
          />
        }
      >
        <span className="truncate font-medium text-foreground">{props.label}</span>
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="start">
        {props.hub.choices.slice(props.from ?? 0).map((project) => (
          <MenuItem
            key={boardProjectKey(project.environmentId, project.id)}
            onClick={() => props.onPickHub(project)}
          >
            <ProjectFavicon project={project} className="size-4" />
            <span className="min-w-0 truncate">{project.title}</span>
            <MachineName environmentId={project.environmentId} />
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

export interface DeskThreadChoice {
  readonly title: string;
  readonly at: number;
  readonly threadRef: ScopedThreadRef;
}

function DeskDraftDock(
  props: Parameters<typeof DeskNewDock>[0] & {
    readonly at: string;
    readonly project: EnvironmentProject;
  },
) {
  const gt = useGT();
  const { page, project, at } = props;
  const { draftId, sending } = useNewWorkDraft(at, project);
  const session = useComposerDraftStore((store) =>
    draftId === null ? null : store.getDraftSession(draftId),
  );
  const newThread = useNewThreadHandler();
  const machine = useMachine(project.environmentId);
  const start = useStableCallback(async () => {
    const created = await newThread(
      { environmentId: project.environmentId, projectId: ProjectId.make(project.id) },
      { open: false },
    );
    if (created === null) return;
    if (sending) useDeskFocus.setState({ wanted: true });
    rememberDeskDraft(at, created.draftId);
  });
  const missing = draftId === null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a draft lives in the app's draft store, which must hold one before a composer can show it, also right after the last one went out
  useEffect(() => {
    if (missing) void start();
  }, [missing, start]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- brings along what was typed for a thread that is gone, once the draft it moves to is there
  useEffect(() => {
    const carry = pendingCarry.current;
    if (carry === null || draftId === null || carry.spaceKey !== props.spaceKey) return;
    pendingCarry.current = null;
    if (composerDraftHasUserContent(useComposerDraftStore.getState().getComposerDraft(draftId))) {
      toastNewWorkTaken(gt);
    } else moveDraft(carry.take(), draftId);
  }, [draftId, gt, props.spaceKey]);
  const parentPanel: SideChatParentPanel = {
    hostRef: page.hostRef,
    openToolDiff: () => {},
    runShellCommand: () => {},
  };
  return (
    <>
      <TargetLine
        icon={SquarePenIcon}
        spoken={gt`New work in ${{ project: project.title }} on ${{ machine: machine.label }}`}
        actions={
          sending ? (
            <span role="status" className="shrink-0 text-xs">
              {gt`Starting your last message…`}
            </span>
          ) : draftId === null ? null : (
            <ThreadMatches draftId={draftId} threads={props.threads} onReply={page.onReply} />
          )
        }
      >
        <span className="shrink-0">
          <T context="over the message box, followed by a project's name">New work in</T>
        </span>
        {props.hub.choices.length > 1 ? (
          <HubMenu hub={props.hub} onPickHub={props.onPickHub} label={project.title} />
        ) : (
          <span className="min-w-0 truncate font-medium text-foreground">{project.title}</span>
        )}
        <Machine environmentId={project.environmentId} />
      </TargetLine>
      {session === null || draftId === null ? (
        <div aria-hidden className="h-32" />
      ) : (
        <div className="flex min-w-0">
          <ChatView
            key={draftId}
            routeKind="draft"
            draftId={draftId}
            environmentId={session.environmentId}
            threadId={session.threadId}
            embedded={parentPanel}
            forkInboxPane={{ itemKey: null, requestKey: null }}
            forkDock={{ conversation: null, seen: false, onComposer: page.onComposer }}
          />
        </div>
      )}
    </>
  );
}

/**
 * Threads that what is typed may belong to. Picking one takes the draft there; a send never goes to
 * one on its own.
 */
function ThreadMatches(props: {
  readonly draftId: DraftId;
  readonly threads: ReadonlyArray<DeskThreadChoice>;
  readonly onReply: (threadRef: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const text = useDeferredValue(
    useComposerDraftStore((store) => store.getComposerDraft(props.draftId)?.prompt ?? ""),
  );
  const matches = matchDeskThreads(text, props.threads);
  if (matches.length === 0) return null;
  const pick = (threadRef: ScopedThreadRef) => {
    const taken = composerDraftHasUserContent(
      useComposerDraftStore.getState().getComposerDraft(threadRef),
    );
    if (!taken) moveDraft(props.draftId, threadRef);
    props.onReply(threadRef);
  };
  return (
    <Menu>
      <MenuTrigger render={<Button size="xs" variant="ghost-muted" data-desk-matches />}>
        {matches.length === 1
          ? gt`Continue a thread?`
          : gt`Continue one of ${{ count: matches.length }} threads?`}
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="end" side="top">
        {matches.map((match) => (
          <MenuItem key={scopedThreadKey(match.threadRef)} onClick={() => pick(match.threadRef)}>
            <ReplyIcon />
            <span className="min-w-0 truncate">{inboxThreadTitle(match.title, gt)}</span>
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
