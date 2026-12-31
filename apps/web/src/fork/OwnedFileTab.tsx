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

import { FileOwnerContext } from "./fileOwner";

const FilePreviewPanel = lazy(() => import("~/components/files/FilePreviewPanel"));

/** A file tab an artifact's link opened beside it, read on the artifact's machine. */
export function OwnedFileTab(props: {
  hostRef: ScopedThreadRef;
  surface: Extract<RightPanelSurface, { kind: "file" }>;
  keybindings: ResolvedKeybindingsConfig;
  composerDraftTarget: ScopedThreadRef | DraftId;
  onQuote: ((filePath: string, selection: ReadOnlySourceQuoteSelection) => void) | null;
}) {
  const gt = useGT();
  const { hostRef, surface } = props;
  const { owner } = surface;
  const threads = useQuietThreadShells();
  if (owner === undefined) {
    return (
      <p className="p-4 text-muted-foreground text-sm">
        {gt`Open the link in the artifact again to show this file.`}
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
    <FileOwnerContext value={{ owner, mediaThreadRef }}>
      <Suspense fallback={null}>
        <FilePreviewPanel
          key={`${owner.environmentId}:${owner.root}`}
          environmentId={EnvironmentId.make(owner.environmentId)}
          cwd={owner.root}
          projectName={owner.root.split("/").at(-1) ?? owner.root}
          threadRef={hostRef}
          composerDraftTarget={props.composerDraftTarget}
          onQuote={props.onQuote}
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
  );
}
