import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { LayoutGridIcon, XIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useEffectEvent } from "react";

import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { useRightPanelSurfaceClose } from "~/hooks/useRightPanelSurfaceClose";
import { resolveShortcutCommand } from "~/keybindings";
import {
  selectThreadRightPanelState,
  useRightPanelStore,
  type RightPanelSurface,
} from "~/rightPanelStore";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { primaryServerKeybindingsAtom } from "~/state/server";

import { OwnedFileTab } from "./OwnedFileTab";
import { panelShortcutAction } from "./panelKeys.logic";
import {
  IconAction,
  linkTabLabel,
  PagePanel,
  panelShortcutContext,
  PanelPullRequestTab,
} from "./panelTabs";

const BoardRightPanelTab = lazy(() =>
  import("./BoardRightPanelTab").then((module) => ({ default: module.BoardRightPanelTab })),
);

// The entry the Inbox page's links use too, so what either left open is there.
const PANEL_THREAD_ID = ThreadId.make("fork-board:links");
const NO_TERMINALS: ReadonlyMap<string, string> = new Map();

type LinkSurface = Extract<RightPanelSurface, { kind: "pull-request" | "file" | "board" }>;
const isLinkSurface = (surface: RightPanelSurface): surface is LinkSurface =>
  surface.kind === "pull-request" ||
  surface.kind === "file" ||
  (surface.kind === "board" && (surface.itemKey ?? null) !== null);

/** The page's own right panel entry, where a document's links open; null with nothing connected. */
export function useArtifactPanelRef(): ScopedThreadRef | null {
  const primary = useConnectedEnvironmentIds()[0];
  return primary === undefined ? null : scopeThreadRef(primary, PANEL_THREAD_ID);
}

/**
 * Beside an open artifact: the pull requests and files its document's links opened, as T3's right
 * panel shows them beside a thread, under the app's right panel keys.
 */
export function ArtifactPanel(props: { readonly hostRef: ScopedThreadRef }) {
  const gt = useGT();
  const { hostRef } = props;
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const panel = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, hostRef),
  );
  const { closeSurface } = useRightPanelSurfaceClose({
    threadRef: hostRef,
    terminalLabelsById: NO_TERMINALS,
  });
  const surfaces = panel.surfaces.filter(isLinkSurface);
  const tabIds = surfaces.map((surface) => surface.id);
  const active =
    surfaces.find((surface) => surface.id === panel.activeSurfaceId) ?? surfaces[0] ?? null;
  const shown = panel.isOpen && active !== null;
  const activate = (tabId: string) => useRightPanelStore.getState().activateSurface(hostRef, tabId);
  const closeTab = (tabId: string) => {
    const surface = surfaces.find((entry) => entry.id === tabId);
    if (surface !== undefined) closeSurface(surface);
  };

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (isCommandPaletteOpen() || event.defaultPrevented) return;
    const command = resolveShortcutCommand(event, keybindings, {
      context: { ...panelShortcutContext(), rightPanelOpen: shown },
    });
    const action = panelShortcutAction(command, {
      open: shown,
      canOpen: active !== null,
      tabIds,
      activeId: active?.id ?? null,
    });
    if (action === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    const store = useRightPanelStore.getState();
    if (action.type === "activate") activate(action.tabId);
    else if (action.type === "close" && active !== null) closeTab(active.id);
    else if (shown) store.close(hostRef);
    else store.show(hostRef);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the document's right panel keys while an artifact is open
  useEffect(() => {
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  if (!shown) return null;
  return (
    <PagePanel
      open
      label={gt`Side panel`}
      tabsLabel={gt`Side panel tabs`}
      tabs={surfaces.map((surface) => ({
        id: surface.id,
        label:
          surface.kind === "board"
            ? { title: gt`Board`, icon: <LayoutGridIcon /> }
            : linkTabLabel(surface),
        closable: true,
      }))}
      activeTabId={active.id}
      onActivate={activate}
      onClose={closeTab}
      actions={
        <IconAction
          label={gt`Close panel`}
          onClick={() => useRightPanelStore.getState().close(hostRef)}
        >
          <XIcon />
        </IconAction>
      }
    >
      {active.kind === "pull-request" ? (
        <PanelPullRequestTab surface={active} hostRef={hostRef} />
      ) : active.kind === "file" ? (
        <OwnedFileTab
          hostRef={hostRef}
          surface={active}
          keybindings={keybindings}
          composerDraftTarget={hostRef}
          onQuote={null}
        />
      ) : (
        <Suspense fallback={null}>
          <BoardRightPanelTab threadRef={hostRef} surface={active} />
        </Suspense>
      )}
    </PagePanel>
  );
}
