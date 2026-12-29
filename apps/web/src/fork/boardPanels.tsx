import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  FileTextIcon,
  LayoutGridIcon,
  MessageSquareIcon,
  PlugIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useRightPanelSurfaceClose } from "~/hooks/useRightPanelSurfaceClose";
import { useGT } from "gt-react";
import { lazy, Suspense, type MouseEvent, type ReactNode } from "react";

import { loadPullRequestDetailPanel } from "~/components/chat/rightPanelSurfacePreload";
import SideThreadPane from "~/components/chat/SideThreadPane";
import { PreviewPanelShell } from "~/components/preview/PreviewPanelShell";
import { PullRequestDetailGhost } from "~/components/pullRequest/PullRequestGhosts";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { PullRequestMarkdownPanelContext } from "~/components/pullRequest/PullRequestMarkdown";
import { Button } from "~/components/ui/button";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { PanelTabCloseButton } from "~/components/ui/panel-tab-close-button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { isElectron } from "~/env";
import { trackRequiredChunkLoad } from "~/lib/chunkReloadGuard";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { useDiffPanelStore, type ToolCallDiffTarget } from "~/diffPanelStore";
import type { SideChatParentPanel } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "~/workspaceTitlebar";
import {
  hostRightPanel,
  selectThreadRightPanelState,
  useRightPanelStore,
  type RightPanelSurface,
} from "~/rightPanelStore";

import {
  BOARD_DETAILS_TAB,
  boardBaseTabs,
  boardPanelHostThreadId,
  resolveBoardActiveTab,
  type BoardPanelSelection,
} from "./boardPanel.logic";
import type { BoardDataHandle } from "./boardData";
import { chooseBoardTab, useBoardPanelStore } from "./boardPanelStore";

// Lazy as beside a thread (RightPanelSurfaceContent): it is a tenth of the app's startup code.
const PullRequestDetailPanel = lazy(() => trackRequiredChunkLoad(loadPullRequestDetailPanel));

export type BoardPullRequestSurface = Extract<RightPanelSurface, { kind: "pull-request" }>;

export function boardShortcutContext() {
  return {
    terminalFocus: isTerminalFocused(),
    terminalOpen: false,
    previewFocus: false,
    previewOpen: false,
    modelPickerOpen: false,
    isWeb: !isElectron,
    isDesktop: isElectron,
  };
}

export function IconAction(props: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
  /** Sized and bordered as a page toolbar's buttons. */
  outlined?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={props.outlined ? "outline" : "ghost"}
            size={props.outlined ? "icon" : "icon-xs"}
            aria-label={props.label}
            disabled={props.disabled}
            onClick={(event: MouseEvent) => {
              event.stopPropagation();
              props.onClick();
            }}
          />
        }
      >
        {props.children}
      </TooltipTrigger>
      <TooltipPopup side="bottom">{props.label}</TooltipPopup>
    </Tooltip>
  );
}

// Side panes and pull request tabs need a stable ref per selection; a new object each render
// would re-host the side chat on every render.
const hostRefs = new Map<string, ScopedThreadRef>();

/** The right panel store entry that holds a selection's pull request tabs and hosts its chats. */
export function boardPanelHostRef(
  environmentId: string,
  selection: BoardPanelSelection,
): ScopedThreadRef {
  const ref = scopeThreadRef(
    EnvironmentId.make(environmentId),
    ThreadId.make(boardPanelHostThreadId(selection)),
  );
  const key = scopedThreadKey(ref);
  const cached = hostRefs.get(key);
  if (cached !== undefined) return cached;
  hostRefs.set(key, ref);
  return ref;
}

// Board items and files open here only from the Inbox page's asks (InboxRightPanel).
const BOARD_SURFACE_KINDS = ["pull-request", "thread", "board", "file"] as const;
type BoardSurface = Extract<RightPanelSurface, { kind: (typeof BOARD_SURFACE_KINDS)[number] }>;
const isBoardPanelSurface = (surface: RightPanelSurface): surface is BoardSurface =>
  (BOARD_SURFACE_KINDS as ReadonlyArray<string>).includes(surface.kind) &&
  // Only an item: the Inbox has no Board list (withoutBoardTab), whatever a saved panel held.
  (surface.kind !== "board" || (surface.itemKey ?? null) !== null);
