import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ResolvedKeybindingsConfig, ScopedThreadRef } from "@t3tools/contracts";
import { isHostPath } from "@t3tools/shared/path";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useEffectEvent } from "react";

import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { resolveShortcutCommand } from "~/keybindings";
import {
  selectThreadRightPanelState,
  useRightPanelStore,
  type RightPanelSurface,
} from "~/rightPanelStore";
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

const FilePreviewPanel = lazy(() => import("~/components/files/FilePreviewPanel"));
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

/** Where a desk's files are read: its folder, on its own machine. */
export interface InboxFilePlace {
  readonly environmentId: EnvironmentId;
  readonly root: string;
}

// The panel's entry lives on the primary environment and its file tabs keep only a path, so each
// desk folder a link opened from remembers its machine for the session.
const filePlaces: InboxFilePlace[] = [];

const parentFolder = (path: string) => path.slice(0, Math.max(path.lastIndexOf("/"), 1));

function filePlaceFor(path: string, fallback: EnvironmentId): InboxFilePlace {
  const found = filePlaces
    .filter((place) => path.startsWith(`${place.root}/`))
    .toSorted((a, b) => b.root.length - a.root.length)[0];
  if (found !== undefined) return found;
  if (!isHostPath(path)) return filePlaces.at(-1) ?? { environmentId: fallback, root: "/" };
  return { environmentId: fallback, root: parentFolder(path) };
}

/**
 * Opens a file an ask links beside it, in the Inbox page's panel: `path` as the ask's Markdown
 * resolved it, relative to `base` (the folder its item's file is in) unless absolute.
 */
export function openInboxFile(
  hostRef: ScopedThreadRef,
  place: InboxFilePlace & { readonly base: string },
  path: string,
  line: number | undefined,
) {
  const absolute = isHostPath(path) ? path : `${place.base}/${path.replace(/^\.\//, "")}`;
  const known = filePlaces.findIndex((entry) => entry.root === place.root);
  if (known >= 0) filePlaces.splice(known, 1);
  filePlaces.push({ environmentId: place.environmentId, root: place.root });
  useRightPanelStore.getState().openFile(hostRef, absolute, line);
}

type FileSurface = Extract<RightPanelSurface, { kind: "file" }>;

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

/** A file an ask linked, read from its desk's folder on the desk's machine. */
function InboxFileTab(props: {
  hostRef: ScopedThreadRef;
  surface: FileSurface;
  keybindings: ResolvedKeybindingsConfig;
}) {
  const { hostRef, surface } = props;
  const place = filePlaceFor(surface.relativePath, hostRef.environmentId);
  const store = useRightPanelStore.getState;
  return (
    <Suspense fallback={null}>
      <FilePreviewPanel
        key={`${place.environmentId}:${place.root}`}
        environmentId={place.environmentId}
        cwd={place.root}
        projectName={place.root.split("/").at(-1) ?? place.root}
        threadRef={hostRef}
        composerDraftTarget={hostRef}
        keybindings={props.keybindings}
        availableEditors={[]}
        openInShortcutEnabled={false}
        relativePath={surface.relativePath}
        revealLine={surface.revealLine}
        revealRequestId={surface.revealRequestId}
        onOpenFile={(path, tabMode) =>
          store().openFile(
            hostRef,
            isHostPath(path) ? path : `${place.root}/${path}`,
            undefined,
            tabMode,
          )
        }
        onNavigateFolder={(path, folderTrail, keepSource) =>
          store().navigateFolder(hostRef, surface.id, path, folderTrail, keepSource)
        }
        folderTrail={surface.folderTrail}
        onPendingChange={() => {}}
        selectedFilePending={false}
        workspaceMutationId={null}
      />
    </Suspense>
  );
}
