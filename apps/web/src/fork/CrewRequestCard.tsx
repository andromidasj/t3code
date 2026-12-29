import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { approvalTextParts } from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import type { ChatComposerHandle } from "~/components/chat/ChatComposer";
import { ChildThreadApprovals } from "~/components/chat/ChildThreadApprovals";
import { PendingApprovalCard } from "~/components/chat/TimelinePendingApprovalRow";
import { usePendingThreadRequests } from "~/components/chat/usePendingThreadRequests";
import { Button, InlineButton } from "~/components/ui/button";
import { useComposerDraftStore } from "~/composerDraftStore";
import type { PendingApproval, PendingUserInput } from "~/session-logic";
import {
  useChildThreadInputs,
  useQuietThreadProjection,
  useQuietThreadShells,
} from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { environmentThreadDetails } from "~/state/threads";

import {
  crewRequestPlace,
  crewRequests,
  type CrewRequest,
  type CrewRequestPlace,
} from "./crewRequests.logic";
import { useInboxRequestLabels } from "./InboxRequestBar";
import { dropSecondPress } from "./inboxSecondPress";
import { inboxThreadTitle } from "./InboxSidebar";
import { useAnswerOnce } from "./answerOnce";
import { sidebarThreadKey } from "./sidebarHierarchy";
import { useCrew } from "./useWorkstreams";
import { useWorkstreamsMode } from "./workstreamsMode";
import { WorkDot } from "./workLook";

type OpenThread = (threadId: ThreadId, environmentId?: EnvironmentId) => void;

interface CardProps {
  readonly threadRef: ScopedThreadRef | null;
  readonly onOpenThread: OpenThread;
  /** An Inbox ask is over the chat, and the composer answers that. */
  readonly overAsk: boolean;
}

/**
 * Above the composer, what the threads under this one wait on the user for: one card, oldest
 * first, answered without leaving. With Workstreams off, T3's own cards for the children.
 */
export function CrewRequestCard({ overAsk, ...props }: CardProps) {
  const on = useWorkstreamsMode();
  if (!on) return <ChildThreadApprovals {...props} />;
  return props.threadRef === null || overAsk ? null : (
    <Requests
      key={scopedThreadKey(props.threadRef)}
      threadRef={props.threadRef}
      onOpenThread={props.onOpenThread}
    />
  );
}

