import { BoardExplain } from "./BoardExplain";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type ModelSelection,
  type RuntimeMode,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, ChevronDownIcon, PlusIcon, SendHorizontalIcon } from "lucide-react";
import {
  Fragment,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
} from "react";

import { MarkdownThreadLink } from "~/components/chat/MarkdownThreadLink";
import { ProjectFavicon } from "~/components/ProjectFavicon";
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
import { toastManager } from "~/components/ui/toast";
import { readComposerDraftPrompt, useComposerDraftStore } from "~/composerDraftStore";
import { useComposerHandleContext } from "~/composerHandleContext";
import { readLocalStorageValue, useLocalStorage } from "~/hooks/useLocalStorage";
import { isMacPlatform, newMessageId, newThreadId } from "~/lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "~/providerInstances";
import { useRightPanelStore } from "~/rightPanelStore";
import { useShortcutModifierState } from "~/shortcutModifierState";
import {
  readProject,
  readThreadShell,
  useProject,
  useProjects,
  useThreadShell,
  useVisibleThreadShells,
} from "~/state/entities";
import {
  readEnvironment,
  readEnvironmentProviders,
  useConnectedEnvironmentIds,
  useEnvironments,
} from "~/state/environments";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE, DEFAULT_RUNTIME_MODE } from "~/types";

import { matchDeskProjects, plainBoardText } from "./board.logic";
import {
  BOARD_FALLBACK_ENVIRONMENT,
  boardAnswerChoices,
  boardAnswerMessage,
  boardDestinationKey,
  boardItemAnswers,
  boardItemRouting,
  resolveBoardAnswerTarget,
  threadLinkDestination,
  type BoardAnswerChoice,
  type BoardAnswerDestination,
} from "./boardAnswer.logic";
import type { BoardDesk, BoardItem, BoardItemOption } from "./boardData";
import {
  boardAnswerFingerprint,
  findBoardSentAnswer,
  recordBoardSentAnswer,
  useBoardAnswerRoute,
  useBoardSentAnswers,
} from "./boardSentAnswers";
import { useForkSettings } from "./forkSettings";
import { inboxAnswerLabel, inboxAriaKeyShortcut, inboxShortcut } from "./inboxShortcuts.logic";
import { inboxComposerItem } from "./inboxView";

const BOARD_KEYS_REGION = "[data-board-keys]";

// Read synchronously, so a double click or a held Enter can't start a second send.
const sendingItems = new Set<string>();

/** Takes an item's one in-flight answer, for the Inbox's composer; false while one is going out. */
export function reserveBoardAnswer(itemKey: string): boolean {
  if (sendingItems.has(itemKey)) return false;
  sendingItems.add(itemKey);
  return true;
}

export function releaseBoardAnswer(itemKey: string): void {
  sendingItems.delete(itemKey);
}

export const boardAnswerSending = (itemKey: string): boolean => sendingItems.has(itemKey);
const REPLY_DRAFT_KEY = "t3code:fork:board-reply:";
const ReplyDraft = Schema.NullOr(Schema.String);

/** Whether a typed reply for this item is saved on this device. */
export function hasBoardReplyDraft(itemKey: string): boolean {
  return readLocalStorageValue(REPLY_DRAFT_KEY + itemKey, null, ReplyDraft) !== null;
}

/** hasBoardReplyDraft, kept current. */
export function useHasBoardReplyDraft(itemKey: string): boolean {
  return useLocalStorage(REPLY_DRAFT_KEY + itemKey, null, ReplyDraft)[0] !== null;
}

/** The model and permissions a new thread in the project starts with, as the New thread button picks them. */
function newThreadDefaults(
  environmentId: EnvironmentId,
  projectId: ProjectId,
): { modelSelection: ModelSelection; runtimeMode: RuntimeMode } | null {
  const settings = readEnvironment(environmentId)?.serverConfig?.settings;
  const project = readProject(scopeProjectRef(environmentId, projectId));
  if (!settings) return null;
  const providers = readEnvironmentProviders(environmentId) ?? [];
  const resolved = resolveProjectSettings(settings, projectId, project ?? undefined).settings;
  const defaultSelection =
    resolved.defaultModelSelection ??
    resolveProjectDefaultProviderModelSelection(providers, settings, projectId);
  const resolution = resolveNewThreadModelSelection({
    defaultSelection,
    fallbackSelection: settings.fallbackModelSelection ?? null,
    providers,
    settings,
    projectId,
    now: Date.now(),
  });
  const modelSelection = resolution.fallback ? resolution.selection : defaultSelection;
  return modelSelection
    ? { modelSelection, runtimeMode: resolved.defaultRuntimeMode ?? DEFAULT_RUNTIME_MODE }
    : null;
}

