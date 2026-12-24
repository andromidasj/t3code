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
import { useGT } from "gt-react";
import { CircleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { ComposerBannerStackItem } from "~/components/chat/ComposerBannerStack";
import { FeedbackRequestCard } from "~/components/chat/FeedbackRequestCard";
import { HandoffRequestCard } from "~/components/chat/HandoffRequestCard";
import { LinkRequestCard } from "~/components/chat/LinkRequestCard";
import { SecretRequestCard } from "~/components/chat/SecretRequestCard";
import { getThreadErrorBannerMessage } from "~/components/chat/ThreadErrorBanner";
import { PendingApprovalCard } from "~/components/chat/TimelinePendingApprovalRow";
import type { PendingApproval } from "~/session-logic";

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
}

export function useStatusPill(input: {
  readonly threadKey: string;
  readonly threadRef: ScopedThreadRef;
  /** An Inbox ask is over the thread: its own layers win, so everything starts folded. */
  readonly overAsk: boolean;
  readonly projection: ThreadStructure | null;
  readonly visibleTurnItems: ReadonlyArray<VisibleTurnItem>;
  /** The request the thread's shell names as waiting. */
  readonly namedRequestId: string | null;
  /** When the user last wrote in the thread, which ends a link's wait. */
  readonly movedOnAt: string | null;
  readonly pendingApprovals: PendingApproval[];
  readonly heldRequestIds: ReadonlySet<string>;
  readonly respondingRequestIds: ReadonlyArray<RuntimeRequestId>;
  readonly canOperateThread: boolean;
  readonly onRespondToApproval: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
  readonly error: {
    readonly id: string;
    readonly text: string;
    readonly code: string | null;
    readonly body: ReactNode;
  } | null;
  readonly notices: ReadonlyArray<ComposerBannerStackItem>;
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
  ];

  const shown = shownPillItem(items, choice);
  const shownId = shown?.id ?? null;
  const shownApprovals = input.pendingApprovals.filter(({ requestId }) => requestId === shownId);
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
        }
      : {
          approvals: shownApprovals,
          activeApproval: shownApprovals[0] ?? null,
        },
    requests: { threadKey, ids: new Set(ids === "" ? [] : ids.split("\n")) },
    answered,
  };
}
