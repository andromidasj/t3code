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
import { useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, SendHorizontalIcon } from "lucide-react";
import { Fragment, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { MarkdownThreadLink } from "~/components/chat/MarkdownThreadLink";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import { Button } from "~/components/ui/button";
import { Group, GroupSeparator } from "~/components/ui/group";
import { Input } from "~/components/ui/input";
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
import { m } from "~/i18n/messages";
import { newMessageId, newThreadId } from "~/lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "~/providerInstances";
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

import { findDeskThreadRef, matchDeskProjects, plainBoardText } from "./board.logic";
import {
  BOARD_FALLBACK_ENVIRONMENT,
  boardAnswerChoices,
  boardAnswerMessage,
  boardDestinationKey,
  boardItemAnswers,
  fallbackDestination,
  resolveBoardAnswerTarget,
  threadLinkDestination,
  type BoardAnswerChoice,
  type BoardAnswerDestination,
  type BoardAnswerRouting,
} from "./boardAnswer.logic";
import type { BoardDesk, BoardItem } from "./boardData";
import {
  boardAnswerFingerprint,
  findBoardSentAnswer,
  recordBoardSentAnswer,
  useBoardAnswerRoute,
  useBoardSentAnswers,
} from "./boardSentAnswers";

const BOARD_KEYS_REGION = "[data-board-keys]";

// Read synchronously, so a double click or a held Enter can't start a second send.
const sendingItems = new Set<string>();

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
  /** Puts an answer's message in the chat's own reply box; each answer button then offers it. */
  onAddToMessage?: ((message: string) => void) | undefined;
  /** Hides the buttons and reply field once an answer is on its way, leaving the status line. */
  collapseWhenSent?: boolean;
}) {
  const gt = useGT();
  const { item, itemKey } = props;
  const { environments } = useEnvironments();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const connectedIds = useConnectedEnvironmentIds();
  const [sentAnswers, setSentAnswers] = useBoardSentAnswers();
  const [override, setOverride] = useBoardAnswerRoute(itemKey, item.thread);
  const [pasting, setPasting] = useState(false);
  const [reply, setReply] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });

  const answers = boardItemAnswers(item);
  const sent = findBoardSentAnswer(sentAnswers, itemKey, item);
  const routing: BoardAnswerRouting = {
    override,
    itemThread: item.thread,
    deskThread: props.desk.thread,
    deskLiveThread: findDeskThreadRef(props.desk, projects, threads),
    fallback: fallbackDestination(environments, projects),
  };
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
    try {
      const result = await startTurn({ environmentId, input });
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) {
          const cause = squashAtomCommandFailure(result);
          setError(thrownErrorMessage(cause, m) ?? gt`Couldn't send the answer.`);
        }
        return;
      }
      setReply("");
      // Sending disables the field, which would drop focus out of the Board; the item takes it.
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
    } finally {
      sendingItems.delete(itemKey);
      setPending(null);
    }
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void send(reply);
  };
  // Escape leaves the field for the item, where J/K and Escape work again.
  const onReplyKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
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

  const { onAddToMessage } = props;
  const collapsed = props.collapseWhenSent === true && (sent !== null || pending !== null);

  return (
    <section aria-label={gt`Answer`} className="flex flex-col gap-2">
      {answers.length === 0 || collapsed ? null : (
        <div role="group" aria-label={gt`Answers`} className="flex flex-wrap gap-1.5">
          {answers.map((option) => {
            const variant = option.recommended ? "default" : "outline";
            const button = (
              <Button
                key={option.label}
                size="sm"
                variant={variant}
                // Not `disabled`: focus stays on the button that sent, so the Board's keys still work.
                aria-disabled={locked || undefined}
                aria-pressed={sent === null ? undefined : sent.answer === option.label}
                onClick={() => void send(option.label)}
              >
                {sent?.answer === option.label ? <CheckIcon /> : null}
                {option.label}
                {option.recommended ? <span className="sr-only">{gt`(recommended)`}</span> : null}
              </Button>
            );
            if (onAddToMessage === undefined) return button;
            return (
              <Group key={option.label}>
                {button}
                <GroupSeparator />
                <Menu>
                  <MenuTrigger
                    aria-label={gt`More ways to answer "${{ answer: option.label }}"`}
                    render={<Button size="icon-sm" variant={variant} />}
                  >
                    <ChevronDownIcon aria-hidden />
                  </MenuTrigger>
                  <MenuPopup align="end" side="bottom">
                    <MenuItem
                      onClick={() => onAddToMessage(boardAnswerMessage(item.id, option.label))}
                    >
                      {gt`Add to my message`}
                    </MenuItem>
                  </MenuPopup>
                </Menu>
              </Group>
            );
          })}
        </div>
      )}
      {collapsed ? null : (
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
          <Button
            type="submit"
            size="sm"
            variant="outline"
            aria-disabled={locked || reply.trim() === "" || undefined}
          >
            <SendHorizontalIcon />
            {gt`Send`}
          </Button>
        </form>
      )}
      <p className="flex min-w-0 flex-wrap items-center gap-1 text-muted-foreground text-xs">
        {status}
      </p>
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
