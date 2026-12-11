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
import { useGT } from "gt-react";
import { CheckIcon, SendHorizontalIcon } from "lucide-react";
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { MarkdownThreadLink } from "~/components/chat/MarkdownThreadLink";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { m } from "~/i18n/messages";
import { newMessageId, newThreadId } from "~/lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "~/providerInstances";
import { readProject, readThreadShell, useProjects } from "~/state/entities";
import {
  readEnvironment,
  readEnvironmentProviders,
  useConnectedEnvironmentIds,
  useEnvironments,
} from "~/state/environments";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE, DEFAULT_RUNTIME_MODE } from "~/types";

import { plainBoardText } from "./board.logic";
import {
  BOARD_FALLBACK_ENVIRONMENT,
  BOARD_FALLBACK_PROJECT,
  boardAnswerFingerprint,
  boardAnswerMessage,
  boardItemAnswers,
  findBoardSentAnswer,
  recordBoardSentAnswer,
  resolveBoardAnswerTarget,
  type BoardSentAnswers,
} from "./boardAnswer.logic";
import type { BoardItem } from "./boardData";

const SENT_ANSWERS_KEY = "t3code:fork:board-sent-answers";
const SentAnswersSchema = Schema.Record(
  Schema.String,
  Schema.Struct({
    answer: Schema.String,
    fingerprint: Schema.String,
    sentAt: Schema.String,
    environmentId: Schema.String,
    threadId: Schema.String,
  }),
);
const NO_SENT_ANSWERS: BoardSentAnswers = {};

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
 * One button per answer and a one-line reply. Either posts `Board <id>: <answer>` to the item's
 * thread (or a new Drommy thread on bots) once; a bot that rewrites the item can be answered again.
 */
export function BoardItemAnswer(props: {
  itemKey: string;
  item: BoardItem;
  /** The environment the Board renders links in. */
  markdownEnvironmentId: EnvironmentId | null;
  /** The thread the Board sits beside, so a sent thread's link opens next to it. */
  panelThreadRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const { item, itemKey } = props;
  const { environments } = useEnvironments();
  const projects = useProjects();
  const connectedIds = useConnectedEnvironmentIds();
  const [sentAnswers, setSentAnswers] = useLocalStorage(
    SENT_ANSWERS_KEY,
    NO_SENT_ANSWERS,
    SentAnswersSchema,
  );
  const [reply, setReply] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });

  const answers = boardItemAnswers(item);
  const sent = findBoardSentAnswer(sentAnswers, itemKey, item);
  const target = resolveBoardAnswerTarget(item.thread, environments, projects);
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
      input = {
        threadId,
        message,
        runtimeMode: shell?.runtimeMode ?? DEFAULT_RUNTIME_MODE,
        interactionMode: shell?.interactionMode ?? DEFAULT_INTERACTION_MODE,
        createdAt,
        resendUntilAnswered: true,
      };
    } else {
      const projectId = ProjectId.make(target.projectId);
      const defaults = newThreadDefaults(environmentId, projectId);
      if (defaults === null) {
        setError(gt`${{ project: BOARD_FALLBACK_PROJECT }} has no model to start a thread with.`);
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
    if (error !== null) return <span className="text-destructive-foreground">{error}</span>;
    switch (target.kind) {
      case "bad-link":
        return (
          <span>{gt`This item's thread isn't a T3 thread link, so it can't be answered here.`}</span>
        );
      case "no-fallback":
        return (
          <span>
            {gt`This item has no thread, and no ${{ project: BOARD_FALLBACK_PROJECT }} project on ${{ environment: BOARD_FALLBACK_ENVIRONMENT }} is connected.`}
          </span>
        );
      case "thread":
        return connected ? (
          <>
            <span>{gt`Answers go to`}</span>
            {threadLink(target.environmentId, target.threadId)}
          </>
        ) : (
          <span>{gt`Connect to this item's machine to answer it.`}</span>
        );
      case "new":
        return (
          <span>
            {connected
              ? gt`Answers start a new thread in ${{ project: BOARD_FALLBACK_PROJECT }} on ${{ environment: BOARD_FALLBACK_ENVIRONMENT }}.`
              : gt`Connect to ${{ environment: BOARD_FALLBACK_ENVIRONMENT }} to answer.`}
          </span>
        );
    }
  })();

  return (
    <section aria-label={gt`Answer`} className="flex flex-col gap-2">
      {answers.length === 0 ? null : (
        <div role="group" aria-label={gt`Answers`} className="flex flex-wrap gap-1.5">
          {answers.map((option) => (
            <Button
              key={option.label}
              size="sm"
              variant={option.recommended ? "default" : "outline"}
              // Not `disabled`: focus stays on the button that sent, so the Board's keys still work.
              aria-disabled={locked || undefined}
              aria-pressed={sent === null ? undefined : sent.answer === option.label}
              onClick={() => void send(option.label)}
            >
              {sent?.answer === option.label ? <CheckIcon /> : null}
              {option.label}
              {option.recommended ? <span className="sr-only">{gt`(recommended)`}</span> : null}
            </Button>
          ))}
        </div>
      )}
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
      <p className="flex min-w-0 flex-wrap items-center gap-1 text-muted-foreground text-xs">
        {status}
      </p>
    </section>
  );
}