export interface BoardPanelModel {
  readonly selection: BoardPanelSelection;
  readonly hostRef: ScopedThreadRef | null;
  readonly tabIds: ReadonlyArray<string>;
  readonly surfaces: ReadonlyArray<BoardSurface>;
  readonly activeTabId: string | null;
  /** Shows a tab and remembers the pick for this selection. */
  readonly activate: (tabId: string) => void;
  readonly closeTab: (surfaceId: string) => void;
}

/** The selection's own tabs come first, followed by its side chats and pull requests. */
export function useBoardPanelModel(
  selection: BoardPanelSelection,
  hostRef: ScopedThreadRef | null,
  hasDeskThread: boolean,
): BoardPanelModel {
  const panelState = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, hostRef),
  );
  const revision = useRightPanelStore((state) =>
    hostRef === null ? 0 : (state.userActionRevisionByThreadKey[scopedThreadKey(hostRef)] ?? 0),
  );
  const choice = useBoardPanelStore((state) => state.choices[boardPanelHostThreadId(selection)]);
  const { closeSurface } = useRightPanelSurfaceClose({
    threadRef: hostRef,
    terminalLabelsById: new Map(),
  });
  const surfaces = panelState.surfaces.filter(isBoardPanelSurface);
  const baseTabs = boardBaseTabs(selection, hasDeskThread);
  const tabIds = [...baseTabs, ...surfaces.map((surface) => surface.id)];
  const activeTabId = resolveBoardActiveTab({
    tabIds,
    choice,
    storeActiveId: panelState.activeSurfaceId,
    storeRevision: revision,
  });
  const currentRevision = () =>
    hostRef === null
      ? 0
      : (useRightPanelStore.getState().userActionRevisionByThreadKey[scopedThreadKey(hostRef)] ??
        0);
  const activate = (tabId: string) => {
    if (hostRef !== null && !baseTabs.includes(tabId)) {
      useRightPanelStore.getState().activateSurface(hostRef, tabId);
    }
    chooseBoardTab(selection, { tabId, revision: currentRevision() });
  };
  const closeTab = (surfaceId: string) => {
    if (hostRef === null) return;
    const surface = surfaces.find((tab) => tab.id === surfaceId);
    if (!surface) return;
    closeSurface(surface);
    // Closing a background tab keeps the one in view, as browser tabs do.
    if (activeTabId !== null && activeTabId !== surfaceId) {
      chooseBoardTab(selection, { tabId: activeTabId, revision: currentRevision() });
    }
  };
  return { selection, hostRef, tabIds, surfaces, activeTabId, activate, closeTab };
}

export interface BoardTabLabel {
  readonly title: string;
  readonly tooltip?: string;
  readonly icon: ReactNode;
}

/**
 * The Board's right panel, drawn like T3's own: a tab strip in the title bar row, then the
 * active tab. `labels` and `renderTab` cover the selection's own tabs; pull request tabs render
 * T3's pull request panel.
 */
