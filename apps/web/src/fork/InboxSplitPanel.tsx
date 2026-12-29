import { useAtomValue } from "@effect/atom-react";
import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeProjectRef,
} from "@t3tools/client-runtime/environment";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { KeybindingCommand } from "@t3tools/contracts/keybindings";
import { projectScriptCwd } from "@t3tools/shared/projectScripts";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { ChatRightPanel } from "~/components/chat/ChatRightPanel";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "~/components/chat/composerFocusRedirect";
import {
  PanelLayoutControls,
  RightPanelMaximizeControl,
} from "~/components/chat/PanelLayoutControls";
import { RightPanelSurfaceContent } from "~/components/chat/RightPanelSurfaceContent";
import { closeThreadFindIn } from "~/components/chat/threadFindStore";
import { usePreviewSession } from "~/components/preview/usePreviewSession";
import type { RightPanelTabsHandle } from "~/components/RightPanelTabs";
import { toastManager } from "~/components/ui/toast";
import { useMobileSidebarSheetMounted } from "~/components/ui/sidebar";
import type { DraftId } from "~/composerDraftStore";
import { useOpenSurfaceInMainView } from "~/hooks/useOpenSurfaceInMainView";
import { useRightPanelSheetLayout } from "~/hooks/useRightPanelSheetLayout";
import { useRightPanelSurfaceClose } from "~/hooks/useRightPanelSurfaceClose";
import { useStableCallback } from "~/hooks/useStableCallback";
import { resolveShortcutCommand, shortcutLabelForCommand } from "~/keybindings";
import type { SideChatParentPanel } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import { usePanelAnimationSettings } from "~/panelAnimations";
import { setActivePreviewTab } from "~/previewStateStore";
import {
  hostRightPanel,
  rightPanelHostRef,
  selectThreadRightPanelState,
  threadSurfaceRef,
  useRightPanelStore,
  type InboxSurface,
  type RightPanelSurface,
} from "~/rightPanelStore";
import { isRightPanelShortcutBlockedByContextMenu } from "~/shortcuts/rightPanelShortcuts";
import { useProject, useQuietThreadShell } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { useThreadPopout } from "~/threadPopoutStore";

import { appendBoardReplyDraft } from "./BoardItemAnswer";
import { boardPanelShortcutAction } from "./boardPanel.logic";
import {
  boardShortcutContext,
  BoardPullRequestTab,
  BoardSideThread,
  showToolDiffInThread,
} from "./boardPanels";
import { useForkSettings } from "./forkSettings";
import { InboxFileTab } from "./InboxFileTab";
import { inboxKeyActs } from "./inboxKeys";
import { inboxFileQuote } from "./InboxRightPanel";
import { matchesInboxShortcut } from "./inboxShortcuts.logic";
import { useInboxUiStore } from "./inboxUiStore";
import { KeptFieldsContext } from "./keptFields";
import { focusInboxList, INBOX_SPLIT_PANE, selectedInboxRow } from "./inboxView";
import { useBackToInboxList } from "./useInbox";

const BoardRightPanelTab = lazy(() =>
  import("./BoardRightPanelTab").then((module) => ({ default: module.BoardRightPanelTab })),
);

/** What the Split layout's panel shows beside the list. */
export interface InboxSplitOpen {
  readonly kind: "ask" | "request" | "closed" | "run" | "project" | "desk";
  readonly key: string;
  /** Its own panel's entry (inboxAskPanelRef), which holds the tabs its links opened. */
  readonly hostRef: ScopedThreadRef;
  /** Its own tab's title. */
  readonly title: string;
  /** The thread its chat shows, whose panel actions open here meanwhile; null for a card alone. */
  readonly threadRef: ScopedThreadRef | null;
  /** Where its link tabs' quotes go: its chat's composer draft. */
  readonly draftTarget: ScopedThreadRef | DraftId | null;
  /** The ask whose reply field takes a quoted file, for a card without a thread. */
  readonly replyTo: string | null;
}

const OWN_TAB: InboxSurface = { id: "inbox", kind: "inbox" };
const NO_LABELS: ReadonlyMap<string, string> = new Map();
const NO_PENDING_FILES: ReadonlySet<string> = new Set();
const noop = () => {};
/** Over the list, focus opens on the ask, never its first button, and closes to the row it shows. */
const SHEET_FOCUS = {
  initialFocus: () => document.querySelector<HTMLElement>(INBOX_SPLIT_PANE),
  finalFocus: selectedInboxRow,
};

const setSplitMaximized = (splitMaximized: boolean) => useInboxUiStore.setState({ splitMaximized });

