import { useAtomValue } from "@effect/atom-react";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import type { ComponentProps, ReactNode } from "react";

import ChatView from "~/components/ChatView";
import { PoppedOutThreadState } from "~/components/ThreadPopoutHost";
import { useOpenThreadFamily, useThreadLoadFailure } from "~/components/ThreadRouteView";
import type { SideChatParentPanel } from "~/lib/sideChatPane";
import { useAnyEnvironmentHiding, useQuietThreadShell } from "~/state/entities";
import { useEnvironmentShellStatus } from "~/state/shell";
import { environmentThreadShells, useEnvironmentThread } from "~/state/threads";
import { useThreadPopout } from "~/threadPopoutStore";
import { isThreadRouteSnapshotAuthoritative, resolveThreadRouteRenderState } from "~/threadRoutes";

import { showToolDiffInThread } from "./boardPanels";
import { useOpenThread } from "./useInbox";

/**
 * The thread of an ask or a request in the Split layout's panel: the app's own chat, told which one
 * it shows, with the panel's tabs (`hostRef`) in place of the thread's own. A thread the app hides
 * is never opened here, as its own page never opens it; one that is gone leaves `fallback`.
 */
export function InboxSplitChat(props: {
  readonly threadRef: ScopedThreadRef;
  readonly hostRef: ScopedThreadRef;
  readonly itemKey: string | null;
  readonly requestKey: string | null;
  readonly fallback: ReactNode;
  /** Front desk's message box: only the composer here, the conversation in the page's right side. */
  readonly dock?: ComponentProps<typeof ChatView>["forkDock"];
}) {
  const gt = useGT();
  const { threadRef, hostRef } = props;
  const { environmentId, threadId } = threadRef;
  const shell = useQuietThreadShell(threadRef);
  const poppedOut = useThreadPopout(threadRef) !== undefined;
  const hidden = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom).has(
    threadKey(threadRef),
  );
  const hidingAnywhere = useAnyEnvironmentHiding();
  const bootstrapComplete = isThreadRouteSnapshotAuthoritative(
    useEnvironmentShellStatus(environmentId),
  );
  const unlisted = shell === null ? threadRef : null;
  const unlistedDetail = useEnvironmentThread(
    unlisted?.environmentId ?? null,
    unlisted?.threadId ?? null,
  );
  useOpenThreadFamily(threadRef, bootstrapComplete && unlisted !== null);
  const renderState = resolveThreadRouteRenderState({
    bootstrapComplete,
    serverThreadExists: shell !== null,
    serverThreadDeleted: shell?.deletedAt != null,
    unlistedThreadDetail: unlistedDetail,
    draftThreadExists: false,
  });
  const loadFailure = useThreadLoadFailure(unlisted, renderState, unlistedDetail.error);
  const openThread = useOpenThread();
  // The panel has no terminal, so ChatView offers no command to run (see `forkInboxPane` there), and
  // no diff, whose choice is saved by thread: a tool's opens in the thread itself.
  const parentPanel: SideChatParentPanel = {
    hostRef,
    openToolDiff: (target) => {
      showToolDiffInThread(threadRef, target);
      void openThread(threadRef);
    },
    runShellCommand: () => {},
  };

  if (hidden || (hidingAnywhere && shell === null) || renderState === "missing") {
    return props.fallback;
  }
  if (loadFailure !== null && shell === null) {
    return <p className="p-4 text-muted-foreground text-sm">{gt`Could not load this thread`}</p>;
  }
  if (poppedOut) return <PoppedOutThreadState threadRef={threadRef} />;
  if (shell === null && renderState !== "ready") return null;
  return (
    <ChatView
      environmentId={environmentId}
      threadId={threadId}
      routeKind="server"
      embedded={parentPanel}
      forkInboxPane={{ itemKey: props.itemKey, requestKey: props.requestKey }}
      {...(props.dock === undefined ? {} : { forkDock: props.dock })}
    />
  );
}
