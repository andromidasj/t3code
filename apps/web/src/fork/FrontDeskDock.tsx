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
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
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
import { useStableCallback } from "~/hooks/useStableCallback";
import type { SideChatParentPanel } from "~/lib/sideChatPane";
import { readThreadShell, useThreadShell } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";

import { boardProjectKey, plainBoardText, type BoardItemRow } from "./board.logic";
import { useAnsweredBoardData } from "./boardSentAnswers";
import { matchDeskThreads, type DeskHubChoice } from "./frontDesk.logic";
import { rememberDeskDraft, useDeskDrafts, useDeskFocus } from "./frontDeskStore";
import { isInboxAskInProgress } from "./inbox.logic";
import { InboxDockAnswers, useHasDockAnswers } from "./InboxItemView";
import { useHasInboxReply, useInboxReplyHere } from "./inboxReply";
import { useAskThread } from "./InboxSplit";
import { InboxSplitChat } from "./InboxSplitChat";
import { countSplitOpen } from "./inboxUiStore";
import { inboxThreadTitle } from "./InboxSidebar";
import { useInboxMessageBlock, useOpenThread } from "./useInbox";
import { findBoardSentAnswer } from "./boardSentAnswers";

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

/** Writes to a thread: a reply, or an answer to what it asks for. */
export function DeskThreadDock(props: {
  readonly page: DeskDockPage;
  readonly threadRef: ScopedThreadRef;
  readonly requestKey: string | null;
}) {
  const gt = useGT();
  const { page, threadRef, requestKey } = props;
  const shell = useThreadShell(threadRef);
  const machine = useMachine(threadRef.environmentId);
  const title = shell === null ? gt`this thread` : inboxThreadTitle(shell.title, gt);
  return (
    <>
      <TargetLine
        icon={requestKey === null ? ReplyIcon : MessageCircleQuestionMarkIcon}
        spoken={
          requestKey === null
            ? gt`Replying to ${{ thread: title }} on ${{ machine: machine.label }}`
            : gt`Answering ${{ thread: title }} on ${{ machine: machine.label }}`
        }
        actions={<ThreadActions page={page} threadRef={threadRef} />}
      >
        <span className="shrink-0">
          {requestKey === null ? (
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
      <div className="flex min-w-0">
        <InboxSplitChat
          key={scopedThreadKey(threadRef)}
          threadRef={threadRef}
          hostRef={page.hostRef}
          itemKey={null}
          requestKey={requestKey}
          dock={{ conversation: page.conversation, onComposer: page.onComposer }}
          fallback={<GoneDraft from={threadRef} onNew={page.onNew} />}
        />
      </div>
    </>
  );
}

/** In place of the composer of a thread that is gone: what was typed for it, and a way to keep it. */
function GoneDraft(props: { readonly from: ComposerThreadTarget; readonly onNew: () => void }) {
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
            if (hasDraft) pendingCarry.from = props.from;
            props.onNew();
          }}
        >
          {hasDraft ? gt`Use it for new work` : gt`Start new work`}
        </Button>
      </div>
    </div>
  );
}

/** A draft on its way to new work, whose own draft exists only once that shows. */
const pendingCarry: { from: ComposerThreadTarget | null } = { from: null };

/** Answers an ask, over the thread it was opened with: that never changes under what is typed. */
export function DeskAskDock(props: {
  readonly page: DeskDockPage;
  readonly itemKey: string;
  /** The ask as listed now; null once its Board drops it, or before it is read. */
  readonly row: BoardItemRow | null;
  /** Its Board has been read, so a missing ask is gone. */
  readonly loaded: boolean;
}) {
  const gt = useGT();
  const { page, itemKey, loaded } = props;
  // An ask that closes while it is being answered keeps its composer, and what is in it.
  const [held, setHeld] = useState(props.row);
  if (props.row !== null && props.row !== held) setHeld(props.row);
  const row = props.row ?? held;
  const threadRef = useAskThread(row);
  // The thread's own question takes the message box, and its Submit, before any ask does.
  const questionFirst =
    useThreadShell(threadRef)?.source.pendingRuntimeRequest?.kind === "user_input";
  useInboxReplyHere(props.row, threadRef);
  const { sent } = useAnsweredBoardData(true);
  // Where an ask that starts a new thread puts its reply field.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const answersShow = useHasDockAnswers(props.row, threadRef) && !questionFirst;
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
      {threadRef === null ? (
        <span className="shrink-0">{gt`· starts a new thread`}</span>
      ) : answersShow ? null : (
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
        {answers}
        <div ref={setSlot} data-board-keys className="chat-composer-lane pb-4 sm:pb-5" />
      </>
    );
  }
  return (
    <>
      {line}
      {props.row === null && loaded ? (
        <ClosedAskNotice itemKey={itemKey} threadRef={threadRef} onReply={page.onReply} />
      ) : (
        <MovedAskNotice row={row} threadRef={threadRef} />
      )}
      {answers}
      <div className="flex min-w-0">
        <InboxSplitChat
          key={`${scopedThreadKey(threadRef)}|${itemKey}`}
          threadRef={threadRef}
          hostRef={page.hostRef}
          itemKey={itemKey}
          requestKey={null}
          dock={{ conversation: page.conversation, onComposer: page.onComposer }}
          fallback={
            <GoneDraft
              from={queuedRunEditDraftId(threadRef, `inbox:${itemKey}`)}
              onNew={page.onNew}
            />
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

/** Its answers go to another thread now. Nothing typed moves until the user says so. */
function MovedAskNotice(props: {
  readonly row: BoardItemRow;
  readonly threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const { row, threadRef } = props;
  const { sent } = useAnsweredBoardData(true);
  const moved = useInboxMessageBlock(row, threadRef, sent) === "moved";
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
function useNewWorkDraft(at: string): {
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
  const { draftId, sending } = useNewWorkDraft(at);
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
    const { from } = pendingCarry;
    if (from === null || draftId === null) return;
    pendingCarry.from = null;
    if (!composerDraftHasUserContent(useComposerDraftStore.getState().getComposerDraft(draftId))) {
      moveDraft(from, draftId);
    }
  }, [draftId]);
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
            forkDock={{ conversation: null, onComposer: page.onComposer }}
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