/** The panel's toggle and, while it is open, its maximize button, as on the pull requests page. */
export function InboxSplitControls(props: {
  readonly open: boolean;
  /** Whether the toggle opens it again when closed. */
  readonly available: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const maximized = useInboxUiStore((state) => state.splitMaximized);
  return (
    <>
      {props.open ? (
        <RightPanelMaximizeControl
          maximized={maximized}
          onToggle={() => setSplitMaximized(!maximized)}
          shortcutLabel={shortcutLabelForCommand(keybindings, "rightPanel.toggleMaximized")}
        />
      ) : null}
      <PanelLayoutControls
        showTerminalControl={false}
        showThreadPanelControl={false}
        terminalAvailable={false}
        terminalOpen={false}
        terminalShortcutLabel={null}
        threadPanelOpen={false}
        threadPanelPresentation="inline"
        threadPanelShortcutLabel={null}
        onToggleThreadPanel={noop}
        rightPanelAvailable={props.open || props.available}
        rightPanelOpen={props.open}
        rightPanelShortcutLabel={shortcutLabelForCommand(keybindings, "rightPanel.toggle")}
        rightPanelUnavailableLabel={gt`Open an ask first`}
        onToggleTerminal={noop}
        onToggleRightPanel={props.onToggle}
      />
    </>
  );
}

/** InboxSplitControls over the page's top right corner, where the pull requests page has them. */
export function InboxSplitTitlebarControls(props: Parameters<typeof InboxSplitControls>[0]) {
  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  return (
    <div
      className={cn(
        "absolute top-[var(--workspace-controls-top)] right-[var(--workspace-controls-right)] z-50 mr-px flex h-[var(--workspace-topbar-height)] items-center gap-1 [-webkit-app-region:no-drag]",
        mobileSidebarSheetMounted && "hidden",
      )}
      data-workspace-titlebar-controls
    >
      <InboxSplitControls {...props} />
    </div>
  );
}

/** A layer over the app that has the panel's close and toggle keys, unless it holds the panel. */
const floatingLayerOpen = () =>
  [...document.querySelectorAll(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR)].some(
    (layer) => layer.querySelector(INBOX_SPLIT_PANE) === null,
  );

/**
 * The Split layout's panel keys that work with it closed as well: toggle, and maximize, which opens
 * it maximized. `reopen` is null with nothing to open again.
 */
export function useInboxSplitToggleKeys(input: {
  readonly enabled: boolean;
  readonly open: boolean;
  readonly toggle: (() => void) | null;
}) {
  const { enabled, open, toggle } = input;
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const run = useStableCallback((command: KeybindingCommand | null): boolean => {
    if (toggle === null) return false;
    if (command === "rightPanel.toggle") {
      toggle();
      return true;
    }
    if (command !== "rightPanel.toggleMaximized") return false;
    if (!open) toggle();
    setSplitMaximized(!open || !useInboxUiStore.getState().splitMaximized);
    return true;
  });
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || isCommandPaletteOpen()) return;
    const command = resolveShortcutCommand(event, keybindings, {
      context: { ...boardShortcutContext(), rightPanelOpen: open },
    });
    if (command !== "rightPanel.toggle" && command !== "rightPanel.toggleMaximized") return;
    if (isRightPanelShortcutBlockedByContextMenu(command)) return;
    if (command === "rightPanel.toggle" && floatingLayerOpen()) return;
    if (!event.repeat && !run(command)) return;
    event.preventDefault();
    event.stopPropagation();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the document's right panel keys while the Split layout's list shows
  useEffect(() => {
    if (!enabled) return;
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [enabled, onKeyDown]);
}

/**
 * The Split layout's open ask, request, closed ask, job or project beside its list, in the app's own
 * right panel: its tab (`children`) first, then the links it opened, which are its own. Opening it always
 * shows it, never a link; its thread's saved panel is neither read nor written. Escape goes back to
 * the open row, then closes the panel. Rendered unkeyed, so stepping through asks moves nothing.
 */
export function InboxSplitPanel(props: {
  readonly open: InboxSplitOpen;
  /** The row the panel shares with the list, which bounds its width. */
  readonly layoutElement: HTMLElement | null;
  readonly onClose: () => void;
  /** Shows the tab the store has in front, a link's included, and leaves focus where it is. */
  readonly asLeft?: boolean;
  readonly children: ReactNode;
}) {
  const { open, onClose, asLeft = false } = props;
  const { hostRef, threadRef } = open;
  const hostKey = scopedThreadKey(hostRef);
  const guestKey = threadRef === null ? null : scopedThreadKey(threadRef);
  const [typed, setTyped] = useState(() => ({ hostKey, fields: new Map<string, unknown>() }));
  if (typed.hostKey !== hostKey) setTyped({ hostKey, fields: new Map() });
  const opens = useInboxUiStore((state) => state.splitOpens);
  const maximizedPick = useInboxUiStore((state) => state.splitMaximized);
  const sheetLayout = useRightPanelSheetLayout();
  const sheet = sheetLayout && !maximizedPick;
  const { active: animated, durationMs } = usePanelAnimationSettings();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const stored = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, hostRef),
  );
  const poppedOut = useThreadPopout(threadRef) !== undefined;
  const pane = useRef<HTMLDivElement>(null);
  const tabs = useRef<RightPanelTabsHandle>(null);

  const own: InboxSurface = { ...OWN_TAB, title: open.title };
  // A terminal would have no drawer to run beside, and a diff's choice is saved by thread.
  const shown = stored.surfaces.filter(
    (surface) => surface.kind !== "terminal" && surface.kind !== "diff",
  );
  const surfaces: ReadonlyArray<RightPanelSurface> = shown.some((entry) => entry.kind === "inbox")
    ? shown.map((surface) => (surface.kind === "inbox" ? own : surface))
    : [own, ...shown];
  const active = surfaces.find((surface) => surface.id === stored.activeSurfaceId) ?? own;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- each open puts the ask's own tab in front in the panel store and moves DOM focus into the panel before paint, so its keys work; leaving it does the same for the next time it shows
  useLayoutEffect(() => {
    const host = parseScopedThreadKey(hostKey);
    if (host === null || asLeft) return;
    useRightPanelStore.getState().openInboxAsk(host);
    const node = pane.current;
    if (node !== null && !node.contains(document.activeElement)) {
      node.focus({ preventScroll: true });
    }
    return () => useRightPanelStore.getState().openInboxAsk(host);
  }, [
    asLeft,
    hostKey,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- opening the ask already open counts as an open too, over a link of its own
    opens,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this ask's panel as where its thread's panel actions open while it shows, and closes that thread's find as it goes
  useEffect(() => {
    const host = parseScopedThreadKey(hostKey);
    const guest = guestKey === null ? null : parseScopedThreadKey(guestKey);
    if (host === null || guest === null || poppedOut) return;
    const unhost = hostRightPanel(guest, host);
    return () => {
      unhost();
      queueMicrotask(() => {
        if (rightPanelHostRef(guest) === guest) closeThreadFindIn(scopedThreadKey(guest));
      });
    };
  }, [guestKey, hostKey, poppedOut]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- as the panel closes, by any way out, the list gets its room back, and focus where the panel had it
  useEffect(
    () => () => {
      setSplitMaximized(false);
      queueMicrotask(() => {
        if (document.activeElement === document.body) focusInboxList();
      });
    },
    [],
  );

  const activate = (surface: RightPanelSurface) => {
    useRightPanelStore.getState().activateSurface(hostRef, surface.id);
    if (surface.kind === "preview" && surface.resourceId) {
      setActivePreviewTab(hostRef, surface.resourceId);
    }
  };
  const { closeSelectedSurfaces } = useRightPanelSurfaceClose({
    threadRef: hostRef,
    terminalLabelsById: NO_LABELS,
  });
  // Closing its own tab closes the ask; the links it opened stay for when it is back.
  const closeSurfaces = (closing: ReadonlyArray<RightPanelSurface>) => {
    const closingLinks = closing.filter((surface) => surface.kind !== "inbox");
    if (closingLinks.length > 0) closeSelectedSurfaces(closingLinks);
    if (closing.some((surface) => surface.kind === "inbox")) onClose();
  };
  const openInMainView = useOpenSurfaceInMainView(hostRef);

  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || isCommandPaletteOpen()) return;
    const command = resolveShortcutCommand(event, keybindings, {
      context: { ...boardShortcutContext(), rightPanelOpen: true },
    });
    if (command === "rightPanel.toggle" || isRightPanelShortcutBlockedByContextMenu(command)) {
      return;
    }
    if (command === "rightPanel.close" && floatingLayerOpen()) return;
    const action = boardPanelShortcutAction(command, {
      open: true,
      canOpen: true,
      tabIds: surfaces.map((surface) => surface.id),
      activeId: active.id,
    });
    if (action === null || action.type === "toggle") return;
    event.preventDefault();
    event.stopPropagation();
    if (action.type === "activate") {
      const next = surfaces.find((surface) => surface.id === action.tabId);
      if (next !== undefined) activate(next);
    } else if (!event.repeat && tabs.current?.closeSelectedTabs() !== true) {
      closeSurfaces([active]);
    }
  });
  const router = useRouter();
  const { inboxShortcuts } = useForkSettings();
  const back = useBackToInboxList();
  // On the window, so what is in the panel has its turn first: a card's own Escape, a dialog's.
  const onEscape = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (!matchesInboxShortcut(event, inboxShortcuts, "back", navigator.platform)) return;
    if (!inboxKeyActs(event, "back", inboxShortcuts, { router, surface: pane.current })) return;
    event.preventDefault();
    back();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the document's right panel keys and the window's way back while the panel is open
  useEffect(() => {
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keydown", onEscape);
    };
  }, [onKeyDown, onEscape]);

  return (
    <>
      {sheet ? null : <InboxSplitTitlebarControls open available onToggle={onClose} />}
      {shown.some((surface) => surface.kind === "preview") ? (
        <HostPreviews hostRef={hostRef} />
      ) : null}
      <ChatRightPanel
        ref={tabs}
        threadRef={hostRef}
        sheet={sheet}
        workspaceLayoutElement={props.layoutElement}
        widthStorageKey="t3code:inbox-panel-width"
        sheetAnimationDurationMs={animated ? durationMs : 0}
        onCloseSheet={onClose}
        sheetFocus={SHEET_FOCUS}
        open
        // The row the list would select, as the one it opened from may be answered and gone.
        restoreFocusOnUnmount={selectedInboxRow}
        keybindings={keybindings}
        getShortcutContext={boardShortcutContext}
        maximized={maximizedPick}
        layoutControls={
          <div className="mr-px flex items-center gap-1">
            <InboxSplitControls open available onToggle={onClose} />
          </div>
        }
        surfaces={surfaces}
        selectionScope={hostKey}
        environmentId={hostRef.environmentId}
        activeSurfaceId={active.id}
        pendingSurfaceIds={NO_PENDING_FILES}
        terminalLabelsById={NO_LABELS}
        onActivate={activate}
        onKeepFile={(path) => useRightPanelStore.getState().keepFile(hostRef, path)}
        onCloseSurface={(surface) => closeSurfaces([surface])}
        onCloseSelectedSurfaces={closeSurfaces}
        onOpenInMainView={openInMainView}
        onCloseOtherSurfaces={(surface) =>
          closeSurfaces(surfaces.filter((entry) => entry.id !== surface.id))
        }
        onCloseSurfacesToRight={(surface) =>
          closeSurfaces(surfaces.slice(surfaces.findIndex((entry) => entry.id === surface.id) + 1))
        }
        onCloseAllSurfaces={() => closeSurfaces(surfaces)}
        onMoveSurfaces={(ids, targetId) =>
          useRightPanelStore.getState().moveSurfaces(hostRef, ids, targetId)
        }
        onCopyFilePath={noop}
        onAddBrowser={noop}
        onAddBrowserInProfile={noop}
        onAddTerminal={noop}
        onAddDiff={noop}
        onAddFiles={noop}
        onAddPullRequest={noop}
        onAddPullRequests={noop}
        onAddDevice={noop}
        browserAvailable={false}
        terminalAvailable={false}
        diffAvailable={false}
        filesAvailable={false}
        pullRequestAvailable={false}
        pullRequestsAvailable={false}
        deviceAvailable={false}
      >
        <div
          ref={pane}
          data-inbox-split
          tabIndex={-1}
          className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
        >
          {active.kind === "inbox" ? (
            <KeptFieldsContext value={typed.fields}>{props.children}</KeptFieldsContext>
          ) : (
            <InboxSplitLink
              key={hostKey}
              open={open}
              surface={active}
              surfaces={surfaces}
              onClose={(surface) => closeSurfaces([surface])}
              onOpenInMainView={openInMainView}
            />
          )}
        </div>
      </ChatRightPanel>
    </>
  );
}

