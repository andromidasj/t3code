import { BoardExplain } from "./BoardExplain";
import { composerRequiresModifier } from "@t3tools/client-runtime/composer-shortcut-context";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT } from "gt-react";
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  PlusIcon,
  SendHorizontalIcon,
} from "lucide-react";
import {
  Fragment,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
  type RefCallback,
} from "react";
import { createPortal } from "react-dom";

import { ComposerSurface } from "~/components/chat/ComposerSurface";
import { MarkdownThreadLink } from "~/components/chat/MarkdownThreadLink";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { Button } from "~/components/ui/button";
import { Group, GroupSeparator } from "~/components/ui/group";
import { Input } from "~/components/ui/input";
import { Kbd } from "~/components/ui/kbd";
import {
  Menu,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import {
  type ComposerThreadTarget,
  composerDraftHasUserContent,
  DraftId,
  readComposerDraftPrompt,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { useComposerHandleContext } from "~/composerHandleContext";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";
import { useClientSettings } from "~/hooks/useSettings";
import { useHasSoftwareKeyboard, useSoftwareKeyboardOpen } from "~/hooks/useSoftwareKeyboardOpen";
import { cn, isMacPlatform } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { useShortcutModifierState } from "~/shortcutModifierState";
import {
  readThreadShell,
  useProject,
  useProjects,
  useThreadShell,
  useVisibleThreadShells,
} from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";

import { matchDeskProjects } from "./board.logic";
import {
  ATTACHED_ANSWER,
  BOARD_FALLBACK_ENVIRONMENT,
  boardAnswerChoices,
  boardAnswerMessage,
  boardAnswerPreview,
  boardDestinationKey,
  boardItemAnswers,
  boardItemRouting,
  boardRoutingRefs,
  readableBoardAnswer,
  resolveBoardAnswerTarget,
  writtenThreadRef,
  type BoardAnswerChoice,
  type BoardAnswerDestination,
} from "./boardAnswer.logic";
import { toastBoardSendFailure, useSendBoardAnswer } from "./boardAnswerSend";
import type { BoardDesk, BoardItem, BoardItemOption } from "./boardData";
import { BoardNewThreadControls } from "./BoardNewThreadControls";
import { useBoardReplyAttachments } from "./BoardReplyAttachments";
import { useBoardThreads } from "./boardThreads";
import {
  boardSentAsk,
  boardSentMessages,
  findBoardSentAnswer,
  findRevisedBoardAnswer,
  recordBoardSentAnswer,
  useBoardAnswerRoute,
  useBoardSentAnswers,
  type BoardAnswerRelease,
  type BoardSentMessage,
} from "./boardSentAnswers";
import { useOutboxEntry } from "./focusOutbox";
import { sendBoardMessage } from "./focusSend";
import { useForkSettings } from "./forkSettings";
import {
  inboxAnswerLabel,
  inboxAriaKeyShortcut,
  inboxTakesBareDigits,
  questionTakesInboxAnswerKey,
} from "./inboxShortcuts.logic";
import { inboxComposerItem } from "./inboxView";
import {
  moveReplyAttachments,
  REPLY_DRAFT_KEY,
  replyAttachmentsDraftId,
  ReplyDraft,
  saveReply,
  toastMessageFull,
  useBringInboxReply,
} from "./inboxReply";
import { boardAnswerRecheck } from "./useInbox";
import { ASK_LINK_CLASS, SentAnswerLink, SentTime } from "./SentAnswerLink";

const BOARD_KEYS_REGION = "[data-board-keys]";

/** Focus goes to an ask's card within its panel, so Page Down scrolls the ask. */
const focusItem = (region: HTMLElement | null) =>
  (region?.querySelector<HTMLElement>("article[data-fork-inbox-card]") ?? region)?.focus({
    preventScroll: true,
  });

/** Eight lines and the small textarea's padding; a longer reply scrolls inside. */
const REPLY_FIELD_STYLE = {
  maxHeight: "calc(8lh + 2 * (var(--spacing) - 1px))",
  resize: "none",
  // Keeps the line being typed clear of the focus ring once the field scrolls.
  scrollPaddingBlock: "calc(var(--spacing) - 1px)",
} as const;

/** The chat composer's look while a file is held over it. */
const DROP_CLASS = "bg-accent/45 ring-1 ring-inset ring-primary/70";

/** Whether a reply for this item, typed or attached, is saved on this device. */
export function hasBoardReplyDraft(itemKey: string): boolean {
  const { getComposerDraft } = useComposerDraftStore.getState();
  return (
    readLocalStorageValue(REPLY_DRAFT_KEY + itemKey, null, ReplyDraft) !== null ||
    composerDraftHasUserContent(getComposerDraft(replyAttachmentsDraftId(itemKey)))
  );
}

/** Adds `text` to the end of this item's typed reply, as a quote from a file its ask links. */
export function appendBoardReplyDraft(itemKey: string, text: string) {
  writeLocalStorageValue(
    REPLY_DRAFT_KEY + itemKey,
    (reply) => (reply === null ? text : `${reply.trimEnd()} ${text}`),
    null,
    ReplyDraft,
    { keepRejected: true },
  );
}

/**
 * One button per answer and a reply field that grows with its text. Either posts
 * `Board <id>: <answer>` once to where the item's answers go (see resolveBoardAnswerTarget), which
 * this Mac can change per item.
 */
export function BoardItemAnswer({
  answersRef,
  ...props
}: {
  itemKey: string;
  item: BoardItem;
  desk: BoardDesk;
  /** The environment the Board renders links in. */
  markdownEnvironmentId: EnvironmentId | null;
  /** The thread the Board sits beside, so a sent thread's link opens next to it. */
  panelThreadRef: ScopedThreadRef | null;
  /** Runs once an answer is sent, after the sent state is saved. */
  onSent?: () => void;
  /** The standalone Board has no live composer. Open the answer thread after staging its draft. */
  onOpenDraft?: ((ref: ScopedThreadRef) => void) | undefined;
  /** Once an answer is on its way, its pick and when it went stand in for the choices and reply. */
  collapseWhenSent?: boolean;
  optionsOnly?: boolean;
  /** Just the answer buttons, on one line that cuts them to fit, for the Inbox's Latest ask bar. */
  oneLine?: boolean;
  /** The answer buttons' own element, which the Inbox watches. */
  answersRef?: RefCallback<HTMLElement> | undefined;
  /** Where the reply field and where answers go sit instead, as a chat's composer; null until there. */
  dock?: HTMLElement | null;
  /** Shows nothing but the docked reply field: the answers are elsewhere (Focus's tray). */
  replyOnly?: boolean;
  /** Labels the first nine buttons with their answer key, as the Inbox's item view binds them. */
  numbered?: boolean;
  /** The thread shows a provider question, which may take the answer key from the buttons. */
  pendingQuestion?: boolean;
  /** Takes "Add to my message" instead of the open chat's draft, such as the Inbox's composer. */
  onAddToDraft?: (answer: string) => boolean;
  /** Runs after this Mac picks where the item's answers go, to open the ask there. */
  onPickDestination?: (destination: BoardAnswerDestination | null) => void;
  /** Takes an option picked here instead of sending it. */
  onAnswer?: ((answer: string) => void) | undefined;
}) {
  const gt = useGT();
  const { item, itemKey } = props;
  const composerRef = useComposerHandleContext();
  const { environments } = useEnvironments();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const connectedIds = useConnectedEnvironmentIds();
  const [sentAnswers, setSentAnswers] = useBoardSentAnswers();
  const [override, setOverride] = useBoardAnswerRoute(itemKey, item.thread);
  const [pasting, setPasting] = useState(false);
  // Kept like a chat composer draft, across navigation and restarts, until sent or added to a message.
  const [savedReply] = useLocalStorage(REPLY_DRAFT_KEY + itemKey, null, ReplyDraft);
  const reply = savedReply ?? "";
  const setReply = (text: string) => saveReply(itemKey, text === "" ? null : text);
  const [sending, setPending] = useState<string | null>(null);
  // On its way from another card too, as one opened again while its answer waits its turn.
  const inLine = useOutboxEntry(itemKey);
  const pending = inLine?.answer ?? sending;
  const [error, setError] = useState<string | null>(null);
  const sendAnswer = useSendBoardAnswer();
  const bringReply = useBringInboxReply();
  const modifiers = useShortcutModifierState();
  const isMac = isMacPlatform(navigator.platform);
  const modifierHeld = isMac ? modifiers.metaKey : modifiers.ctrlKey;
  const { inboxShortcuts } = useForkSettings();
  const sendShortcut = useClientSettings((settings) => settings.sendShortcut);
  const isSoftwareKeyboardOpen = useSoftwareKeyboardOpen();
  const hasSoftwareKeyboard = useHasSoftwareKeyboard();

  const answers = boardItemAnswers(item);
  const sent = findBoardSentAnswer(sentAnswers, itemKey, item);
  const revised = findRevisedBoardAnswer(sentAnswers, itemKey, item);
  const row = { item, desk: props.desk };
  const findThread = useBoardThreads(boardRoutingRefs(row, override));
  const routing = boardItemRouting(row, override, {
    environments,
    projects,
    threads,
    findThread,
  });
  const target = resolveBoardAnswerTarget(routing);
  const defaultTarget = resolveBoardAnswerTarget({ ...routing, override: null });
  // Read when the menu opens, so recent threads don't reshuffle under the pointer.
  const readChoices = () =>
    boardAnswerChoices(routing, matchDeskProjects(props.desk, projects), threads);
  const pickDestination = (destination: BoardAnswerDestination | null) => {
    if (attached.busyToMove()) return;
    const same =
      destination !== null &&
      (defaultTarget.kind === "thread" || defaultTarget.kind === "new") &&
      boardDestinationKey(destination) === boardDestinationKey(defaultTarget);
    setOverride(same ? null : destination);
    setError(null);
    // Elsewhere than an open Inbox ask, the answer goes on in this card's field, wherever it goes.
    if (props.onPickDestination) props.onPickDestination(destination);
    else bringReply(itemKey, null, true);
  };
  const targetEnvironmentId =
    target.kind === "thread" || target.kind === "new"
      ? EnvironmentId.make(target.environmentId)
      : null;
  const connected = targetEnvironmentId !== null && connectedIds.includes(targetEnvironmentId);
  // A bot working on the item already has an answer; a second would race it.
  const working = item.status === "working";
  const locked = sent !== null || pending !== null || !connected || working;
  const linkEnvironmentId = props.markdownEnvironmentId ?? targetEnvironmentId;
  const docked = props.dock !== undefined;
  const collapsed = props.collapseWhenSent === true && (sent !== null || pending !== null);
  const replyShown =
    !props.oneLine && (docked ? props.dock != null : !collapsed && !props.optionsOnly);
  const attached = useBoardReplyAttachments({
    itemKey,
    environmentId: targetEnvironmentId,
    shown: replyShown,
    accepting: replyShown && !locked,
    onError: setError,
  });
  const { formRef } = attached;
  // As the chat composer has an attachment that goes out without a word.
  const replyText = reply.trim() === "" && attached.count > 0 ? ATTACHED_ANSWER : reply;

  /** Sends `answer`; `fromReply` when it is the Reply field's, which clears once it is sent. */
  const send = async (answer: string, fromReply = false) => {
    const text = answer.trim();
    if (text === "" || locked || (fromReply && attached.busy())) return;
    const asked = { key: itemKey, ...row };
    const attachmentsFrom = fromReply && attached.count > 0 ? attached.draftId : undefined;
    const recheck = boardAnswerRecheck(asked, environments, gt);
    const slow = target.kind === "new" || attachmentsFrom !== undefined;
    const line = { row: asked, answer: text, recheck, gt, slow };
    const result = await sendBoardMessage(line, async (turn) => {
      const result = await sendAnswer({
        itemKey,
        item,
        target,
        text,
        attachmentsFrom,
        recheck,
        ...turn,
        onStart: () => {
          setPending(text);
          setError(null);
        },
      });
      if (result.kind === "sent") {
        setSentAnswers((current) =>
          recordBoardSentAnswer(current, itemKey, {
            answer: text,
            ...boardSentAsk(item),
            sentAt: result.sentAt,
            environmentId: result.environmentId,
            threadId: result.threadId,
            messageId: result.messageId,
          }),
        );
      }
      return result;
    });
    setPending(null);
    switch (result.kind) {
      case "skipped":
        return;
      case "no-model":
        setError(gt`${{ project: result.projectTitle }} has no model to start a thread with.`);
        return;
      case "blocked":
        toastBoardSendFailure(result, gt);
        return;
      case "failed":
        // An upload can fail long after the card closed, which then has nowhere to say it.
        if (fromReply && formRef.current === null) toastBoardSendFailure(result, gt);
        else if (!result.interrupted) setError(result.message ?? gt`Couldn't send the answer.`);
        return;
    }
    // Text typed since, after the ask was opened again while this went out, stays a draft.
    if (
      fromReply &&
      readLocalStorageValue(REPLY_DRAFT_KEY + itemKey, null, ReplyDraft) === answer
    ) {
      saveReply(itemKey, null);
    }
    const field = formRef.current;
    if (field?.contains(document.activeElement)) {
      focusItem(field.closest<HTMLElement>(BOARD_KEYS_REGION));
    }
    props.onSent?.();
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void send(replyText, true);
  };
  // Enter sends or adds a line as in the chat composer (composerSubmissionIntentForKey). Escape
  // leaves the field for the item, where J/K and Escape work again.
  const onReplyKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      if (canDraft && (isMac ? event.metaKey : event.ctrlKey)) {
        event.preventDefault();
        addReply();
        return;
      }
      if (event.shiftKey || event.altKey) return;
      const onSoftwareKeyboard =
        isSoftwareKeyboardOpen || (hasSoftwareKeyboard && event.code === "");
      const plain = !event.metaKey && !event.ctrlKey;
      if (plain && (onSoftwareKeyboard || composerRequiresModifier(sendShortcut, reply))) return;
      event.preventDefault();
      if (!event.repeat) void send(replyText, true);
      return;
    }
    if (event.key !== "Escape") return;
    const region = event.currentTarget.closest<HTMLElement>(BOARD_KEYS_REGION);
    if (region === null) return;
    event.preventDefault();
    event.stopPropagation();
    focusItem(region);
  };

  const threadLink = (environmentId: string, threadId: string) =>
    linkEnvironmentId === null ? null : (
      <MarkdownThreadLink
        environmentId={linkEnvironmentId}
        threadRef={props.panelThreadRef ?? undefined}
        link={{
          environmentId: EnvironmentId.make(environmentId),
          threadId: ThreadId.make(threadId),
        }}
        label={null}
      />
    );

  const destinationLabel = (destination: BoardAnswerDestination) =>
    destination.kind === "thread" ? (
      threadLink(destination.environmentId, destination.threadId)
    ) : (
      <span>{gt`a new thread in ${{ project: destination.projectTitle }}`}</span>
    );

  // One line beside its icon in the dock, which can't scroll and would push the ask off screen.
  const quoteClass = props.dock == null ? undefined : "max-w-[calc(100%-1.25rem)] truncate";
  const status = (() => {
    if (sent !== null) {
      return (
        <>
          <CheckIcon className="size-3.5 shrink-0 text-success" />
          <span
            className={quoteClass}
          >{gt`Sent "${{ answer: readableBoardAnswer(sent.answer) }}" to`}</span>
          {threadLink(sent.environmentId, sent.threadId)}
          <span>
            · <SentTime at={sent.sentAt} />
          </span>
        </>
      );
    }
    if (pending !== null) {
      return (
        <>
          <Spinner className="size-3.5" />
          <span className={quoteClass}>
            {pending === ""
              ? gt`Sending…`
              : gt`Sending "${{ answer: readableBoardAnswer(pending) }}"…`}
          </span>
        </>
      );
    }
    if (working) {
      return <span>{gt`The bot is working on your answer.`}</span>;
    }
    if (pasting) {
      return (
        <Input
          size="sm"
          autoFocus
          className="min-w-0 flex-1"
          placeholder={gt`Paste a t3-thread:// link, then Enter`}
          aria-label={gt`Thread link for this item's answers`}
          onBlur={() => setPasting(false)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setPasting(false);
              return;
            }
            if (event.key !== "Enter") return;
            event.preventDefault();
            // Kept as written: the routing finds which thread it names, decoded or not.
            const written = writtenThreadRef(event.currentTarget.value);
            if (written === null) {
              setError(gt`That isn't a T3 thread link.`);
              return;
            }
            pickDestination({ kind: "thread", ...written });
            setPasting(false);
          }}
        />
      );
    }
    const changeMenu = (
      <AnswerRouteMenu
        desk={props.desk}
        readChoices={readChoices}
        currentKey={
          target.kind === "thread" || target.kind === "new" ? boardDestinationKey(target) : null
        }
        overridden={override !== null}
        onPick={pickDestination}
        onPaste={() => setPasting(true)}
      />
    );
    const newThreadControls =
      target.kind === "new" && connected && !props.oneLine ? (
        <BoardNewThreadControls
          itemKey={itemKey}
          environmentId={EnvironmentId.make(target.environmentId)}
          projectId={ProjectId.make(target.projectId)}
        />
      ) : null;
    if (error !== null) {
      return (
        <>
          <span className="text-destructive-foreground">{error}</span>
          {changeMenu}
          {newThreadControls}
        </>
      );
    }
    switch (target.kind) {
      case "bad-link":
        return (
          <>
            <span>{gt`This item's thread isn't a T3 thread link.`}</span>
            {changeMenu}
          </>
        );
      case "none":
        return (
          <>
            <span>{gt`Nowhere to send answers yet: the item and its desk name no thread.`}</span>
            {changeMenu}
          </>
        );
      default:
        return connected ? (
          <>
            <span>{gt`Answers go to`}</span>
            {destinationLabel(target)}
            {changeMenu}
            {newThreadControls}
          </>
        ) : (
          <>
            <span>{gt`Connect to this item's machine to answer it.`}</span>
            {changeMenu}
          </>
        );
    }
  })();

  const { onOpenDraft, panelThreadRef, onAddToDraft } = props;
  const canDraft = onAddToDraft
    ? true
    : onOpenDraft
      ? target.kind === "thread" && connected
      : composerRef !== null && panelThreadRef !== null;
  /** Adds `answer` to the message being written; `onAdded` gets that message's draft. */
  const addToMessage = (answer: string, onAdded?: (draft: ComposerThreadTarget) => void) => {
    if (onAddToDraft) return onAddToDraft(answer);
    const message = boardAnswerMessage(item.id, answer);
    const suffix = (prompt: string) =>
      prompt !== "" && !prompt.endsWith("\n") ? `\n${message}` : message;
    const targetRef =
      target.kind === "thread"
        ? scopeThreadRef(EnvironmentId.make(target.environmentId), ThreadId.make(target.threadId))
        : null;
    const openHere =
      !onOpenDraft &&
      panelThreadRef !== null &&
      (targetRef === null ||
        (targetRef.environmentId === panelThreadRef.environmentId &&
          targetRef.threadId === panelThreadRef.threadId));
    const inboxItem = openHere ? inboxComposerItem() : null;
    if (inboxItem !== null && inboxItem !== itemKey) {
      // The open chat's composer answers another Inbox item, which would send this line as its own.
      toastManager.add({ type: "info", title: gt`Open this ask to answer it.` });
      return false;
    }
    if (openHere) {
      const composer = composerRef?.current;
      const context = composer?.getSendContext();
      const draftKey = composer?.getAttachmentTargetKey();
      if (
        context &&
        !context.answeringPendingUserInput &&
        // The Inbox item's own composer adds its `Board <id>:` when it sends.
        (inboxItem === null
          ? composer?.insertTextAtEnd(suffix(context.prompt))
          : composer?.insertTextAtEnd(answer, { ensureLeadingBoundary: true }))
      ) {
        useRightPanelStore.getState().setMaximized(panelThreadRef, false);
        if (draftKey !== undefined) onAdded?.(DraftId.make(draftKey));
        return true;
      }
    } else if (targetRef) {
      // The answer thread isn't the open chat, so its draft takes the line without leaving this view.
      const thread = readThreadShell(targetRef);
      const prompt = readComposerDraftPrompt(targetRef);
      if (thread && !thread.deletedAt && !thread.archivedAt && prompt !== null) {
        useComposerDraftStore.getState().setPrompt(targetRef, prompt + suffix(prompt));
        onAdded?.(targetRef);
        const title = thread.title.trim() === "" ? gt`Untitled thread` : thread.title;
        if (onOpenDraft) onOpenDraft(targetRef);
        else toastManager.add({ type: "success", title: gt`Added to your draft in ${{ title }}` });
        return true;
      }
    }
    toastManager.add({
      type: "error",
      title: gt`Unable to add to your message`,
      description: gt`The composer is busy; try again once it is ready.`,
    });
    return false;
  };
  const replyDisabled = locked || replyText.trim() === "";
  const addReply = () => {
    if (replyDisabled || attached.busy()) return;
    const added = addToMessage(replyText, (draft) => {
      if (moveReplyAttachments(itemKey, draft)) toastMessageFull(gt);
    });
    if (added) setReply("");
  };
  // Like the chat composer's Send turning into Queue: holding ⌘ (Ctrl elsewhere) adds instead.
  const showAdd = canDraft && modifierHeld;
  const withDraftMenu = (button: ReactElement, option?: BoardItemOption) => {
    if (!canDraft) return button;
    const disabled = option ? locked : replyDisabled;
    return (
      <Group key={option?.label} className={cn("max-w-full", props.oneLine && "min-w-0")}>
        {button}
        <GroupSeparator />
        <Menu>
          <MenuTrigger
            type="button"
            disabled={disabled}
            aria-label={
              option
                ? gt`More ways to answer "${{ answer: option.label }}"`
                : gt`More actions for ${{ label: gt`Reply` }}`
            }
            render={
              <Button
                size="icon-sm"
                className={option && !props.oneLine ? "h-auto sm:h-auto" : undefined}
                variant={option?.recommended ? "default" : "outline"}
              />
            }
          >
            <ChevronDownIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end" side="bottom">
            <MenuItem
              disabled={disabled}
              onClick={() => {
                if (disabled) return;
                if (option) addToMessage(option.label);
                else addReply();
              }}
            >
              {gt`Add to my message`}
            </MenuItem>
          </MenuPopup>
        </Menu>
      </Group>
    );
  };
  // Where the choices were, so an answered ask never looks unanswered.
  const pick = collapsed ? sent : null;
  const isPicked = (label: string) =>
    sent !== null && boardSentMessages(sent).some((message) => message.answer === label);
  const bareDigitAnswers =
    props.numbered === true && !locked && inboxTakesBareDigits(inboxShortcuts);
  // The Inbox key gate yields these chords to the question, so the buttons don't advertise them.
  const keysShown = !(
    props.pendingQuestion && questionTakesInboxAnswerKey(inboxShortcuts, navigator.platform)
  );

  const field = {
    rows: 1,
    value: reply,
    placeholder: gt`Reply…`,
    "aria-label": gt`Reply`,
    disabled: sent !== null || !connected || working,
    readOnly: pending !== null,
    onChange: (event: ChangeEvent<HTMLTextAreaElement>) => setReply(event.currentTarget.value),
    onKeyDown: onReplyKeyDown,
    onPaste: attached.onPaste,
  };
  // Held still while it goes out, as the text is.
  const attachments = attached.strip && <div inert={pending !== null}>{attached.strip}</div>;

  const dockedField =
    props.dock == null
      ? null
      : createPortal(
          <>
            <ComposerSurface.Shell>
              <ComposerSurface.Host>
                <form
                  ref={attached.bindForm}
                  className={cn(
                    "relative z-10 flex flex-col rounded-2xl",
                    attached.dragActive && DROP_CLASS,
                  )}
                  onSubmit={onSubmit}
                >
                  {attachments && <div className="px-3.5 pt-3">{attachments}</div>}
                  <textarea
                    className="field-sizing-content max-h-[calc(8lh+1rem)] min-h-[2lh] w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-base text-foreground outline-none wrap-anywhere placeholder:text-muted-foreground/70 disabled:opacity-64 sm:text-sm"
                    {...field}
                  />
                  <div className="flex min-w-0 items-end gap-2 px-2.5 pb-2.5">
                    <div className="@container/answer-route flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-1 ps-1 text-muted-foreground text-xs">
                      {status}
                    </div>
                    <div className="flex h-8 shrink-0 items-center">{attached.button}</div>
                    <button
                      type="submit"
                      // Not `disabled`: focus stays here through its own send.
                      aria-disabled={replyDisabled || undefined}
                      aria-label={gt`Send`}
                      className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-message-action text-message-action-foreground shadow-xs outline-none hover:bg-message-action-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-disabled:pointer-events-none aria-disabled:bg-foreground/12 aria-disabled:text-muted-foreground aria-disabled:shadow-none"
                    >
                      {pending === null ? (
                        <ArrowUpIcon aria-hidden className="size-4" />
                      ) : (
                        <Spinner size="sm" aria-hidden />
                      )}
                    </button>
                  </div>
                </form>
              </ComposerSurface.Host>
            </ComposerSurface.Shell>
            {/* The chat composer's bottom inset, so stepping between asks moves nothing. */}
            <div
              aria-hidden
              className="h-[calc(env(safe-area-inset-bottom)+1rem)] sm:h-[calc(env(safe-area-inset-bottom)+1.25rem)]"
            />
          </>,
          props.dock,
        );
  if (props.replyOnly) return dockedField;
  return (
    <section aria-label={gt`Answer`} className="flex flex-col gap-2">
      {!props.optionsOnly &&
      !props.oneLine &&
      connected &&
      target.kind === "thread" &&
      !collapsed ? (
        <div className="flex flex-wrap items-center gap-1">
          <BoardExplain
            key={JSON.stringify([itemKey, target.environmentId, target.threadId])}
            target={target}
            panelRef={props.panelThreadRef}
            item={item}
          />
        </div>
      ) : null}
      {revised === null || working || props.oneLine ? null : (
        <ReturnedNote sent={revised.sent} release={revised.release} />
      )}
      {pick === null ? null : (
        <ul aria-label={gt`What you sent`} className="flex min-w-0 flex-col gap-1.5">
          {boardSentMessages(pick).map((message) => (
            <li
              key={message.sentAt}
              data-board-sent-answer
              className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-xs"
            >
              <span className="inline-flex min-w-0 items-start gap-1.5 font-medium text-foreground text-sm">
                <CheckIcon aria-hidden className="mt-0.75 size-3.5 shrink-0 text-success" />
                <span className="line-clamp-3 whitespace-pre-line wrap-anywhere">
                  {readableBoardAnswer(message.answer).replace(/\n\s*\n/g, "\n")}
                </span>
              </span>
              <span className="inline-flex min-w-0 items-center gap-1">
                <span className="shrink-0">
                  <T context="when an answer was sent, followed by the thread it went to">
                    Sent <SentTime at={message.sentAt} /> to
                  </T>
                </span>
                {threadLink(message.environmentId, message.threadId)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {answers.length === 0 || collapsed || pick !== null ? null : (
        <div
          ref={answersRef}
          data-ask-answers={props.oneLine ? undefined : ""}
          role="group"
          aria-label={gt`Answers`}
          tabIndex={props.oneLine ? undefined : -1}
          // The chat's type-to-focus leaves these digits to the answers, as for a pending question.
          data-pending-user-input-options={
            bareDigitAnswers ? Math.min(answers.length, 9) : undefined
          }
          className={cn(
            "gap-1.5",
            // Equal shares of the line, less for an answer that needs less, so a short one stays whole.
            props.oneLine
              ? "grid min-w-0 auto-cols-[minmax(0,max-content)] grid-flow-col"
              : "-my-1 flex flex-wrap rounded-md py-1 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          )}
        >
          {answers.map((option, index) => {
            const variant = option.recommended ? "default" : "outline";
            const shortcut = props.numbered && index < 9 ? index + 1 : null;
            const shownKey = keysShown ? shortcut : null;
            const keyLabel =
              shownKey === null
                ? null
                : inboxAnswerLabel(inboxShortcuts, shownKey, navigator.platform);
            const button = (
              <Button
                key={option.label}
                size={props.oneLine ? "sm" : "sm-multiline"}
                className="min-w-0 shrink wrap-anywhere"
                variant={variant}
                data-board-option={shortcut ?? undefined}
                aria-keyshortcuts={
                  shownKey === null
                    ? undefined
                    : inboxAriaKeyShortcut(inboxShortcuts, "answer", navigator.platform, shownKey)
                }
                // Not `disabled`: focus stays on the button that sent, so the Board's keys still work.
                aria-disabled={locked || undefined}
                aria-pressed={sent === null ? undefined : isPicked(option.label)}
                onClick={(event) => {
                  // A double-click's first click can bring another ask's button under its second.
                  if (event.detail > 1) return;
                  if (canDraft && (isMac ? event.metaKey : event.ctrlKey)) {
                    if (!locked) addToMessage(option.label);
                    return;
                  }
                  if (props.onAnswer) props.onAnswer(option.label);
                  else void send(option.label);
                }}
              >
                {isPicked(option.label) ? <CheckIcon /> : null}
                <span className={props.oneLine ? "min-w-0 truncate" : "min-w-0 text-start"}>
                  {option.label}
                </span>
                {option.recommended ? <span className="sr-only">{gt`(recommended)`}</span> : null}
                {keyLabel === null ? null : (
                  <AnswerKeyHint filled={variant === "default"}>{keyLabel}</AnswerKeyHint>
                )}
              </Button>
            );
            return withDraftMenu(
              props.oneLine ? (
                <Tooltip>
                  <TooltipTrigger render={button} />
                  <TooltipPopup>{option.label}</TooltipPopup>
                </Tooltip>
              ) : (
                button
              ),
              option,
            );
          })}
        </div>
      )}
      {docked || !replyShown ? null : (
        <form
          ref={attached.bindForm}
          className={cn(
            "flex flex-wrap items-end gap-1.5 rounded-md",
            attached.dragActive && DROP_CLASS,
          )}
          onSubmit={onSubmit}
        >
          {attachments && <div className="w-full">{attachments}</div>}
          <Textarea size="sm" className="min-w-0 flex-1" style={REPLY_FIELD_STYLE} {...field} />
          {attached.button}
          {withDraftMenu(
            <Button
              type="submit"
              size="sm"
              variant="outline"
              aria-disabled={replyDisabled || undefined}
              onClick={(event) => {
                // As for the answers above: another ask's saved reply could go.
                if (event.detail > 1) return event.preventDefault();
                if (!canDraft || !(isMac ? event.metaKey : event.ctrlKey)) return;
                event.preventDefault();
                addReply();
              }}
            >
              {showAdd ? <PlusIcon /> : <SendHorizontalIcon />}
              {showAdd ? gt`Add` : gt`Send`}
            </Button>,
          )}
        </form>
      )}
      {props.oneLine || pick !== null || docked ? null : (
        <div className="@container/answer-route flex min-w-0 flex-wrap items-center gap-1 text-muted-foreground text-xs container-unskipped">
          {status}
        </div>
      )}
      {dockedField}
    </section>
  );
}

/** "you answered 3:42 PM", which opens the chat at that message. */
function AnsweredLink(props: { readonly sent: BoardSentMessage }) {
  return (
    <SentAnswerLink sent={props.sent} className={ASK_LINK_CLASS}>
      <T context="when an answer was sent; follows why its ask is back, as in: Changed since">
        you answered <SentTime at={props.sent.sentAt} />
      </T>
    </SentAnswerLink>
  );
}

/**
 * Why an answered ask is back, on one line: the reason and a link to the message always show, and
 * a preview of the message takes what room is left.
 */
function ReturnedNote(props: {
  readonly sent: BoardSentMessage;
  readonly release: BoardAnswerRelease;
}) {
  const { sent, release } = props;
  return (
    <p
      data-board-revised-answer={release}
      className="flex min-w-0 gap-1 whitespace-nowrap text-muted-foreground text-xs"
    >
      <span className="max-w-full shrink-0 truncate">
        {release === "reworded" ? (
          <T context="an answered ask reads differently now">
            Changed since <AnsweredLink sent={sent} />:
          </T>
        ) : release === "rescheduled" ? (
          <T context="an answered ask was snoozed later">
            Snoozed after <AnsweredLink sent={sent} />:
          </T>
        ) : (
          <T context="a bot worked on an answered ask and is asking again">
            Bot worked on it after <AnsweredLink sent={sent} />:
          </T>
        )}
      </span>{" "}
      <span className="min-w-0 truncate">"{boardAnswerPreview(sent.answer)}"</span>
    </p>
  );
}

/** Picks where one item's answers go on this Mac: a listed place or a pasted thread link. */
export function AnswerRouteMenu(props: {
  desk: BoardDesk;
  readChoices: () => ReadonlyArray<BoardAnswerChoice>;
  currentKey: string | null;
  overridden: boolean;
  onPick: (destination: BoardAnswerDestination | null) => void;
  /** Unset where there is no field to paste a link in. */
  onPaste?: () => void;
}) {
  const gt = useGT();
  const [choices, setChoices] = useState<ReadonlyArray<BoardAnswerChoice>>([]);
  const pick = (key: string) => {
    const choice = choices.find((entry) => entry.key === key);
    if (choice !== undefined) props.onPick(choice.destination);
  };
  const sections = [
    {
      key: "places",
      label: null,
      choices: choices.filter((choice) => choice.role !== "pinned" && choice.role !== "recent"),
    },
    {
      key: "pinned",
      label: gt`Pinned`,
      choices: choices.filter((choice) => choice.role === "pinned"),
    },
    {
      key: "recent",
      label: gt`Recent`,
      choices: choices.filter((choice) => choice.role === "recent"),
    },
  ].filter((section) => section.choices.length > 0);
  return (
    <Menu
      onOpenChange={(open) => {
        if (open) setChoices(props.readChoices());
      }}
    >
      <MenuTrigger
        aria-label={gt`Change where answers go`}
        render={<Button size="xs" variant="ghost-muted" />}
      >
        {gt`Change`}
        <ChevronDownIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup align="start" side="bottom" className="max-w-80">
        {sections.map((section, index) => (
          <Fragment key={section.key}>
            {index > 0 ? <MenuSeparator /> : null}
            <MenuRadioGroup value={props.currentKey ?? ""} onValueChange={pick}>
              {section.label === null ? null : <MenuGroupLabel>{section.label}</MenuGroupLabel>}
              {section.choices.map((choice) => (
                <MenuRadioItem key={choice.key} value={choice.key} closeOnClick>
                  <AnswerChoiceLabel choice={choice} deskName={props.desk.name} />
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </Fragment>
        ))}
        {props.onPaste === undefined && !props.overridden ? null : <MenuSeparator />}
        {props.onPaste === undefined ? null : (
          <MenuItem onClick={props.onPaste}>{gt`Paste a thread link…`}</MenuItem>
        )}
        {props.overridden ? (
          <MenuItem onClick={() => props.onPick(null)}>{gt`Back to the default`}</MenuItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

function AnswerChoiceLabel(props: { choice: BoardAnswerChoice; deskName: string }) {
  const gt = useGT();
  const { destination, role, projectId } = props.choice;
  const environmentId = EnvironmentId.make(destination.environmentId);
  const shell = useThreadShell(
    destination.kind === "thread"
      ? scopeThreadRef(environmentId, ThreadId.make(destination.threadId))
      : null,
  );
  const project = useProject(
    projectId === null ? null : scopeProjectRef(environmentId, ProjectId.make(projectId)),
  );
  let title: string;
  let detail: string | null = null;
  if (destination.kind === "new") {
    title =
      role === "fallback"
        ? gt`New thread in ${{ project: destination.projectTitle }} on ${{ environment: BOARD_FALLBACK_ENVIRONMENT }}`
        : gt`New thread in ${{ project: destination.projectTitle }}`;
  } else {
    title = shell?.title ?? gt`a thread this Mac hasn't loaded`;
    detail =
      role === "item"
        ? gt`The item's thread`
        : role === "desk"
          ? gt`${{ desk: props.deskName }}'s main thread`
          : (project?.title ?? null);
  }
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="flex size-4 shrink-0 items-center justify-center">
        {project === null ? null : <ProjectFavicon project={project} className="size-4" defer />}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate">{title}</span>
        {detail === null ? null : (
          <span className="truncate text-muted-foreground text-xs">{detail}</span>
        )}
      </span>
    </span>
  );
}

/**
 * An answer button's key. Kbd's muted text vanishes on the filled (recommended) button's primary
 * fill, so that one takes the button's own foreground, dimmed.
 */
function AnswerKeyHint(props: { readonly filled: boolean; readonly children: string }) {
  if (!props.filled) {
    return (
      <Kbd aria-hidden className="ms-0.5">
        {props.children}
      </Kbd>
    );
  }
  return (
    <kbd
      aria-hidden
      className="pointer-events-none ms-0.5 inline-flex h-5 min-w-5 select-none items-center justify-center rounded bg-primary-foreground/16 px-1 font-medium font-sans text-primary-foreground/85 text-xs"
    >
      {props.children}
    </kbd>
  );
}
