import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, type ReactNode } from "react";

import { ComposerHandleContext } from "../../composerHandleContext";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { showPanelOnPage } from "../../rightPanelStore";
import { useQuietThreadShell } from "../../state/entities";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentShellStatus } from "../../state/shell";
import { threadFamilies } from "../../state/threads";
import { linkedThreadRouteParams, linkedThreadSurface } from "../../linkedThreadSurface";
import { useThreadPopout } from "../../threadPopoutStore";
import { buildThreadRouteParams, isThreadRouteSnapshotAuthoritative } from "../../threadRoutes";
import ChatView from "../ChatView";
import { PoppedOutThreadState } from "../ThreadPopoutHost";
import { useOpenThreadFamily } from "../ThreadRouteView";
import { BackgroundThreadContext } from "../chat/backgroundThread";
import { LinkedThread } from "../chat/LinkedThreadPane";
import { useWorkflowThreadOpen } from "./useWorkflowThreadOpen";

/** Opens the thread as a full thread view; `linked` reads it through `viaEnvironmentId`. */
function useOpenThreadPage(): (
  threadRef: ScopedThreadRef,
  viaEnvironmentId?: EnvironmentId,
) => void {
  const navigate = useNavigate();
  return (threadRef, viaEnvironmentId) =>
    void (viaEnvironmentId === undefined
      ? navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) })
      : navigate({
          to: "/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
          params: linkedThreadRouteParams({ viaEnvironmentId, ...threadRef }),
        }));
}

/**
 * An agent step's thread beside its run: the same chat as anywhere, composer included, so a
 * person can read what the agent did and talk to it without leaving the run.
 */
export default function WorkflowThreadPane({
  viaEnvironmentId,
  threadRef,
  forkGone = null,
}: {
  /** The environment running the workflow. */
  readonly viaEnvironmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  /** Fork: what to show with the word that the thread is gone. */
  readonly forkGone?: ReactNode;
}) {
  const threadOpen = useWorkflowThreadOpen(viaEnvironmentId, threadRef.environmentId);
  if (threadOpen.open === "linked" && threadOpen.label !== null) {
    const surface = linkedThreadSurface({
      viaEnvironmentId,
      ...threadRef,
      label: threadOpen.label,
      title: null,
    });
    return <LinkedThread key={surface.id} panelRef={null} surface={surface} visible />;
  }
  return (
    <ConnectedWorkflowThreadPane
      threadRef={threadRef}
      label={threadOpen.label ?? threadRef.environmentId}
      gone={forkGone}
    />
  );
}

function ConnectedWorkflowThreadPane({
  threadRef,
  label,
  gone,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly label: string;
  readonly gone: ReactNode;
}) {
  const gt = useGT();
  const connected = useConnectedEnvironmentIds().includes(threadRef.environmentId);
  const openThreadPage = useOpenThreadPage();
  const shell = useQuietThreadShell(threadRef);
  const shellLive = isThreadRouteSnapshotAuthoritative(
    useEnvironmentShellStatus(threadRef.environmentId),
  );
  // The shell can leave a step out, so only the thread's family says whether it is gone.
  const missing = shellLive && shell === null;
  useOpenThreadFamily(threadRef, missing);
  const family = useEnvironmentQuery(
    missing ? threadFamilies.familyAtom(threadRef.environmentId, threadRef.threadId) : null,
  );
  const poppedOut = useThreadPopout(threadRef) !== undefined;
  const openFull = () => openThreadPage(threadRef);
  // The diff panel and the terminal drawer belong to the full thread view, so both lead there.
  const panel: SideChatParentPanel = {
    hostRef: threadRef,
    openToolDiff: openFull,
    runShellCommand: openFull,
  };
  // So does the side panel: a subagent or folder opened in it would stay out of sight here.
  const showPanel = useEffectEvent(openFull);
  const { environmentId, threadId } = threadRef;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this thread's page with the panel store while the run shows the thread
  useEffect(() => {
    // A popped-out thread shows its own panel.
    if (poppedOut) return;
    return showPanelOnPage({ environmentId, threadId }, () => showPanel());
  }, [environmentId, poppedOut, threadId]);
  if (poppedOut) return <PoppedOutThreadState threadRef={threadRef} />;
  const isGone = family.isSuccess && !family.isPending;
  return shell === null ? (
    <>
      <p className="p-3 text-xs text-muted-foreground" role="status">
        {family.error ??
          (isGone
            ? gt`This thread is no longer there.`
            : connected
              ? gt`Loading the thread…`
              : gt`${{ environment: label }} can’t be reached right now, so its thread can’t show.`)}
      </p>
      {isGone ? gone : null}
    </>
  ) : (
    // The attribute is how the embedded chat knows the keyboard is meant for it.
    <div data-side-chat-pane className="flex min-h-0 flex-1 flex-col">
      <BackgroundThreadContext value>
        <ComposerHandleContext value={null}>
          <ChatView
            environmentId={threadRef.environmentId}
            threadId={threadRef.threadId}
            routeKind="server"
            embedded={panel}
          />
        </ComposerHandleContext>
      </BackgroundThreadContext>
    </div>
  );
}