/** Follows the browser tabs a link opened here, which the panel's entry owns, not its thread. */
function HostPreviews(props: { readonly hostRef: ScopedThreadRef }) {
  usePreviewSession(props.hostRef);
  return null;
}

/**
 * A link's tab beside the ask that opened it, read as beside its thread; for a card without one, as
 * the Inbox page's own panel reads it, where a quoted file line goes to its reply.
 */
function InboxSplitLink(props: {
  readonly open: InboxSplitOpen;
  readonly surface: RightPanelSurface;
  readonly surfaces: ReadonlyArray<RightPanelSurface>;
  readonly onClose: (surface: RightPanelSurface) => void;
  readonly onOpenInMainView: ReturnType<typeof useOpenSurfaceInMainView>;
}) {
  const gt = useGT();
  const { surface } = props;
  const { hostRef, threadRef, replyTo } = props.open;
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { environments } = useEnvironments();
  const shell = useQuietThreadShell(threadRef);
  const project = useProject(
    shell === null ? null : scopeProjectRef(shell.environmentId, shell.projectId),
  );
  const [pendingFiles, setPendingFiles] = useState(NO_PENDING_FILES);
  // Its browser tabs belong to the panel's entry, as links open them. A popped-out thread has its
  // own panel back, so what a tab here opens has to name this one.
  const poppedOut = useThreadPopout(threadRef) !== undefined;
  const ref = threadRef === null || poppedOut || surface.kind === "preview" ? hostRef : threadRef;
  const serverConfig =
    environments.find((environment) => environment.environmentId === ref.environmentId)
      ?.serverConfig ?? null;
  const store = useRightPanelStore.getState;
  if (surface.kind === "board") {
    return (
      <Suspense fallback={null}>
        <BoardRightPanelTab threadRef={ref} surface={surface} />
      </Suspense>
    );
  }
  if (surface.kind === "thread") {
    const openMain = () => props.onOpenInMainView(surface);
    return (
      <BoardSideThread
        hostRef={hostRef}
        threadId={surface.threadId}
        surface={surface}
        onClose={() => props.onClose(surface)}
        onOpenFull={openMain}
        onOpenToolDiff={(target) => {
          showToolDiffInThread(threadSurfaceRef(hostRef, surface), target);
          openMain();
        }}
      />
    );
  }
  if (threadRef === null && surface.kind === "pull-request") {
    return <BoardPullRequestTab surface={surface} hostRef={hostRef} />;
  }
  if (threadRef === null && surface.kind === "file") {
    return (
      <InboxFileTab
        hostRef={hostRef}
        surface={surface}
        keybindings={keybindings}
        composerDraftTarget={hostRef}
        onQuote={
          replyTo === null
            ? null
            : (path, selection) =>
                appendBoardReplyDraft(replyTo, inboxFileQuote(surface, path, selection))
        }
      />
    );
  }
  // For a side thread, which has returned above.
  const parentPanel: SideChatParentPanel = {
    hostRef,
    openToolDiff: noop,
    runShellCommand: noop,
  };
  return (
    <RightPanelSurfaceContent
      surface={surface}
      surfaces={props.surfaces}
      activeSurfaceId={surface.id}
      threadRef={ref}
      serverThreadRef={threadRef}
      environmentId={ref.environmentId}
      visible
      composerDraftTarget={props.open.draftTarget ?? ref}
      keybindings={keybindings}
      previewScripts={undefined}
      workspaceMutationId={null}
      workspaceRevision={null}
      getShortcutContext={boardShortcutContext}
      onSendAnnotation={() =>
        toastManager.add({
          type: "info",
          title: gt`Nothing was sent.`,
          description: gt`Open the thread to send a browser annotation.`,
        })
      }
      onCloseSurface={props.onClose}
      sideChatParentPanel={parentPanel}
      onOpenInMainView={props.onOpenInMainView}
      terminal={null}
      pullRequest={{
        capabilityKnown: serverConfig !== null,
        supported: serverConfig !== null,
        projectId: (shell?.projectId ?? null) as ProjectId | null,
        pullRequests: visibleThreadPullRequests(shell?.pullRequests ?? []),
        linkedPullRequest: shell?.linkedPullRequest ?? null,
        branchPullRequest: shell?.branchPullRequest,
        onBack: undefined,
      }}
      issuesSupported={serverConfig?.environment.capabilities.issues === true}
      files={{
        projectId: project?.id,
        projectName: project?.title ?? null,
        workspaceRoot:
          project === null
            ? undefined
            : projectScriptCwd({
                project: { cwd: project.workspaceRoot },
                worktreePath: shell?.worktreePath ?? null,
              }),
        availableEditors: serverConfig?.availableEditors ?? [],
        pendingSurfaceIds: pendingFiles,
        onOpenFile: (path, tabMode) => store().openFile(ref, path, undefined, tabMode),
        onPendingChange: (path, pending) =>
          setPendingFiles((current) => {
            const id = `file:${path}`;
            if (current.has(id) === pending) return current;
            const next = new Set(current);
            if (pending) next.add(id);
            else next.delete(id);
            return next;
          }),
      }}
    />
  );
}
