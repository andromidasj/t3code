import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { isHostPath } from "@t3tools/shared/path";
import { Suspense } from "react";

import { FileLinkOpenerContext } from "~/components/files/fileLinkOpener";
import { Dialog, DialogPopup, DialogTitle } from "~/components/ui/dialog";
import { lazyPanel } from "~/lib/lazyPanel";
import { nextFileRevealRequestId } from "~/rightPanelStore";
import { primaryServerKeybindingsAtom } from "~/state/server";

const FilePreviewPanel = lazyPanel(() => import("~/components/files/FilePreviewPanel"));

export interface WorkflowFile {
  /** Whole, or in the thread's folder. */
  readonly path: string;
  readonly line: number | undefined;
  readonly revealRequestId: number;
}

const nameOf = (path: string) => path.split(/[\\/]/u).findLast((part) => part !== "") ?? path;

/** The folder a file is read in: the thread's when it is in there, else its own. */
export function workflowFileRoot(path: string, folder: string | undefined): string | null {
  if (!isHostPath(path)) return folder ?? null;
  if (
    folder !== undefined &&
    /^[\\/]/u.test(path.startsWith(folder) ? path.slice(folder.length) : "")
  )
    return folder;
  return path.replace(/(?<=[\\/])[^\\/]*[\\/]?$/u, "");
}

/**
 * A file a workflow's text links to, over the page: Workflows has no side panel to show it in.
 * What it links to opens in its place.
 */
export function WorkflowFileDialog(props: {
  /** Names the machine the file is on; its thread need not be there. */
  readonly threadRef: ScopedThreadRef;
  readonly folder: string | undefined;
  readonly file: WorkflowFile | null;
  readonly onChange: (file: WorkflowFile | null) => void;
}) {
  const { file, folder, onChange, threadRef } = props;
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const root = file === null ? null : workflowFileRoot(file.path, folder);
  const open = (path: string, line?: number) =>
    onChange({
      path: isHostPath(path) || root === null ? path : `${root.replace(/[\\/]$/u, "")}/${path}`,
      line,
      revealRequestId: nextFileRevealRequestId(),
    });
  return (
    <Dialog open={file !== null && root !== null} onOpenChange={(next) => next || onChange(null)}>
      <DialogPopup
        className="h-[min(85dvh,56rem)] max-w-5xl overflow-hidden"
        closeButtonSize="icon-xs"
      >
        {file === null || root === null ? null : (
          <>
            <DialogTitle className="sr-only" dir="ltr">
              {file.path}
            </DialogTitle>
            <div className="h-10 shrink-0" />
            <FileLinkOpenerContext value={(_ref, path, line) => open(path, line)}>
              <Suspense fallback={null}>
                <FilePreviewPanel
                  dialog
                  environmentId={threadRef.environmentId}
                  cwd={root}
                  projectName={nameOf(root)}
                  threadRef={threadRef}
                  composerDraftTarget={threadRef}
                  onQuote={null}
                  keybindings={keybindings}
                  availableEditors={[]}
                  openInShortcutEnabled={false}
                  relativePath={file.path}
                  revealLine={file.line ?? null}
                  revealRequestId={file.revealRequestId}
                  onOpenFile={(path) => open(path)}
                  onNavigateFolder={(path) => open(path === "" ? root : path)}
                  folderTrail={undefined}
                  onPendingChange={() => {}}
                  selectedFilePending={false}
                  workspaceMutationId={null}
                />
              </Suspense>
            </FileLinkOpenerContext>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}
