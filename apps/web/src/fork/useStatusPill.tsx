import {
  type EnvironmentId,
  type ProviderApprovalDecision,
  type RuntimeRequestId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import type {
  ThreadStructure,
  ThreadStructureVisibleTurnItem,
} from "@t3tools/client-runtime/state/models";
import * as DateTime from "effect/DateTime";
import { useGT, useMessages } from "gt-react";
import { ActivityIcon, CircleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { ApprovalText } from "~/components/chat/ApprovalText";
import type { ComposerBannerStackItem } from "~/components/chat/ComposerBannerStack";
import { ComposerPendingUserInputPanel } from "~/components/chat/ComposerPendingUserInputPanel";
import { FeedbackRequestCard } from "~/components/chat/FeedbackRequestCard";
import { HandoffRequestCard } from "~/components/chat/HandoffRequestCard";
import { LinkRequestCard } from "~/components/chat/LinkRequestCard";
import { liveWorkEntryLabel } from "~/components/chat/MessagesTimeline.logic";
import { SecretRequestCard } from "~/components/chat/SecretRequestCard";
import { getThreadErrorBannerMessage } from "~/components/chat/ThreadErrorBanner";
import { PendingApprovalCard } from "~/components/chat/TimelinePendingApprovalRow";
import { usePendingUserInputDraft } from "~/components/chat/usePendingThreadRequests";
import {
  deriveTimelineEntriesFromVisibleTurnItems,
  findLatestTaskList,
  type PendingApproval,
  type PendingUserInput,
  type TaskListPlan,
} from "~/session-logic";
import { useQuietThreadVisibleTurnItems } from "~/state/entities";

import { errorHasOwnAction } from "./errorRow";
import { requestCardWaits, type RequestCardItem } from "./inbox.logic";
import {
  CARD_KIND,
  firstLine,
  REQUEST_ICON,
  requestCardDetail,
  useRequestLabels,
} from "./PillRequestLine";
import type { StatusPillFoldingItem, StatusPillItem } from "./StatusPill";
import { oldestFirst, shownPillItem, useStatusPillStore, type PillRequests } from "./statusPill";

type VisibleTurnItem = ThreadStructureVisibleTurnItem;

const isCard = (item: VisibleTurnItem["item"]): item is RequestCardItem => item.type in CARD_KIND;

const isPendingCard = (item: VisibleTurnItem["item"]): item is RequestCardItem =>
  (item.type === "secret_request" && item.secretStatus === "pending") ||
  (item.type === "link_request" && item.linkStatus === "pending") ||
  (item.type === "handoff_request" && item.handoffStatus === "pending") ||
  (item.type === "feedback_request" && item.feedbackStatus === "pending");

function RequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly item: RequestCardItem;
}) {
  const { environmentId, item } = props;
  switch (item.type) {
    case "secret_request":
      return <SecretRequestCard environmentId={environmentId} item={item} visibility="local" />;
    case "link_request":
      return <LinkRequestCard environmentId={environmentId} item={item} visibility="local" />;
    case "handoff_request":
      return <HandoffRequestCard environmentId={environmentId} item={item} visibility="local" />;
    case "feedback_request":
      return <FeedbackRequestCard environmentId={environmentId} item={item} visibility="local" />;
  }
}

interface PillThreadRequests {
  readonly approvals: PendingApproval[];
  readonly activeApproval: PendingApproval | null;
  readonly inputs: PendingUserInput[];
}

