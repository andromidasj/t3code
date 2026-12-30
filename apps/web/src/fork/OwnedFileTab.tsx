import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import { isHostPath } from "@t3tools/shared/path";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useGT } from "gt-react";
import { lazy, Suspense } from "react";

import type { ReadOnlySourceQuoteSelection } from "~/components/files/ReadOnlySourcePreview";
import type { DraftId } from "~/composerDraftStore";
import { useRightPanelStore, type RightPanelSurface } from "~/rightPanelStore";
import { useQuietThreadShells } from "~/state/entities";

import { BoardItemCardsAllowed } from "./boardLinks";
import { FileOwnerContext } from "./fileOwner";

const FilePreviewPanel = lazy(() => import("~/components/files/FilePreviewPanel"));

const parentFolder = (path: string) => path.slice(0, Math.max(path.lastIndexOf("/"), 1));

/** The folder of an ask's own file, which its relative links are written from; null if relative. */
export const askFileFolder = (path: string) =>
  isHostPath(path) ? path.slice(0, path.lastIndexOf("/")) : null;

/**
 * Opens a file an ask links in the right panel of `hostRef` (its thread's, else the Inbox
 * page's), read on its desk's machine: `path` as the ask's Markdown resolved it, relative to
 * `base` (the folder its item's file is in) unless absolute. The tab keeps that machine and the
 * folder it reads from: the desk's (the folder above `base`), or the file's own outside it.
 */
export function openInboxFile(
  hostRef: ScopedThreadRef,
  environmentId: EnvironmentId,
  base: string,
  path: string,
  line: number | undefined,
) {
  const absolute = isHostPath(path) ? path : `${base}/${path.replace(/^\.\//, "")}`;
  const deskRoot = parentFolder(base);
  const root = absolute.startsWith(`${deskRoot}/`) ? deskRoot : parentFolder(absolute);
  useRightPanelStore.getState().openFile(hostRef, absolute, line, "kept", { environmentId, root });
}

/**
 * A file tab an ask opened (openInboxFile), read on its own machine whichever panel hosts it; a
 * tab saved without its machine asks for the link again. Board links in it stay links. A quote
 * goes to the composer beside it: over a thread, the open ask's own draft while one shows;
 * `onQuote` instead takes it, or none with null (on the Inbox page, the open ask's reply).
 */
export function OwnedFileTab(props: {
  hostRef: ScopedThreadRef;
  surface: Extract<RightPanelSurface, { kind: "file" }>;
  keybindings: ResolvedKeybindingsConfig;
  composerDraftTarget: ScopedThreadRef | DraftId;
  onQuote?: ((filePath: string, selection: ReadOnlySourceQuoteSelection) => void) | null;
}) {
  const gt = useGT();
  const { hostRef, surface } = props;
  const { owner } = surface;
  const threads = useQuietThreadShells();
  if (owner === undefined) {
    return (
      <p className="p-4 text-muted-foreground text-sm">
        {gt`Open the link in the ask again to show this file.`}
      </p>
    );
  }
  // Media loads through any thread on the file's machine: the panel's own, else the first listed.
  const there = threads.filter((thread) => thread.environmentId === owner.environmentId);
  const mediaThread = there.find((thread) => thread.id === hostRef.threadId) ?? there[0];
  const mediaThreadRef = mediaThread && scopeThreadRef(mediaThread.environmentId, mediaThread.id);
  const store = useRightPanelStore.getState;
  const reopen = (path: string) => (isHostPath(path) ? path : `${owner.root}/${path}`);
  return (
    <BoardItemCardsAllowed value={false}>
      <FileOwnerContext value={{ owner, mediaThreadRef }}>
        <Suspense fallback={null}>
          <FilePreviewPanel
            key={`${owner.environmentId}:${owner.root}`}
            environmentId={EnvironmentId.make(owner.environmentId)}
            cwd={owner.root}
            projectName={owner.root.split("/").at(-1) ?? owner.root}
            threadRef={hostRef}
            composerDraftTarget={props.composerDraftTarget}
            {...(props.onQuote === undefined ? {} : { onQuote: props.onQuote })}
            keybindings={props.keybindings}
            availableEditors={[]}
            openInShortcutEnabled={false}
            relativePath={surface.relativePath}
            revealLine={surface.revealLine}
            revealRequestId={surface.revealRequestId}
            onOpenFile={(path, tabMode) =>
              store().openFile(hostRef, reopen(path), undefined, tabMode, owner)
            }
            onNavigateFolder={(path) =>
              store().openFile(
                hostRef,
                path === "" ? owner.root : reopen(path),
                undefined,
                "kept",
                owner,
              )
            }
            folderTrail={surface.folderTrail}
            onPendingChange={() => {}}
            selectedFilePending={false}
            workspaceMutationId={null}
          />
        </Suspense>
      </FileOwnerContext>
    </BoardItemCardsAllowed>
  );
}
