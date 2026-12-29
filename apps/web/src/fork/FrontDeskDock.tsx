import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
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
import { findBoardSentAnswer, useAnsweredBoardData } from "./boardSentAnswers";
import { matchDeskThreads, type DeskHubChoice } from "./frontDesk.logic";
import { rememberDeskDraft, useDeskDrafts, useDeskFocus } from "./frontDeskStore";
import { isInboxAskInProgress } from "./inbox.logic";
import { InboxDockAnswers, useHasDockAnswers } from "./InboxItemView";
import { REPLY_DRAFT_KEY, ReplyDraft, useHasInboxReply, useInboxReplyHere } from "./inboxReply";
import { useAskThread } from "./InboxSplit";
import { InboxSplitChat } from "./InboxSplitChat";
import { countSplitOpen, useInboxUiStore } from "./inboxUiStore";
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
      {page.onApproval === null ? null : <ApprovalNote onOpen={page.onApproval} />}
      <div className="flex min-w-0">
        <InboxSplitChat
          key={scopedThreadKey(threadRef)}
          threadRef={threadRef}
          hostRef={page.hostRef}
          itemKey={null}
          requestKey={requestKey}
          dock={{ conversation: page.conversation, seen: page.seen, onComposer: page.onComposer }}
          fallback={<GoneDraft from={threadRef} page={page} />}
        />
      </div>
    </>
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
            if (hasDraft) {
              pendingCarry.current = { from: props.from, spaceKey: props.page.spaceKey };
            }
            props.page.onNew();
          }}
        >
          {hasDraft ? gt`Use it for new work` : gt`Start new work`}
        </Button>
      </div>
    </div>
  );
}

/** A draft on its way to its Space's new work, whose own draft exists only once that shows. */
const pendingCarry: {
  current: { readonly from: ComposerThreadTarget; readonly spaceKey: string | null } | null;
} = { current: null };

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
 * one in a project: a Board edit or a thread that is gone never takes the text along. Until then it
 * follows the ask, as it does once the user opens it again (`countSplitOpen`).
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
  const opens = useInboxUiStore((state) => state.splitOpens);
  const { environments } = useEnvironments();
  const { sent } = useAnsweredBoardData(row !== null);
  const drafted = useHasInboxReply(row?.key ?? "");
  const [pin, setPin] = useState<{
    readonly open: string;
    readonly place: string | null;
    readonly threadRef: ScopedThreadRef | null;
  } | null>(null);
  if (row === null) return { row, threadRef: null, moved: false, joins: null, starts: false };
  const open = `${opens}:${row.key}`;
  const starts = now === null ? resolveInboxItemTarget(row, environments) : null;
  const place =
    now !== null
      ? scopedThreadKey(now)
      : starts?.kind === "new" || starts?.kind === "thread"
        ? boardDestinationKey(starts)
        : null;
  // It was to start a thread, and names one by now: with nothing typed it opens over that one.
  const joins = starts?.kind === "thread" ? place : null;
  const pinned =
    pin !== null &&
    pin.open === open &&
    // Nowhere to go isn't a place to hold: the Board or its projects are still coming.
    pin.place !== null &&
    drafted &&
    findBoardSentAnswer(sent, row.key, row.item) === null;
  if (pinned) {
    const moved = pin.place !== place;
    return { row, threadRef: pin.threadRef, moved, joins: null, starts: pin.threadRef === null };
  }
  if (pin?.open !== open || pin.place !== place) setPin({ open, place, threadRef: now });
  return { row, threadRef: now, moved: false, joins, starts: starts?.kind === "new" };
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
    return (
      <p className="chat-content-lane px-1 py-3 text-muted-foreground text-sm">
        {loaded ? gt`This ask is no longer on the board.` : gt`Loading the board…`}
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
      {starts ? (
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
        {moved ? <HeldReply itemKey={itemKey} /> : answers}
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

/** What was typed for an ask that was to start a thread, now that its answers go elsewhere. */
function HeldReply(props: { readonly itemKey: string }) {
  const gt = useGT();
  const [text] = useLocalStorage(REPLY_DRAFT_KEY + props.itemKey, null, ReplyDraft);
  return (
    <div className="chat-composer-lane">
      <TargetNotice
        action={
          <Button size="xs" variant="outline" onClick={countSplitOpen}>
            {gt`Answer there`}
          </Button>
        }
      >
        {gt`This ask's answers go somewhere else now. Your text is still here.`}
      </TargetNotice>
      {text === null ? null : (
        <p className="chat-content-lane line-clamp-4 whitespace-pre-wrap rounded-2xl border border-border bg-card p-4 text-muted-foreground text-sm wrap-anywhere">
          {text}
        </p>
      )}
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
        <Button size="xs" variant="outline" onClick={countSplitOpen}>
          {gt`Answer there`}
        </Button>
      }
    >
      {gt`This ask's answers go to another thread now. Your text is still here.`}
    </TargetNotice>
  );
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
  const picked = useComposerDraftStore((store) => {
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
  });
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
    const at = `${props.spaceKey ?? ""}|${boardProjectKey(hub.environmentId, hub.id)}`;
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
      toastManager.add({
        type: "info",
        title: gt`New work already has a draft. The text for the thread that is gone stays with it.`,
      });
    } else moveDraft(carry.from, draftId);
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