export function BoardRightPanel(props: {
  model: BoardPanelModel;
  open: boolean;
  labels: Readonly<Record<string, BoardTabLabel>>;
  actions: ReactNode;
  /** It has the whole row, its page covered. */
  maximized?: boolean;
  renderTab: (tabId: string) => ReactNode;
}) {
  const gt = useGT();
  const { model } = props;
  const activeSurface = model.surfaces.find((surface) => surface.id === model.activeTabId) ?? null;
  const tabLabel = (tabId: string): BoardTabLabel => {
    const own = props.labels[tabId];
    if (own !== undefined) return own;
    const surface = model.surfaces.find((entry) => entry.id === tabId);
    if (surface?.kind === "thread") return { title: gt`Side chat`, icon: <MessageSquareIcon /> };
    if (surface?.kind === "board") return { title: gt`Board`, icon: <LayoutGridIcon /> };
    if (surface?.kind === "file") {
      const name = surface.relativePath.split("/").at(-1) || surface.relativePath;
      return { title: name, tooltip: surface.relativePath, icon: <FileTextIcon /> };
    }
    return {
      title: surface === undefined ? tabId : `#${surface.number}`,
      ...(surface === undefined ? {} : { tooltip: `${surface.repository}#${surface.number}` }),
      icon: <PullRequestGlyph.pullRequest />,
    };
  };
  return (
    <PreviewPanelShell
      mode="inline"
      open={props.open}
      maximized={props.maximized ?? false}
      workspaceArea
      workspaceLabel={gt`Board panel`}
      widthStorageKey="t3code:fork:board-panel-width"
      defaultWidth={typeof window === "undefined" ? 640 : Math.floor(window.innerWidth / 2)}
    >
      <div
        className={cn(
          "flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1 pr-2 pl-2",
          isElectron && "drag-region",
          props.maximized && COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
        )}
        data-right-panel-tabbar
      >
        <div
          role="tablist"
          aria-label={gt`Board panel tabs`}
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
        >
          {model.tabIds.map((tabId) => {
            const label = tabLabel(tabId);
            const closable = !(tabId in props.labels);
            return (
              <BoardPanelTab
                key={tabId}
                label={label}
                active={tabId === model.activeTabId}
                onActivate={() => model.activate(tabId)}
                onClose={closable ? () => model.closeTab(tabId) : null}
              />
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
          {props.actions}
        </div>
      </div>
      {/* A column, so a file tab, itself a flex item, stops at the panel's height and scrolls. */}
      <div className="flex min-h-0 flex-1 flex-col">
        {model.selection.kind === "item" && (
          <div
            className="h-full"
            key={model.selection.key}
            hidden={model.activeTabId !== BOARD_DETAILS_TAB}
          >
            {props.renderTab(BOARD_DETAILS_TAB)}
          </div>
        )}
        {activeSurface?.kind === "pull-request" && model.hostRef !== null ? (
          <BoardPullRequestTab surface={activeSurface} hostRef={model.hostRef} />
        ) : model.activeTabId === null || model.activeTabId === BOARD_DETAILS_TAB ? null : (
          props.renderTab(model.activeTabId)
        )}
      </div>
    </PreviewPanelShell>
  );
}

function BoardPanelTab(props: {
  label: BoardTabLabel;
  active: boolean;
  onActivate: () => void;
  onClose: (() => void) | null;
}) {
  const gt = useGT();
  const { label, onClose } = props;
  return (
    <div
      data-active-tab={props.active}
      onAuxClick={(event) => {
        if (event.button !== 1 || onClose === null) return;
        event.preventDefault();
        onClose();
      }}
      className={cn(
        "group/tab flex h-6 max-w-44 shrink-0 cursor-pointer items-center gap-0.5 rounded-md pr-2 pl-1.5 text-xs [-webkit-app-region:no-drag]",
        props.active
          ? "bg-accent text-foreground"
          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
      )}
    >
      {onClose === null ? (
        <span className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-3">
          {label.icon}
        </span>
      ) : (
        <PanelTabCloseButton label={gt`Close ${{ title: label.title }}`} onClick={onClose}>
          <span className="flex items-center justify-center [&_svg]:size-3">{label.icon}</span>
        </PanelTabCloseButton>
      )}
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              role="tab"
              aria-selected={props.active}
              className="flex min-w-0 cursor-pointer items-center outline-none"
              onClick={props.onActivate}
            />
          }
        >
          <span className="truncate">{label.title}</span>
        </TooltipTrigger>
        <TooltipPopup>{label.tooltip ?? label.title}</TooltipPopup>
      </Tooltip>
    </div>
  );
}

export function BoardPullRequestTab(props: {
  surface: BoardPullRequestSurface;
  hostRef: ScopedThreadRef;
}) {
  const { surface, hostRef } = props;
  const environmentId =
    surface.environmentId === undefined
      ? hostRef.environmentId
      : EnvironmentId.make(surface.environmentId);
  return (
    <PullRequestMarkdownPanelContext value={hostRef}>
      <Suspense fallback={<PullRequestDetailGhost number={surface.number} />}>
        <PullRequestDetailPanel
          key={`${environmentId}:${surface.id}`}
          getShortcutContext={boardShortcutContext}
          shortcutsEnabled
          environmentId={environmentId}
          reference={{
            projectId: surface.projectId as ProjectId,
            repository: surface.repository,
            number: surface.number,
            ...(surface.host === undefined ? {} : { host: surface.host }),
          }}
          initialTab={surface.detailTab ?? "summary"}
          revealUrl={surface.revealUrl}
          onRevealSettled={(revealUrl) =>
            useRightPanelStore.getState().settlePullRequestReveal(hostRef, surface.id, revealUrl)
          }
          onTabChange={(tab) =>
            useRightPanelStore.getState().setPullRequestDetailTab(hostRef, surface.id, tab)
          }
          onSelectPullRequest={(reference) =>
            useRightPanelStore.getState().openPullRequest(hostRef, {
              environmentId,
              projectId: reference.projectId,
              repository: reference.repository,
              number: reference.number,
              ...(reference.host === undefined ? {} : { host: reference.host }),
            })
          }
        />
      </Suspense>
    </PullRequestMarkdownPanelContext>
  );
}

/** Puts a tool's diff in front in its thread's own panel, past a panel standing in for it. */
export function showToolDiffInThread(threadRef: ScopedThreadRef, target: ToolCallDiffTarget) {
  const release = hostRightPanel(threadRef, threadRef);
  useDiffPanelStore.getState().selectToolCall(threadRef, target);
  useRightPanelStore.getState().open(threadRef, "diff");
  release();
}

/** A thread drawn by the same pane side chats use, hosted by the Board's panel. */
export function BoardSideThread(props: {
  hostRef: ScopedThreadRef;
  threadId: string;
  surface?: Extract<RightPanelSurface, { kind: "thread" }>;
  onClose: () => void;
  onOpenFull: () => void;
  onOpenToolDiff?: (target: ToolCallDiffTarget) => void;
}) {
  const { hostRef } = props;
  // The Board has no diff panel or terminal, so those open the thread full screen.
  const parentPanel: SideChatParentPanel = {
    hostRef,
    openToolDiff: props.onOpenToolDiff ?? props.onOpenFull,
    runShellCommand: props.onOpenFull,
  };
  const threadId = ThreadId.make(props.threadId);
  return (
    <SideThreadPane
      key={`${hostRef.environmentId}/${threadId}`}
      parentRef={hostRef}
      addToOwner
      surface={props.surface ?? { id: `thread:${threadId}`, kind: "thread", threadId }}
      parentPanel={parentPanel}
      onClose={props.onClose}
    />
  );
}

/**
 * The bot board's refresh, with a warning while it fails to load and a way to set one up, for the
 * Board tab and the Inbox.
 */
export function BoardRefreshStatus(props: {
  board: BoardDataHandle;
  onConnect: () => void;
  outlined?: boolean;
}) {
  const gt = useGT();
  const { board, outlined = false } = props;
  if (board.source === null) {
    return (
      <IconAction label={gt`Connect Board`} outlined={outlined} onClick={props.onConnect}>
        <PlugIcon />
      </IconAction>
    );
  }
  let warning: ReactNode = null;
  if (board.error !== null) {
    warning = (
      <Tooltip>
        <TooltipTrigger render={<span className="flex size-6 items-center justify-center" />}>
          <TriangleAlertIcon aria-label={gt`Board unavailable`} className="size-3.5 text-warning" />
        </TooltipTrigger>
        <TooltipPopup side="bottom" className="max-w-80 whitespace-pre-wrap break-all">
          {board.error}
        </TooltipPopup>
      </Tooltip>
    );
  }
  return (
    <>
      {warning}
      <IconAction label={gt`Refresh bot board`} outlined={outlined} onClick={board.refresh}>
        <RefreshIcon size={outlined ? "md" : "sm"} refreshing={board.loading} />
      </IconAction>
    </>
  );
}
