import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useEffectEvent, useRef, type MouseEvent } from "react";

import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { RightPanelMaximizeControl } from "~/components/chat/PanelLayoutControls";
import { resolveShortcutCommand, shortcutLabelForCommand } from "~/keybindings";
import {
  selectThreadRightPanelState,
  useRightPanelStore,
  type RightPanelSurface,
} from "~/rightPanelStore";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { primaryServerKeybindingsAtom } from "~/state/server";

import { buildFileReviewComment } from "~/reviewCommentContext";

import { appendBoardReplyDraft } from "./BoardItemAnswer";
import { boardPanelShortcutAction, type BoardPanelSelection } from "./boardPanel.logic";
import {
  BoardRightPanel,
  boardPanelHostRef,
  boardShortcutContext,
  IconAction,
  useBoardPanelModel,
} from "./boardPanels";
import { InboxFileTab } from "./InboxFileTab";
import type { ReadOnlySourceQuoteSelection } from "~/components/files/ReadOnlySourcePreview";
import { useInboxUiStore } from "./inboxUiStore";
import { useActiveSpaceViewKey, useInboxSplit } from "./inboxView";

// Lazy as beside a thread (RightPanelSurfaceContent), so asks' links don't load the Board tab.
const BoardRightPanelTab = lazy(() =>
  import("./BoardRightPanelTab").then((module) => ({ default: module.BoardRightPanelTab })),
);

const INBOX_LINKS: BoardPanelSelection = { kind: "links" };

/** What an ask's links open beside it: a pull request, a file from its desk, a Board item. */
const isAskLinkSurface = (surface: RightPanelSurface | undefined) =>
  surface?.kind === "pull-request" ||
  (surface?.kind === "file" && surface.owner !== undefined) ||
  (surface?.kind === "board" && (surface.itemKey ?? null) !== null);

function reopenAskLink(
  hostRef: ScopedThreadRef,
  from: ScopedThreadRef,
  surface: RightPanelSurface,
) {
  const store = useRightPanelStore.getState();
  if (surface.kind === "pull-request") {
    const { id: _id, kind: _kind, revealUrl: _revealUrl, environmentId, ...target } = surface;
    // A panel reads a pull request without its own machine on the panel's machine, as links open it.
    const owner = environmentId ?? from.environmentId;
    store.openPullRequest(hostRef, {
      ...target,
      ...(owner === hostRef.environmentId ? {} : { environmentId: owner }),
    });
  } else if (surface.kind === "file") {
    store.openFile(hostRef, surface.relativePath, undefined, "kept", surface.owner);
  } else if (surface.kind === "board") {
    store.openBoard(hostRef, {
      itemKey: surface.itemKey ?? null,
      itemDone: surface.itemDone === true,
      scope: null,
    });
  }
}

const activeSurface = (hostRef: ScopedThreadRef) => {
  const panel = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, hostRef);
  return panel.isOpen
    ? panel.surfaces.find((surface) => surface.id === panel.activeSurfaceId)
    : undefined;
};

/**
 * In the Full layout, a link an ask opens in `hostRef`'s right panel (its thread's, else the Inbox
 * page's) comes along to the next ask in the Space until it is closed; in Split it stays put. Only
 * that link moves, not the thread's own tabs: the returned handlers go on the ask's text, so only a
 * tab its link click opens is remembered.
 */