export function useStatusPill(input: {
  readonly threadKey: string;
  readonly threadRef: ScopedThreadRef;
  /** An Inbox ask is over the thread: its own layers win, so all but its question starts folded. */
  readonly overAsk: boolean;
  readonly projection: ThreadStructure | null;
  readonly visibleTurnItems: ReadonlyArray<VisibleTurnItem>;
  /** The request the thread's shell names as waiting. */
  readonly namedRequestId: string | null;
  /** When the user last wrote in the thread, which ends a link's wait. */
  readonly movedOnAt: string | null;
  readonly pendingApprovals: PendingApproval[];
  readonly pendingUserInputs: PendingUserInput[];
  /** The question the message box answers. */
  readonly activeUserInput: PendingUserInput | null;
  readonly heldRequestIds: ReadonlySet<string>;
  readonly respondingRequestIds: ReadonlyArray<RuntimeRequestId>;
  readonly answeringInput: boolean;
  readonly canOperateThread: boolean;
  readonly supportsQuestionAttachments: boolean;
  readonly cwd: string | undefined;
  readonly workspaceRoot: string | undefined;
  readonly onRespondToApproval: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
  readonly onToggleOption: (questionId: string, optionValue: string) => boolean;
  readonly onAdvance: () => void;
  readonly onDismissInput: (requestId: RuntimeRequestId) => void;
  readonly error: {
    readonly id: string;
    readonly text: string;
    readonly code: string | null;
    readonly body: ReactNode;
  } | null;
  readonly notices: ReadonlyArray<ComposerBannerStackItem>;
  /** The work under way; null while there is none. */
  readonly working: {
    readonly label: string;
    readonly since: string | null;
    /** The provider has yet to begin: its label is all there is to say. */
    readonly starting: boolean;
  } | null;
}): {
  readonly items: ReadonlyArray<StatusPillItem>;
  readonly shown: StatusPillItem | null;
  /** The requests the message box acts on: only the one the pill shows. */
  readonly composer: PillThreadRequests;
  readonly requests: PillRequests;
  /** The cards answered since, whose typed fields go. */
  readonly answered: string;
} {
  const gt = useGT();
  const labels = useRequestLabels();
  const { threadKey, threadRef, projection, overAsk } = input;
  const { environmentId } = threadRef;
  const choice = useStatusPillStore((state) => state.shown[threadKey]);
  const held = (requestId: string) => input.heldRequestIds.has(requestId);

  const requests: ReadonlyArray<StatusPillFoldingItem & { readonly at: number }> = [
    ...input.pendingApprovals.map((approval) => ({
      kind: "folding" as const,
      id: approval.requestId,
      waits: true,
      at: Date.parse(approval.createdAt),
      since: approval.createdAt,
      icon: REQUEST_ICON.approval,
      label: labels.approval,
      detail: firstLine(approval.detail ?? approval.reason),
      startsOpen: !overAsk && !held(approval.requestId),
      body: (
        <PendingApprovalCard
          approval={approval}
          environmentId={environmentId}
          canOperateThread={input.canOperateThread}
          respondingRequestIds={input.respondingRequestIds}
          onRespondToApproval={input.onRespondToApproval}
        />
      ),
    })),
    ...input.pendingUserInputs.map((question) => ({
      kind: "folding" as const,
      id: question.requestId,
      waits: true,
      question: true,
      at: Date.parse(question.createdAt),
      since: question.createdAt,
      icon: REQUEST_ICON.question,
      label: labels.question,
      detail: firstLine(question.questions[0]?.question),
      // Over an ask too: the message box answers it, so it must read.
      startsOpen: !held(question.requestId),
      body: (
        <PillQuestion
          question={question}
          threadRef={threadRef}
          cwd={input.cwd}
          supportsQuestionAttachments={input.supportsQuestionAttachments}
          disabled={!input.canOperateThread}
          responding={
            input.answeringInput && question.requestId === input.activeUserInput?.requestId
          }
          onToggleOption={input.onToggleOption}
          onAdvance={input.onAdvance}
          onDismiss={input.onDismissInput}
        />
      ),
    })),
    ...input.visibleTurnItems.flatMap(({ item, visibility }) => {
      if (visibility !== "local" || projection === null || !isPendingCard(item)) return [];
      if (
        item.id !== input.namedRequestId &&
        !requestCardWaits(item, projection, input.movedOnAt)
      ) {
        return [];
      }
      const asked = item.startedAt ?? item.updatedAt;
      const kind = CARD_KIND[item.type];
      return [
        {
          kind: "folding" as const,
          id: item.id,
          waits: true,
          at: DateTime.toEpochMillis(asked),
          since: DateTime.formatIso(asked),
          icon: REQUEST_ICON[kind],
          // The chat's own announcer speaks for what the thread's shell counts.
          ...(kind === "handoff" || kind === "feedback" ? { announced: labels[kind] } : {}),
          label: labels[kind],
          detail: requestCardDetail(item),
          startsOpen: !overAsk,
          body: <RequestCard environmentId={environmentId} item={item} />,
        },
      ];
    }),
  ].toSorted(oldestFirst);

  const taskList = input.working !== null ? findLatestTaskList(projection) : null;
  const items: ReadonlyArray<StatusPillItem> = [
    ...requests,
    ...(input.error === null
      ? []
      : [
          {
            kind: "folding" as const,
            id: `error:${input.error.id}`,
            waits: false,
            ...(errorHasOwnAction(input.error.code)
              ? {
                  variant: "warning" as const,
                  icon: <CircleAlertIcon className="text-warning" />,
                  label: gt`Usage limit reached`,
                  detail: null,
                }
              : {
                  variant: "error" as const,
                  icon: <CircleAlertIcon className="text-error" />,
                  label: gt({ context: "noun, the thread's last error" })`Error`,
                  detail: firstLine(getThreadErrorBannerMessage(input.error.text)),
                }),
            since: null,
            startsOpen: !overAsk,
            body: input.error.body,
          },
        ]),
    ...input.notices.map((notice) => ({
      kind: "notice" as const,
      id: `notice:${notice.id}`,
      waits: false,
      notice,
    })),
    // An agent that waits on the user isn't working, and an ask's bar says what its bot does.
    ...(input.working === null || requests.length > 0 || overAsk
      ? []
      : [
          {
            kind: "folding" as const,
            id: "working",
            waits: false,
            icon: <ActivityIcon />,
            label: input.working.label,
            detail: taskList?.steps.find((step) => step.status === "running")?.text ?? null,
            since: input.working.since,
            startsOpen: false,
            body: (
              <WorkingDetails
                threadRef={threadRef}
                taskList={taskList}
                workspaceRoot={input.workspaceRoot}
                startingLabel={input.working.starting ? input.working.label : null}
              />
            ),
          },
        ]),
  ];

  // Over an ask the message box answers the thread's question before the ask, so it shows first.
  const preferred =
    choice ??
    (overAsk && input.activeUserInput !== null
      ? { id: input.activeUserInput.requestId, waiting: [] }
      : undefined);
  const shown = shownPillItem(items, preferred);
  const shownId = shown?.id ?? null;
  const isShown = (request: { readonly requestId: string }) => request.requestId === shownId;
  const shownApprovals = input.pendingApprovals.filter(isShown);
  // Strings, so the chat's rows render only when a request comes or goes.
  const ids = requests.map(({ id }) => id).join("\n");
  const answered = input.visibleTurnItems
    .flatMap(({ item }) => (isCard(item) && item.status !== "waiting" ? [item.id] : []))
    .join("\n");
  return {
    items,
    shown,
    composer: overAsk
      ? {
          approvals: input.pendingApprovals,
          activeApproval: input.pendingApprovals[0] ?? null,
          // First the one the pill's options answer.
          inputs: input.pendingUserInputs.toSorted(
            (a, b) => Number(b === input.activeUserInput) - Number(a === input.activeUserInput),
          ),
        }
      : {
          approvals: shownApprovals,
          activeApproval: shownApprovals[0] ?? null,
          inputs: input.pendingUserInputs.filter(isShown),
        },
    requests: { threadKey, ids: new Set(ids === "" ? [] : ids.split("\n")) },
    answered,
  };
}