/**
 * One button per answer and a one-line reply. Either posts `Board <id>: <answer>` once to where
 * the item's answers go (see resolveBoardAnswerTarget), which this Mac can change per item.
 */
export function BoardItemAnswer(props: {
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
  /** Hides the buttons and reply field once an answer is on its way, leaving the status line. */
  collapseWhenSent?: boolean;
  optionsOnly?: boolean;
  /** Just the answer buttons, for the Inbox's Latest ask bar. */
  buttonsOnly?: boolean;
  /** Labels the first nine buttons with their answer key, as the Inbox's item view binds them. */
  numbered?: boolean;
  /** Takes "Add to my message" instead of the open chat's draft, such as the Inbox's composer. */
  onAddToDraft?: (answer: string) => boolean;
  /** Runs after this Mac picks where the item's answers go. */
  onPickDestination?: (destination: BoardAnswerDestination | null) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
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
  const [savedReply, saveReply] = useLocalStorage(REPLY_DRAFT_KEY + itemKey, null, ReplyDraft);
  const reply = savedReply ?? "";
  const setReply = (text: string) => saveReply(text === "" ? null : text);
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const modifiers = useShortcutModifierState();
  const isMac = isMacPlatform(navigator.platform);
  const modifierHeld = isMac ? modifiers.metaKey : modifiers.ctrlKey;
  const { inboxShortcuts } = useForkSettings();

  const answers = boardItemAnswers(item);
  const sent = findBoardSentAnswer(sentAnswers, itemKey, item);
  const routing = boardItemRouting({ item, desk: props.desk }, override, {
    environments,
    projects,
    threads,
  });
  const target = resolveBoardAnswerTarget(routing);
  const defaultTarget = resolveBoardAnswerTarget({ ...routing, override: null });
  // Read when the menu opens, so recent threads don't reshuffle under the pointer.
  const readChoices = () =>
    boardAnswerChoices(routing, matchDeskProjects(props.desk, projects), threads);
  const pickDestination = (destination: BoardAnswerDestination | null) => {
    const same =
      destination !== null &&
      (defaultTarget.kind === "thread" || defaultTarget.kind === "new") &&
      boardDestinationKey(destination) === boardDestinationKey(defaultTarget);
    setOverride(same ? null : destination);
    setError(null);
    props.onPickDestination?.(destination);
  };
  const targetEnvironmentId =
    target.kind === "thread" || target.kind === "new"
      ? EnvironmentId.make(target.environmentId)
      : null;
  const connected = targetEnvironmentId !== null && connectedIds.includes(targetEnvironmentId);
  const locked = sent !== null || pending !== null || !connected;
  const linkEnvironmentId = props.markdownEnvironmentId ?? targetEnvironmentId;

  const send = async (answer: string) => {
    const text = answer.trim();
    if (text === "" || locked || sendingItems.has(itemKey)) return;
    if (target.kind !== "thread" && target.kind !== "new") return;
    const environmentId = EnvironmentId.make(target.environmentId);
    const createdAt = new Date().toISOString();
    const message = {
      messageId: newMessageId(),
      role: "user" as const,
      text: boardAnswerMessage(item.id, text),
      attachments: [],
    };
    let threadId: ThreadId;
    let input: Parameters<typeof startTurn>[0]["input"];
    if (target.kind === "thread") {
      threadId = ThreadId.make(target.threadId);
      const shell = readThreadShell(scopeThreadRef(environmentId, threadId));
      // The server keeps the thread's own model; these only matter to a thread it must restart.
      // A busy thread takes the answer after its current turn instead of being steered.
      input = {
        threadId,
        message,
        runtimeMode: shell?.runtimeMode ?? DEFAULT_RUNTIME_MODE,
        interactionMode: shell?.interactionMode ?? DEFAULT_INTERACTION_MODE,
        createdAt,
        dispatchMode: "queue",
        resendUntilAnswered: true,
      };
    } else {
      const projectId = ProjectId.make(target.projectId);
      const defaults = newThreadDefaults(environmentId, projectId);
      if (defaults === null) {
        setError(gt`${{ project: target.projectTitle }} has no model to start a thread with.`);
        return;
      }
      threadId = newThreadId();
      input = {
        threadId,
        message,
        modelSelection: defaults.modelSelection,
        runtimeMode: defaults.runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        bootstrap: {
          createThread: {
            projectId,
            title: plainBoardText(item.ask),
            ...defaults,
            interactionMode: DEFAULT_INTERACTION_MODE,
            branch: null,
            worktreePath: null,
            createdAt,
          },
        },
        createdAt,
        resendUntilAnswered: true,
      };
    }
    sendingItems.add(itemKey);
    setPending(text);
    setError(null);
    const result = await startTurn({ environmentId, input }).finally(() => {
      sendingItems.delete(itemKey);
      setPending(null);
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const cause = squashAtomCommandFailure(result);
        setError(thrownErrorMessage(cause, messages) ?? gt`Couldn't send the answer.`);
      }
      return;
    }
    setReply("");
    const field = formRef.current;
    if (field?.contains(document.activeElement)) {
      field.closest<HTMLElement>(BOARD_KEYS_REGION)?.focus();
    }
    setSentAnswers((current) =>
      recordBoardSentAnswer(current, itemKey, {
        answer: text,
        fingerprint: boardAnswerFingerprint(item),
        sentAt: createdAt,
        environmentId,
        threadId,
      }),
    );
    props.onSent?.();
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void send(reply);
  };
  // Escape leaves the field for the item, where J/K and Escape work again.
  const onReplyKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && canDraft && (isMac ? event.metaKey : event.ctrlKey)) {
      event.preventDefault();
      addReply();
      return;
    }
    if (event.key !== "Escape") return;
    const region = event.currentTarget.closest<HTMLElement>(BOARD_KEYS_REGION);
    if (region === null) return;
    event.preventDefault();
    event.stopPropagation();
    region.focus();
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

  const status = (() => {
    if (sent !== null) {
      return (
        <>
          <CheckIcon className="size-3.5 shrink-0 text-success" />
          <span>{gt`Sent "${{ answer: sent.answer }}" to`}</span>
          {threadLink(sent.environmentId, sent.threadId)}
        </>
      );
    }
    if (pending !== null) {
      return (
        <>
          <Spinner className="size-3.5" />
          <span>{gt`Sending "${{ answer: pending }}"…`}</span>
        </>
      );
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
            const destination = threadLinkDestination(event.currentTarget.value);
            if (destination === null) {
              setError(gt`That isn't a T3 thread link.`);
              return;
            }
            pickDestination(destination);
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
    if (error !== null) {
      return (
        <>
          <span className="text-destructive-foreground">{error}</span>
          {changeMenu}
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
  const addToMessage = (answer: string) => {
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
      if (
        context &&
        !context.answeringPendingUserInput &&
        // The Inbox item's own composer adds its `Board <id>:` when it sends.
        (inboxItem === null
          ? composer?.insertTextAtEnd(suffix(context.prompt))
          : composer?.insertTextAtEnd(answer, { ensureLeadingBoundary: true }))
      ) {
        useRightPanelStore.getState().setMaximized(panelThreadRef, false);
        return true;
      }
    } else if (targetRef) {
      // The answer thread isn't the open chat, so its draft takes the line without leaving this view.
      const thread = readThreadShell(targetRef);
      const prompt = readComposerDraftPrompt(targetRef);
      if (thread && !thread.deletedAt && !thread.archivedAt && prompt !== null) {
        useComposerDraftStore.getState().setPrompt(targetRef, prompt + suffix(prompt));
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
  const replyDisabled = locked || reply.trim() === "";
  const addReply = () => {
    if (replyDisabled) return;
    if (addToMessage(reply)) setReply("");
  };
  // Like the chat composer's Send turning into Queue: holding ⌘ (Ctrl elsewhere) adds instead.
  const showAdd = canDraft && modifierHeld;
  const withDraftMenu = (button: ReactElement, option?: BoardItemOption) => {
    if (!canDraft) return button;
    const disabled = option ? locked : replyDisabled;
    return (
      <Group key={option?.label} className="max-w-full">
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
            render={<Button size="icon-sm" variant={option?.recommended ? "default" : "outline"} />}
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
  const collapsed = props.collapseWhenSent === true && (sent !== null || pending !== null);
  const quickAnswer = inboxShortcut(inboxShortcuts, "quickAnswer");
  const bareDigitAnswers =
    props.numbered === true &&
    !locked &&
    quickAnswer !== null &&
    !quickAnswer.metaKey &&
    !quickAnswer.ctrlKey &&
    !quickAnswer.altKey &&
    !quickAnswer.shiftKey &&
    !quickAnswer.modKey;

  return (
    <section aria-label={gt`Answer`} className="flex flex-col gap-2">
      {!props.optionsOnly &&
      !props.buttonsOnly &&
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
      {answers.length === 0 || collapsed ? null : (
        <div
          role="group"
          aria-label={gt`Answers`}
          // The chat's type-to-focus leaves these digits to the answers, as for a pending question.
          data-pending-user-input-options={
            bareDigitAnswers ? Math.min(answers.length, 9) : undefined
          }
          className="flex flex-wrap gap-1.5"
        >
          {answers.map((option, index) => {
            const variant = option.recommended ? "default" : "outline";
            const shortcut = props.numbered && index < 9 ? index + 1 : null;
            const keyLabel =
              shortcut === null
                ? null
                : inboxAnswerLabel(inboxShortcuts, shortcut, navigator.platform);
            const button = (
              <Button
                key={option.label}
                size="sm-multiline"
                className="min-w-0 shrink wrap-anywhere"
                variant={variant}
                data-board-option={shortcut ?? undefined}
                aria-keyshortcuts={
                  shortcut === null
                    ? undefined
                    : inboxAriaKeyShortcut(inboxShortcuts, "answer", navigator.platform, shortcut)
                }
                // Not `disabled`: focus stays on the button that sent, so the Board's keys still work.
                aria-disabled={locked || undefined}
                aria-pressed={sent === null ? undefined : sent.answer === option.label}
                onClick={(event) => {
                  if (canDraft && (isMac ? event.metaKey : event.ctrlKey)) {
                    if (!locked) addToMessage(option.label);
                    return;
                  }
                  void send(option.label);
                }}
              >
                {sent?.answer === option.label ? <CheckIcon /> : null}
                {option.label}
                {option.recommended ? <span className="sr-only">{gt`(recommended)`}</span> : null}
                {keyLabel === null ? null : (
                  <AnswerKeyHint filled={variant === "default"}>{keyLabel}</AnswerKeyHint>
                )}
              </Button>
            );
            return withDraftMenu(button, option);
          })}
        </div>
      )}
      {collapsed || props.optionsOnly || props.buttonsOnly ? null : (
        <form ref={formRef} className="flex gap-1.5" onSubmit={onSubmit}>
          <Input
            size="sm"
            className="min-w-0 flex-1"
            value={reply}
            placeholder={gt`Reply…`}
            aria-label={gt`Reply`}
            disabled={sent !== null || !connected}
            readOnly={pending !== null}
            onChange={(event) => setReply(event.currentTarget.value)}
            onKeyDown={onReplyKeyDown}
          />
          {withDraftMenu(
            <Button
              type="submit"
              size="sm"
              variant="outline"
              aria-disabled={replyDisabled || undefined}
              onClick={(event) => {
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
      {props.buttonsOnly ? null : (
        <p className="flex min-w-0 flex-wrap items-center gap-1 text-muted-foreground text-xs">
          {status}
        </p>
      )}
    </section>
  );
}

/** Picks where one item's answers go on this Mac: a listed place or a pasted thread link. */
function AnswerRouteMenu(props: {
  desk: BoardDesk;
  readChoices: () => ReadonlyArray<BoardAnswerChoice>;
  currentKey: string | null;
  overridden: boolean;
  onPick: (destination: BoardAnswerDestination | null) => void;
  onPaste: () => void;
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
        <MenuSeparator />
        <MenuItem onClick={props.onPaste}>{gt`Paste a thread link…`}</MenuItem>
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