export function useInboxPanelLink(hostRef: ScopedThreadRef | null) {
  const hostKey = hostRef === null ? null : scopedThreadKey(hostRef);
  const spaceId = useActiveSpaceViewKey();
  const split = useInboxSplit();
  const linkClicked = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the right panel store, where an ask's links open (a pull request's after a lookup), and brings the open one to this ask's panel
  useEffect(() => {
    if (split) {
      useInboxUiStore.setState({ panelLink: null });
      return;
    }
    const host = hostKey === null ? null : parseScopedThreadKey(hostKey);
    if (host === null) return;
    const link = useInboxUiStore.getState().panelLink;
    if (link !== null && link.spaceId === spaceId && scopedThreadKey(link.hostRef) !== hostKey) {
      const from = selectThreadRightPanelState(
        useRightPanelStore.getState().byThreadKey,
        link.hostRef,
      );
      const surface = from.isOpen
        ? from.surfaces.find((entry) => entry.id === link.surfaceId)
        : undefined;
      if (surface !== undefined) reopenAskLink(host, link.hostRef, surface);
      // The id it has here, which a pull request from another machine qualifies.
      const reopened = surface === undefined ? undefined : activeSurface(host);
      useInboxUiStore.setState({
        panelLink:
          reopened === undefined ? null : { spaceId, hostRef: host, surfaceId: reopened.id },
      });
    }
    let shown = activeSurface(host)?.id ?? null;
    return useRightPanelStore.subscribe(() => {
      const { surfaces } = selectThreadRightPanelState(
        useRightPanelStore.getState().byThreadKey,
        host,
      );
      const kept = useInboxUiStore.getState().panelLink;
      if (
        kept !== null &&
        scopedThreadKey(kept.hostRef) === hostKey &&
        !surfaces.some((entry) => entry.id === kept.surfaceId)
      ) {
        useInboxUiStore.setState({ panelLink: null });
      }
      const active = activeSurface(host);
      if ((active?.id ?? null) === shown) return;
      // A tab the panel shows because the one before it closed is none of the ask's.
      const fallback = shown !== null && !surfaces.some((entry) => entry.id === shown);
      shown = active?.id ?? null;
      const opened = linkClicked.current && !fallback;
      linkClicked.current = false;
      if (opened && active !== undefined && isAskLinkSurface(active)) {
        useInboxUiStore.setState({ panelLink: { spaceId, hostRef: host, surfaceId: active.id } });
      }
    });
  }, [hostKey, spaceId, split]);
  return {
    onClickCapture: (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest("a") !== null) {
        linkClicked.current = true;
      }
    },
    // Back up here, a tab the click opened is remembered (one waiting on a lookup stops the click),
    // so a later tab isn't taken for it.
    onClick: () => {
      linkClicked.current = false;
    },
  };
}

/**
 * The Inbox page's right panel entry, for what its list and asks without a thread open beside
 * them: the Board's own entry for links outside a thread. Null with no environment connected.
 */
export function useInboxPanelRef(): ScopedThreadRef | null {
  const primary = useConnectedEnvironmentIds()[0];
  return primary === undefined ? null : boardPanelHostRef(primary, INBOX_LINKS);
}

/**
 * A selection quoted from an ask's file tab as one line of its reply: its lines, then where they
 * are, by its path in the folder the tab reads from.
 */
export function inboxFileQuote(
  surface: Extract<RightPanelSurface, { kind: "file" }>,
  filePath: string,
  selection: ReadOnlySourceQuoteSelection,
) {
  const root = surface.owner?.root;
  const path =
    root !== undefined && filePath.startsWith(`${root}/`)
      ? filePath.slice(root.length + 1)
      : filePath;
  const { diff, rangeLabel } = buildFileReviewComment({
    id: "",
    text: "",
    filePath: path,
    ...selection,
  });
  const lines = diff
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return `"${lines.join(" ")}" (${path} ${rangeLabel})`;
}

/**
 * Beside the Inbox page's list or an ask without a thread: the pull requests, Board items and
 * files its links opened, as T3's right panel shows them beside a thread. The app's right panel
 * keys work on it, and it stays open from ask to ask until closed. A file's quote goes to the
 * reply of the ask shown (`replyTo`), and with none there's no quoting.
 */
export function InboxRightPanel(props: {
  hostRef: ScopedThreadRef;
  replyTo: string | null;
  /** On a page that can give it the whole row. */
  maximize?: { readonly maximized: boolean; readonly onToggle: () => void };
}) {
  const gt = useGT();
  const { hostRef, replyTo, maximize } = props;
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
    if (command === "rightPanel.toggleMaximized") {
      if (maximize === undefined || !shown) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) maximize.onToggle();
      return;
    }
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
      maximized={maximize?.maximized ?? false}
      actions={
        <>
          {maximize === undefined ? null : (
            <RightPanelMaximizeControl
              maximized={maximize.maximized}
              onToggle={maximize.onToggle}
              shortcutLabel={shortcutLabelForCommand(keybindings, "rightPanel.toggleMaximized")}
            />
          )}
          <IconAction
            label={gt`Close panel`}
            onClick={() => useRightPanelStore.getState().close(hostRef)}
          >
            <XIcon />
          </IconAction>
        </>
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
        return null;
      }}
    />
  );
}