function Requests(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onOpenThread: OpenThread;
}) {
  const gt = useGT();
  const labels = useInboxRequestLabels();
  const { environments } = useEnvironments();
  const { threadRef } = props;
  const { crew } = useCrew(scopedThreadKey(threadRef));
  // The provider's own subagents aren't crew, but they ask here too.
  const children = useChildThreadInputs(threadRef);
  const shells = useQuietThreadShells();
  const childKeys = new Set(
    children.filter((child) => child.hasPendingApprovals).map(sidebarThreadKey),
  );
  const requests = crewRequests([
    ...crew.flatMap((member) => (member.state === "needs" ? [member.thread] : [])),
    // useChildThreadInputs keeps a child's old shell when one approval replaces another.
    ...(childKeys.size === 0
      ? []
      : shells.filter((shell) => childKeys.has(sidebarThreadKey(shell)))),
  ]);
  const [shown, setShown] = useState<CrewRequestPlace>({ id: null, index: 0 });
  const place = crewRequestPlace(requests, shown);
  if (place !== shown) setShown(place);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a double click's second press, meant for the request just answered, must not reach the one that takes its place
  useLayoutEffect(() => {
    if (place.id !== null) dropSecondPress();
  }, [place.id]);
  const request = requests[place.index];
  if (request === undefined) return null;
  const { thread } = request;
  const title = inboxThreadTitle(thread.title, gt);
  const machine =
    thread.environmentId === threadRef.environmentId
      ? null
      : (environments.find((entry) => entry.environmentId === thread.environmentId)?.label ?? null);
  const step = (index: number) => setShown({ id: requests[index]?.id ?? null, index });
  const open = () => props.onOpenThread(thread.id, thread.environmentId);
  return (
    <section
      data-crew-request={request.id}
      aria-label={gt`Request from ${{ title }}`}
      className="@container/request mb-2 rounded-xl border border-border bg-background shadow-xs/5"
    >
      <header className="flex h-9 min-w-0 items-center gap-2 ps-3 pe-1.5 text-xs">
        <WorkDot state="needs" />
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <InlineButton className="min-w-0 shrink" onClick={open}>
            <span className="min-w-0 truncate">{title}</span>
          </InlineButton>
          {machine === null ? null : (
            <span className="max-w-32 shrink-0 truncate text-2xs text-muted-foreground">
              {machine}
            </span>
          )}
          <span className="shrink-0 text-2xs text-muted-foreground @max-sm/request:hidden">
            {labels[request.kind]}
          </span>
        </span>
        {requests.length === 1 ? null : (
          <span className="flex shrink-0 items-center">
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Previous request`}
              disabled={place.index === 0}
              onClick={() => step(place.index - 1)}
            >
              <ChevronLeftIcon />
            </Button>
            <span
              role="status"
              className="px-0.5 text-2xs text-muted-foreground tabular-nums"
            >{gt`${{ position: place.index + 1 }} of ${{ count: requests.length }}`}</span>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Next request`}
              disabled={place.index === requests.length - 1}
              onClick={() => step(place.index + 1)}
            >
              <ChevronRightIcon />
            </Button>
          </span>
        )}
      </header>
      <div className="max-h-[min(20rem,45dvh)] overflow-y-auto px-3 pb-3">
        {request.requestId !== null &&
        (request.kind === "approval" || request.kind === "question") ? (
          <Answerable key={request.id} request={request} onOpen={open} />
        ) : (
          <InThread onOpen={open}>
            {request.kind === "plan"
              ? gt`Read the plan in its thread, then approve or change it there.`
              : gt`Answer this one in its thread.`}
          </InThread>
        )}
      </div>
    </section>
  );
}

/** What a request says while its answers aren't here, with the way to where they are. */
function InThread(props: { readonly onOpen: () => void; readonly children: ReactNode }) {
  const gt = useGT();
  return (
    <div className="flex min-h-7 flex-wrap items-center justify-between gap-2 text-xs">
      <p role="status" className="min-w-0 text-muted-foreground">
        {props.children}
      </p>
      <Button size="xs" variant="outline" onClick={props.onOpen}>
        {gt`Open thread`}
      </Button>
    </div>
  );
}