/** The question's answers change with each key typed, so the pill's question reads them itself. */
function PillQuestion(props: {
  readonly question: PendingUserInput;
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string | undefined;
  readonly supportsQuestionAttachments: boolean;
  readonly disabled: boolean;
  readonly responding: boolean;
  readonly onToggleOption: (questionId: string, optionValue: string) => boolean;
  readonly onAdvance: () => void;
  readonly onDismiss: (requestId: RuntimeRequestId) => void;
}) {
  const { question, threadRef } = props;
  const { activePendingDraftAnswers, activePendingQuestionIndex } = usePendingUserInputDraft({
    environmentId: threadRef.environmentId,
    activeThreadId: threadRef.threadId,
    activePendingUserInput: question,
    supportsQuestionAttachments: props.supportsQuestionAttachments,
  });
  return (
    <ComposerPendingUserInputPanel
      inPill
      pendingUserInputs={[question]}
      cwd={props.cwd}
      threadRef={threadRef}
      disabled={props.disabled}
      respondingRequestIds={props.responding ? [question.requestId] : []}
      answers={activePendingDraftAnswers}
      questionIndex={activePendingQuestionIndex}
      onToggleOption={props.onToggleOption}
      onAdvance={props.onAdvance}
      onDismiss={props.onDismiss}
    />
  );
}

type WorkingItem = Exclude<
  VisibleTurnItem["item"],
  { readonly type: "assistant_message" | "reasoning" }
>;

/** The task and the command under way. Mounted only while open, and still while text streams. */
function WorkingDetails(props: {
  readonly threadRef: ScopedThreadRef;
  readonly taskList: TaskListPlan | null;
  readonly workspaceRoot: string | undefined;
  readonly startingLabel: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const { taskList } = props;
  const items = useQuietThreadVisibleTurnItems(props.threadRef);
  const row = items.findLast(
    (candidate): candidate is VisibleTurnItem & { readonly item: WorkingItem } =>
      candidate.item.status === "running" &&
      candidate.item.type !== "assistant_message" &&
      candidate.item.type !== "reasoning",
  );
  const entry =
    row === undefined
      ? undefined
      : deriveTimelineEntriesFromVisibleTurnItems({
          visibleTurnItems: [row],
          optimisticMessages: [],
          resolve: m,
        }).find((candidate) => candidate.kind === "work")?.entry;
  const stepIndex = taskList?.steps.findIndex((step) => step.status === "running") ?? -1;
  const task = taskList?.steps[stepIndex];
  const command = entry?.command?.trim();
  return (
    <div className="flex min-w-0 flex-col gap-2 px-2 pt-1 pb-2 text-xs" data-pill-working>
      {task === undefined || taskList === null ? null : (
        <p className="flex min-w-0 items-baseline justify-between gap-3">
          <span className="min-w-0 text-foreground wrap-anywhere">{task.text}</span>
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {gt({ context: "a task's place in the agent's task list" })`Task ${{
              position: stepIndex + 1,
            }} of ${{ count: taskList.steps.length }}`}
          </span>
        </p>
      )}
      <p className="min-w-0 text-muted-foreground wrap-anywhere">
        {entry === undefined
          ? (props.startingLabel ?? gt`Thinking`)
          : liveWorkEntryLabel(entry, props.workspaceRoot, true, m)}
      </p>
      {command ? (
        <div className="min-w-0 rounded-lg border border-border bg-background px-2.5 py-2">
          <ApprovalText text={command} label={gt({ context: "noun, a shell command" })`Command`} />
        </div>
      ) : null}
    </div>
  );
}
