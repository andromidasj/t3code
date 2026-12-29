import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
  approvalTextParts,
  type ThreadPendingApproval,
} from "@t3tools/client-runtime/state/thread-requests";
import { useGT, useMessages } from "gt-react";
import { ArrowRightIcon, ArrowUpRightIcon, ReplyIcon } from "lucide-react";
import type { ReactNode } from "react";

import { ApprovalText } from "~/components/chat/ApprovalText";
import { ComposerPendingApprovalActions } from "~/components/chat/ComposerPendingApprovalActions";
import { PushHooksApprovalDetails } from "~/components/chat/PushHooksApprovalDetails";
import { Button } from "~/components/ui/button";
import { useEnvironments } from "~/state/environments";

import { FocusMeta, FocusQuestion, FocusSource } from "./FocusCard";
import {
  focusAnswersCut,
  FocusDestination,
  FocusNextButton,
  FocusOptions,
  FocusTray,
  FocusTrayButton,
  FocusTrayNote,
} from "./FocusTray";
import type { InboxRequestEntry } from "./inbox.logic";
import { useInboxRequestLabels, InboxRequestMore } from "./InboxRequestBar";
import { Age, inboxThreadTitle } from "./InboxSidebar";
import { useOpenThread } from "./useInbox";
import type { useFocusRequest } from "./useFocusRequest";

type FocusRequestState = ReturnType<typeof useFocusRequest>;

/** What an approval asks, as a question; its text, whole, goes under it. */
function useApprovalQuestion() {
  const gt = useGT();
  const m = useMessages();
  return (approval: ThreadPendingApproval): string => {
    if (approval.pushHooks) return m(PUSH_HOOKS_APPROVAL_QUESTION);
    switch (approval.requestKind) {
      case "command":
        return gt`Run this command?`;
      case "file-change":
        return gt`Change this file?`;
      case "file-read":
        return gt`Read this file?`;
      case "permission":
        return gt`Give this permission?`;
      case "mcp-elicitation":
        return approval.appName === undefined
          ? gt`Let it use this app?`
          : gt`Let it use ${{ app: approval.appName }}?`;
    }
  };
}

/** A thread's request as Focus shows it: an approval with all it would run, or a question. */
export function FocusRequestCard(props: {
  readonly entry: InboxRequestEntry;
  readonly titleId: string;
  readonly request: FocusRequestState;
}) {
  const gt = useGT();
  const labels = useInboxRequestLabels();
  const approvalQuestion = useApprovalQuestion();
  const openThread = useOpenThread();
  const { entry } = props;
  const { shown } = props.request;
  const threadRef = scopeThreadRef(entry.thread.environmentId, entry.thread.id);
  const title =
    shown.kind === "approval"
      ? approvalQuestion(shown.approval)
      : shown.kind === "question"
        ? shown.question.question
        : entry.request === "approval"
          ? labels.approval
          : (entry.title ?? labels[entry.request]);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex min-w-0 flex-col gap-2.5">
        <FocusMeta
          parts={[
            <FocusSource
              key="source"
              name={inboxThreadTitle(entry.thread.title, gt)}
              onOpen={() => void openThread(threadRef)}
            />,
            title === labels[entry.request] ? null : (
              <span key="type">{labels[entry.request]}</span>
            ),
            entry.at === null ? null : (
              <span key="age" className="tabular-nums">
                <Age at={entry.at} />
              </span>
            ),
            entry.more === 0 ? null : <InboxRequestMore key="more" count={entry.more} />,
          ]}
        />
        <FocusQuestion id={props.titleId}>{title}</FocusQuestion>
      </header>
      {shown.kind === "approval" ? (
        <ApprovalBody approval={shown.approval} />
      ) : shown.kind === "question" ? (
        <OptionDetails options={shown.question.options} />
      ) : shown.kind === "loading" && entry.title !== null && entry.title !== title ? (
        <p className="text-muted-foreground text-sm">{entry.title}</p>
      ) : null}
    </div>
  );
}

function ApprovalBody(props: { readonly approval: ThreadPendingApproval }) {
  const gt = useGT();
  const m = useMessages();
  const { approval } = props;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-sm">
        {approval.pushHooks ? (
          <PushHooksApprovalDetails pushHooks={approval.pushHooks} />
        ) : !approval.detail?.trim() ? (
          <p className="text-muted-foreground">
            {gt`The thread didn't say what it wants to do. Open it to see before you answer.`}
          </p>
        ) : (
          // The page scrolls, so all of it shows here rather than in a small box of its own.
          <ApprovalText text={approval.detail} className="max-h-none text-sm leading-6" />
        )}
      </div>
      {approval.reason ? (
        <p className="select-text text-sm wrap-anywhere">{approval.reason}</p>
      ) : null}
      {approval.fullAccessOverride ? (
        <p className="text-muted-foreground text-sm">
          {fullAccessOverrideExplanation(approval.fullAccessOverride, m)}
        </p>
      ) : null}
    </div>
  );
}

