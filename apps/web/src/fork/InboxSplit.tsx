import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useState, type ReactNode } from "react";

import { WorkspaceBreadcrumbText } from "~/components/WorkspaceBreadcrumb";
import { type DraftId, queuedRunEditDraftId } from "~/composerDraftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import { inboxAskPanelRef } from "~/rightPanelStore";
import {
  useHiddenThreadKeys,
  useProjects,
  useQuietThreadShellSelector,
  useThreadShell,
} from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { useGT } from "gt-react";

import { plainBoardText, type BoardItemRow } from "./board.logic";
import { boardItemRouting, resolveBoardAnswerTarget } from "./boardAnswer.logic";
import {
  findBoardSentAnswer,
  readBoardSentAnswers,
  useAnsweredBoardData,
  useBoardAnswerRoute,
} from "./boardSentAnswers";
import { InboxHeaderPathSegment } from "./InboxHeaderPath";
import { InboxAskPanel, useAnswerableAskKey } from "./InboxItemView";
import { useInboxRequestLabels } from "./InboxRequestBar";
import { inboxThreadRequest } from "./inbox.logic";
import { useInboxRequestThread } from "./inboxRequests";
import { useBringInboxReply } from "./inboxReply";
import { inboxThreadTitle } from "./InboxSidebar";
import { InboxSplitChat } from "./InboxSplitChat";
import { InboxSplitPanel, type InboxSplitOpen } from "./InboxSplitPanel";
import { useInboxUiStore } from "./inboxUiStore";
import { useOpenThread } from "./useInbox";

/** What the Inbox page's route has open, for the Split layout to show beside the list. */
export type InboxSplitSelection =
  | { readonly kind: "ask"; readonly key: string; readonly row: BoardItemRow }
  | { readonly kind: "request"; readonly key: string; readonly threadRef: ScopedThreadRef }
  | {
      readonly kind: "closed" | "run" | "project";
      readonly key: string;
      readonly title: string;
      /** Its Board's machine; null for the first connected one. */
      readonly environmentId: string | null;
      readonly content: ReactNode;
    };

/**
 * The thread an open ask shows over, or null for a card alone: where it would open now, kept while
 * it stays open, as the Full layout's route keeps it, so an answer or an edit on the Board doesn't
 * swap the thread under it. Opening it again (`splitOpens`) looks again.
 */
function useAskThread(row: BoardItemRow | null): ScopedThreadRef | null {
  const opens = useInboxUiStore((state) => state.splitOpens);
  const { environments } = useEnvironments();
  const projects = useProjects();
  const board = useAnsweredBoardData(row !== null);
  const [override] = useBoardAnswerRoute(row?.key ?? "", row?.item.thread ?? null, row !== null);
  const [kept, setKept] = useState<{ open: string; thread: ScopedThreadRef | null } | null>(null);
  if (row === null) return null;
  const open = `${opens}:${row.key}`;
  if (kept?.open === open) return kept.thread;
  const sent = findBoardSentAnswer(board.sent, row.key, row.item);
  const target =
    sent ??
    // Only links and this Mac's pick decide between a thread and a new one, never the threads.
    resolveBoardAnswerTarget(
      boardItemRouting(row, override, { environments, projects, threads: [] }),
    );
  const thread =
    "threadId" in target
      ? scopeThreadRef(EnvironmentId.make(target.environmentId), ThreadId.make(target.threadId))
      : null;
  setKept({ open, thread });
  return thread;
}

const shellState = (shell: EnvironmentThreadShell | null) =>
  shell === null ? "unknown" : shell.deletedAt == null ? "held" : "deleted";