/** Only the request in front loads its thread, for what it asks and its answers. */
function Answerable(props: { readonly request: CrewRequest; readonly onOpen: () => void }) {
  const gt = useGT();
  const { thread, requestId } = props.request;
  const { environmentId, id: threadId } = thread;
  const threadRef = scopeThreadRef(environmentId, threadId);
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const pendingRequests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(threadRef));
  const setComposerDraftPrompt = useComposerDraftStore((store) => store.setPrompt);
  const [error, setError] = useState<string | null>(null);
  const once = useAnswerOnce(props.request.id);
  const promptRef = useRef("");
  const composerRef = useRef<ChatComposerHandle | null>(null);
  const answers = usePendingThreadRequests({
    environmentId,
    activeThreadId: threadId,
    serverProjection: projection,
    pendingRequests,
    supportsQuestionAttachments: true,
    composerDraftTarget: threadRef,
    setComposerDraftPrompt,
    promptRef,
    composerRef,
    setThreadError: (_, message) => {
      setError(message);
      if (message !== null) once.release();
    },
  });
  const approval = answers.pendingApprovals.find((entry) => entry.requestId === requestId);
  const question = answers.pendingUserInputs.find((entry) => entry.requestId === requestId);
  if (!connected) {
    return (
      <InThread
        onOpen={props.onOpen}
      >{gt`Its machine is offline. You can answer once it's back.`}</InThread>
    );
  }
  if (approval === undefined && question === undefined) {
    return <InThread onOpen={props.onOpen}>{gt`Loading what it asks…`}</InThread>;
  }
  if (approval !== undefined && !saysWhat(approval)) {
    return (
      <InThread onOpen={props.onOpen}>
        {gt`This request doesn't say what it would do. Check its thread before you answer.`}
      </InThread>
    );
  }
  if (approval !== undefined && approvalTextParts(approval.detail ?? "").hiddenLength > 0) {
    return (
      <InThread onOpen={props.onOpen}>
        {gt`This one is too long to show in full here. Read it in its thread before you answer.`}
      </InThread>
    );
  }
  return (
    <>
      {approval !== undefined ? (
        <PendingApprovalCard
          approval={approval}
          environmentId={environmentId}
          canOperateThread={canOperate}
          respondingRequestIds={
            once.sent
              ? [...answers.respondingRequestIds, approval.requestId]
              : answers.respondingRequestIds
          }
          onRespondToApproval={async (asked, decision) => {
            if (!once.take()) return;
            setError(null);
            const result = await answers.onRespondToApproval(asked, decision);
            if (result?._tag !== "Success") once.release();
            return result;
          }}
        />
      ) : question === undefined ? null : !hasPlainOptions(question) ||
        answers.activePendingUserInput?.requestId !== requestId ? (
        <InThread onOpen={props.onOpen}>
          {question.questions[0]?.question ?? gt`Answer this one in its thread.`}
        </InThread>
      ) : (
        <Options
          question={question}
          threadRef={threadRef}
          disabled={!canOperate || once.sent || answers.activePendingIsResponding}
          onOpen={props.onOpen}
          onPick={(questionId, value) => {
            if (!once.take()) return;
            setError(null);
            if (answers.onSelectActivePendingUserInputOption(questionId, value)) {
              answers.onAdvanceActivePendingUserInputStable();
            } else once.release();
          }}
        />
      )}
      {canOperate ? null : (
        <p className="mt-2 text-2xs text-muted-foreground">
          {gt`You can view this thread, but not answer for it.`}
        </p>
      )}
      {error === null ? null : (
        <p role="alert" className="mt-2 text-destructive-foreground text-xs">
          {error}
        </p>
      )}
    </>
  );
}

/** An approval that came without its text reads as only its kind, which is nothing to approve. */
const saysWhat = (approval: PendingApproval) =>
  approval.pushHooks !== undefined ||
  !["", approval.requestKind].includes((approval.detail ?? "").trim());

/** One question with options to pick one of; anything else needs its thread's own form. */
const hasPlainOptions = (request: PendingUserInput) =>
  request.questions.length === 1 &&
  request.questions[0]!.options.length > 0 &&
  request.questions[0]!.multiSelect !== true;

function Options(props: {
  readonly question: PendingUserInput;
  readonly threadRef: ScopedThreadRef;
  readonly disabled: boolean;
  readonly onPick: (questionId: string, value: string) => void;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const question = props.question.questions[0]!;
  return (
    <div className="flex flex-col gap-2">
      <ChatMarkdown
        text={question.question}
        cwd={undefined}
        threadRef={props.threadRef}
        lineBreaks
        className="text-foreground/85"
      />
      <div role="group" aria-label={question.question} className="flex flex-wrap gap-x-2 gap-y-1.5">
        {/* An option that doesn't fit beside the last takes a line of its own. */}
        {question.options.map((option) => {
          const value = option.value ?? option.label;
          return (
            <span key={value} className="flex min-w-0 max-w-full items-baseline gap-2">
              <Button
                size="xs"
                variant="outline"
                disabled={props.disabled}
                onClick={(event) => {
                  if (event.detail < 2) props.onPick(question.id, value);
                }}
              >
                {option.label}
              </Button>
              {option.description && option.description !== option.label ? (
                <span className="me-1.5 min-w-0 text-2xs text-muted-foreground">
                  {option.description}
                </span>
              ) : null}
            </span>
          );
        })}
        <Button size="xs" variant="ghost-muted" onClick={props.onOpen}>
          {gt`Answer in thread`}
        </Button>
      </div>
    </div>
  );
}
