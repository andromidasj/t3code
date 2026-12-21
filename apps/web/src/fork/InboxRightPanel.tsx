import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useEffectEvent } from "react";

import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { resolveShortcutCommand } from "~/keybindings";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { primaryServerKeybindingsAtom } from "~/state/server";

import { boardPanelShortcutAction, type BoardPanelSelection } from "./boardPanel.logic";
import {
  BoardRightPanel,
  boardPanelHostRef,
  boardShortcutContext,
  IconAction,
  useBoardPanelModel,
} from "./boardPanels";
import { InboxFileTab } from "./InboxFileTab";

// Lazy as beside a thread (RightPanelSurfaceContent), so asks' links don't load the Board tab.
const BoardRightPanelTab = lazy(() =>
  import("./BoardRightPanelTab").then((module) => ({ default: module.BoardRightPanelTab })),
);

const INBOX_LINKS: BoardPanelSelection = { kind: "links" };

/**
 * The Inbox page's right panel entry, for what its list and asks without a thread open beside
 * them: the Board's own entry for links outside a thread. Null with no environment connected.
 */
export function useInboxPanelRef(): ScopedThreadRef | null {
  const primary = useConnectedEnvironmentIds()[0];
  return primary === undefined ? null : boardPanelHostRef(primary, INBOX_LINKS);
}

/**
 * Beside the Inbox page's list or an ask without a thread: the pull requests, Board items and
 * files its links opened, as T3's right panel shows them beside a thread. The app's right panel
 * keys work on it, and it stays open from ask to ask until closed.
 */
export function InboxRightPanel(props: { hostRef: ScopedThreadRef }) {
  const gt = useGT();
  const { hostRef } = props;
  const model = useBoardPanelModel(INBOX_LINKS, hostRef, false);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const open = useRightPanelStore(
    (state) => selectThreadRightPanelState(state.byThreadKey, hostRef).isOpen,
  );
  const shown = open && model.tabIds.length > 0;

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (isCommandPaletteOpen() || event.defaultPrevented) return;
    const command = resolveShortcutCommand(event, keybindings, {
      context: { ...boardShortcutContext(), rightPanelOpen: shown },
    });
    const action = boardPanelShortcutAction(command, {
      open: shown,
      canOpen: model.tabIds.length > 0,
      tabIds: model.tabIds,
      activeId: model.activeTabId,
    });
    if (action === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    const store = useRightPanelStore.getState();
    if (action.type === "toggle") {
      if (shown) store.close(hostRef);
      else store.show(hostRef);
    } else if (action.type === "activate") model.activate(action.tabId);
    else if (model.activeTabId !== null) model.closeTab(model.activeTabId);
    else store.close(hostRef);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the document's right panel keys while the Inbox page is shown
  useEffect(() => {
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  if (!shown) return null;
  return (
    <BoardRightPanel
      model={model}
      open
      labels={{}}
      actions={
        <IconAction
          label={gt`Close panel`}
          onClick={() => useRightPanelStore.getState().close(hostRef)}
        >
          <XIcon />
        </IconAction>
      }
      renderTab={(tabId) => {
        const surface = model.surfaces.find((entry) => entry.id === tabId);
        if (surface?.kind === "board") {
          return (
            <Suspense fallback={null}>
              <BoardRightPanelTab threadRef={hostRef} surface={surface} />
            </Suspense>
          );
        }
        if (surface?.kind === "file") {
          return <InboxFileTab hostRef={hostRef} surface={surface} keybindings={keybindings} />;
        }
        return null;
      }}
    />
  );
}