/** A question's options in full with what each one means, where the tray says less. */
function OptionDetails(props: {
  readonly options: ReadonlyArray<{ readonly label: string; readonly description: string }>;
}) {
  if (
    !props.options.some((option) => option.description !== option.label) &&
    !focusAnswersCut(props.options.map((option) => option.label))
  ) {
    return null;
  }
  return (
    <ol className="flex list-decimal flex-col gap-2 ps-5 text-sm marker:text-muted-foreground">
      {props.options.map((option, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- a question's options never reorder, and two may read alike
        <li key={index}>
          <span className="font-medium">{option.label}</span>
          {option.description === option.label ? null : (
            <p className="text-muted-foreground">{option.description}</p>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Whether an approval's card shows all it would do, so it can be answered beside it. */
const approvalShown = (approval: ThreadPendingApproval): "whole" | "cut" | "unnamed" => {
  if (approval.pushHooks) return "whole";
  if (!approval.detail?.trim()) return "unnamed";
  return approvalTextParts(approval.detail).hiddenLength > 0 ? "cut" : "whole";
};

const optionValue = (option: { readonly label: string; readonly value?: string | undefined }) =>
  option.value ?? option.label;

/** A request's tray. What only its thread can answer opens there. */
export function FocusRequestTray(props: {
  readonly entry: InboxRequestEntry;
  readonly request: FocusRequestState;
  /** Nothing follows it, so there is nothing to skip to. */
  readonly last: boolean;
  /** It was answered elsewhere, or its thread went on without it. */
  readonly over: boolean;
  readonly idle: string | null;
  readonly onOpen: () => void;
  readonly onSkip: () => void;
  readonly onNext: () => void;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const { entry, request } = props;
  const { shown } = request;
  const machine = environments.find(
    (entry) => entry.environmentId === props.entry.thread.environmentId,
  )?.label;
  const seen = shown.kind === "approval" ? approvalShown(shown.approval) : null;
  const inTray =
    !props.over && ((shown.kind === "question" && !request.drafted) || seen === "whole");
  const openHere = (
    <Button data-focus-reply size="default" onClick={props.onOpen}>
      {request.drafted
        ? gt({ context: "verb, goes on with an unsent answer" })`Continue`
        : gt`Open thread`}
      <ArrowUpRightIcon />
    </Button>
  );
  const note = (text: ReactNode) => <FocusTrayNote action={openHere}>{text}</FocusTrayNote>;
  return (
    <FocusTray
      idle={props.idle}
      destination={
        <FocusDestination
          target={{
            kind: "thread",
            environmentId: entry.thread.environmentId,
            threadId: entry.thread.id,
          }}
        />
      }
      actions={
        <>
          {inTray ? (
            <FocusTrayButton shortcut="reply" data-focus-reply onClick={props.onOpen}>
              {shown.kind === "question" ? <ReplyIcon /> : <ArrowUpRightIcon />}
              {shown.kind === "question"
                ? gt({ context: "verb, opens the field to write an answer" })`Reply`
                : gt`Open thread`}
            </FocusTrayButton>
          ) : null}
          {props.last || props.over ? null : (
            <FocusTrayButton shortcut="later" data-focus-later onClick={props.onSkip}>
              <ArrowRightIcon />
              {gt({ context: "verb, goes on to the next decision without answering" })`Skip`}
            </FocusTrayButton>
          )}
        </>
      }
      status={
        request.error !== null ? (
          <span role="alert" className="min-w-0 truncate text-destructive-foreground">
            {request.error}
          </span>
        ) : props.over ? null : !request.connected ? (
          <span className="min-w-0 truncate text-warning-foreground">
            {machine === undefined
              ? gt`Its machine is offline. Your answer can go once it is back.`
              : gt`${{ machine }} is offline. Your answer can go once it is back.`}
          </span>
        ) : inTray && !request.canOperate ? (
          <span className="min-w-0 truncate">{gt`You can read this thread, but not answer it.`}</span>
        ) : request.pending !== null ? (
          <span>{gt`Sending…`}</span>
        ) : null
      }
    >
      {props.over ? (
        <FocusTrayNote action={<FocusNextButton onNext={props.onNext} />}>
          {gt`This was answered or is no longer needed.`}
        </FocusTrayNote>
      ) : shown.kind === "loading" ? (
        note(request.connected ? gt`Loading what it asks…` : gt`Its thread can't be read now.`)
      ) : seen === "cut" ? (
        note(gt`This is too long to show whole here. Read it in its thread before you answer.`)
      ) : shown.kind === "question" && request.drafted ? (
        note(gt`You started your own answer to this one.`)
      ) : shown.kind === "thread" || seen === "unnamed" ? (
        note(
          entry.request === "secret"
            ? gt`Enter the secret in its thread, where it stays private.`
            : gt`Answer this one in its thread.`,
        )
      ) : !request.live ? (
        note(gt`Its bot stopped while it waited. Restart it from the thread to answer.`)
      ) : shown.kind === "approval" ? (
        <div role="group" aria-label={gt`Answers`} className="flex items-center gap-2 px-1">
          <ComposerPendingApprovalActions
            environmentId={entry.thread.environmentId}
            requestId={shown.approval.requestId}
            isResponding={request.pending !== null}
            canRespond={request.live}
            disabled={request.locked}
            options={shown.approval.options}
            onRespondToApproval={request.decide}
          />
        </div>
      ) : (
        <FocusOptions
          options={shown.question.options.map((option) => ({ label: option.label }))}
          pending={
            request.pending === null
              ? null
              : shown.question.options.findIndex(
                  (option) => optionValue(option) === request.pending,
                )
          }
          locked={request.locked}
          onPick={(index) => void request.answer(optionValue(shown.question.options[index]!))}
        />
      )}
    </FocusTray>
  );
}