/** The Split layout's panel for `selection`: which thread it sits over, its tabs' host, its title. */
export function InboxSplit(props: {
  readonly selection: InboxSplitSelection;
  /** The Space's tab it is open on (inboxSearchKey). */
  readonly place: string;
  readonly layoutElement: HTMLElement | null;
  readonly onClose: () => void;
}) {
  const { selection, place } = props;
  const { kind, key } = selection;
  const labels = useInboxRequestLabels();
  const primary = useConnectedEnvironmentIds()[0];
  const askThread = useAskThread(kind === "ask" ? selection.row : null);
  const replyTo = useAnswerableAskKey(kind === "ask" && askThread === null ? key : null);
  const requestThread = useInboxRequestThread();
  const itemKey = kind === "ask" ? key : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notes what shows for outside this panel's life: the closed panel's toggle opens it again, and picking Full puts an ask over its thread
  useEffect(() => {
    const { splitItems } = useInboxUiStore.getState();
    useInboxUiStore.setState({
      splitLast: { place, key },
      ...(itemKey === null || splitItems.has(itemKey)
        ? {}
        : { splitItems: new Set([...splitItems, itemKey]) }),
    });
  }, [itemKey, key, place]);
  const row = kind === "ask" ? selection.row : null;
  const askThreadState = useQuietThreadShellSelector(askThread, shellState);
  const askThreadHidden = useHiddenThreadKeys().has(askThread === null ? "" : threadKey(askThread));
  // The card alone shows for a thread the app hides or that is gone (InboxSplitChat).
  const replyThread = askThreadHidden || askThreadState === "deleted" ? null : askThread;
  const waiting = askThread !== null && askThreadState === "unknown";
  const bringReply = useBringInboxReply();
  const bringOnce = useStableCallback((thread: ScopedThreadRef | null) => {
    if (row === null) return;
    if (findBoardSentAnswer(readBoardSentAnswers(), row.key, row.item) === null) {
      bringReply(row.key, thread);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a reload, a link or a Space's return shows the ask without useOpenInboxItem, which else brings along what was typed before it moved. Once per opening: a Board change must not move what is being typed
  useEffect(() => {
    if (itemKey !== null && !waiting) bringOnce(replyThread);
  }, [bringOnce, itemKey, replyThread, waiting]);

  const threadRef = kind === "ask" ? askThread : kind === "request" ? selection.threadRef : null;
  const owner =
    kind === "ask"
      ? selection.row.desk.environmentId
      : kind === "request"
        ? null
        : selection.environmentId;
  const environmentId =
    threadRef?.environmentId ?? (owner == null ? primary : EnvironmentId.make(owner));
  if (environmentId === undefined) return null;
  const draftTarget: ScopedThreadRef | DraftId | null =
    threadRef !== null && itemKey !== null
      ? queuedRunEditDraftId(threadRef, `inbox:${itemKey}`)
      : threadRef;
  const request = requestThread === null ? null : inboxThreadRequest(requestThread);
  const open: InboxSplitOpen = {
    kind,
    key,
    hostRef: inboxAskPanelRef(environmentId, kind, key),
    title:
      kind === "ask"
        ? plainBoardText(selection.row.item.ask)
        : kind === "request"
          ? labels[request?.kind ?? "action"]
          : selection.title,
    threadRef,
    draftTarget,
    replyTo,
  };
  const card =
    itemKey === null ? null : (
      <InboxAskPanel key={itemKey} itemKey={itemKey} panelRef={open.hostRef} />
    );
  return (
    <InboxSplitPanel open={open} layoutElement={props.layoutElement} onClose={props.onClose}>
      {kind === "closed" || kind === "run" || kind === "project" ? (
        selection.content
      ) : (
        <>
          {kind === "request" ? <InboxSplitHeading threadRef={selection.threadRef} /> : null}
          {threadRef === null ? (
            card
          ) : (
            <InboxSplitChat
              threadRef={threadRef}
              hostRef={open.hostRef}
              itemKey={itemKey}
              requestKey={kind === "request" ? key : null}
              fallback={card}
            />
          )}
        </>
      )}
    </InboxSplitPanel>
  );
}

/**
 * The chat header's path, which a request in the panel has no chat header for: its thread, which it
 * opens, then what the request asks for. An ask names its thread itself.
 */
function InboxSplitHeading(props: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const { threadRef } = props;
  const thread = useThreadShell(threadRef);
  const openThread = useOpenThread();
  return (
    <div
      data-inbox-split-heading
      className="flex h-9 shrink-0 items-center gap-2 border-border/60 border-b px-4 text-sm"
    >
      {thread === null ? null : (
        <button
          type="button"
          onClick={() => void openThread(threadRef)}
          className="flex min-w-0 cursor-pointer items-center rounded-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <WorkspaceBreadcrumbText className="min-w-0 truncate">
            {inboxThreadTitle(thread.title, gt)}
          </WorkspaceBreadcrumbText>
        </button>
      )}
      <InboxHeaderPathSegment />
    </div>
  );
}
