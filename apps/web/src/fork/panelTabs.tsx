import { EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { FileTextIcon } from "lucide-react";
import { lazy, Suspense, type MouseEvent, type ReactNode } from "react";

import { loadPullRequestDetailPanel } from "~/components/chat/rightPanelSurfacePreload";
import { PreviewPanelShell } from "~/components/preview/PreviewPanelShell";
import { PullRequestDetailGhost } from "~/components/pullRequest/PullRequestGhosts";
import { PullRequestMarkdownPanelContext } from "~/components/pullRequest/PullRequestMarkdown";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { Button } from "~/components/ui/button";
import { PanelTabCloseButton } from "~/components/ui/panel-tab-close-button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { isElectron } from "~/env";
import { trackRequiredChunkLoad } from "~/lib/chunkReloadGuard";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { cn } from "~/lib/utils";
import { useRightPanelStore, type RightPanelSurface } from "~/rightPanelStore";

// Lazy as beside a thread (RightPanelSurfaceContent): it is a tenth of the app's startup code.
const PullRequestDetailPanel = lazy(() => trackRequiredChunkLoad(loadPullRequestDetailPanel));

export type PanelPullRequestSurface = Extract<RightPanelSurface, { kind: "pull-request" }>;

export function panelShortcutContext() {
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
  "data-acts"?: boolean;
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
            data-acts={props["data-acts"]}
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

export interface PanelTabLabel {
  readonly title: string;
  readonly tooltip?: string;
  readonly icon: ReactNode;
}

/** A tab of a page's own right panel, drawn like T3's. */
export function PanelTab(props: {
  label: PanelTabLabel;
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

/** The tab of a pull request or a file a link opened. */
export function linkTabLabel(
  surface: Extract<RightPanelSurface, { kind: "pull-request" | "file" }>,
): PanelTabLabel {
  if (surface.kind === "file") {
    const name = surface.relativePath.split("/").at(-1) || surface.relativePath;
    return { title: name, tooltip: surface.relativePath, icon: <FileTextIcon /> };
  }
  return {
    title: `#${surface.number}`,
    tooltip: `${surface.repository}#${surface.number}`,
    icon: <PullRequestGlyph.pullRequest />,
  };
}

/** A page's own right panel, drawn like T3's: a tab strip in the title bar row over its content. */
export function PagePanel(props: {
  open: boolean;
  label: string;
  tabsLabel: string;
  tabs: ReadonlyArray<{ readonly id: string; label: PanelTabLabel; readonly closable: boolean }>;
  activeTabId: string | null;
  onActivate: (tabId: string) => void;
  onClose: (tabId: string) => void;
  actions: ReactNode;
  children: ReactNode;
}) {
  return (
    <PreviewPanelShell
      mode="inline"
      open={props.open}
      workspaceArea
      workspaceLabel={props.label}
      widthStorageKey="t3code:fork:board-panel-width"
      defaultWidth={typeof window === "undefined" ? 640 : Math.floor(window.innerWidth / 2)}
    >
      <div
        className={cn(
          "flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1 pr-2 pl-2",
          isElectron && "drag-region",
        )}
        data-right-panel-tabbar
      >
        <div
          role="tablist"
          aria-label={props.tabsLabel}
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
        >
          {props.tabs.map((tab) => (
            <PanelTab
              key={tab.id}
              label={tab.label}
              active={tab.id === props.activeTabId}
              onActivate={() => props.onActivate(tab.id)}
              onClose={tab.closable ? () => props.onClose(tab.id) : null}
            />
          ))}
        </div>
        <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
          {props.actions}
        </div>
      </div>
      <div className="min-h-0 flex-1">{props.children}</div>
    </PreviewPanelShell>
  );
}

export function PanelPullRequestTab(props: {
  surface: PanelPullRequestSurface;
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
          getShortcutContext={panelShortcutContext}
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
