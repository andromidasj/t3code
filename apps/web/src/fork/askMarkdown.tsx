import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import ChatMarkdown from "~/components/ChatMarkdown";
import { useRightPanelStore } from "~/rightPanelStore";
import { useProjects, useQuietThreadShells } from "~/state/entities";

import {
  boardTodayContext,
  findDeskThreadRef,
  rewriteBoardThreadLinks,
  type BoardItemRow,
} from "./board.logic";
import { rewriteAskItemLinks, type AskItemTarget } from "./boardLinks";
import { askFileFolder, openInboxFile } from "./InboxFileTab";
import { useInboxPanelLink } from "./InboxRightPanel";

/**
 * How an ask's card renders its bot's Markdown: links to other asks (`askLinks`, for AskBoardLinks),
 * files, pull requests and media open in the panel beside it. `linkClicks` go on the element around
 * the text.
 */
export function useAskMarkdown(props: {
  readonly row: BoardItemRow;
  /** Where its links open; the thread it shows over, if any. */
  readonly environmentId: EnvironmentId | null;
  readonly threadRef: ScopedThreadRef | undefined;
  /** The Inbox page's right panel, where its links open before any thread's. */
  readonly panelRef?: ScopedThreadRef | null;
}) {
  const { item, desk } = props.row;
  const panelRef = props.panelRef ?? props.threadRef ?? null;
  const linkClicks = useInboxPanelLink(panelRef);
  const folder = askFileFolder(item.path);
  const resolved = new Map<string, AskItemTarget>();
  const askLinks = {
    environmentId: desk.environmentId ?? null,
    resolved,
    open: (target: AskItemTarget) => {
      if (panelRef !== null) {
        useRightPanelStore
          .getState()
          .openBoard(panelRef, { itemKey: target.key, itemDone: target.done, scope: null });
      }
    },
  };
  // Its files are the desk's, on the desk's own machine in whichever panel hosts the ask, even when
  // its answers go to a thread on another machine.
  const projects = useProjects();
  const threads = useQuietThreadShells();
  const { environmentId: deskEnvironment, mediaThread } = boardTodayContext(
    desk,
    findDeskThreadRef(desk, projects, threads),
    threads,
    props.environmentId,
  );
  const filesEnvironmentId =
    deskEnvironment === null ? undefined : EnvironmentId.make(deskEnvironment);
  const onOpenFile =
    panelRef === null || folder === null || filesEnvironmentId === undefined
      ? undefined
      : (path: string, line: number | undefined) =>
          openInboxFile(panelRef, filesEnvironmentId, folder, path, line);
  const markdown = (text: string, inline = false) => (
    <ChatMarkdown
      inline={inline}
      text={rewriteAskItemLinks(rewriteBoardThreadLinks(text), desk, resolved)}
      cwd={folder ?? undefined}
      environmentId={props.environmentId ?? undefined}
      threadRef={props.threadRef}
      filesEnvironmentId={filesEnvironmentId}
      mediaThreadRef={
        mediaThread === null
          ? undefined
          : scopeThreadRef(
              EnvironmentId.make(mediaThread.environmentId),
              ThreadId.make(mediaThread.threadId),
            )
      }
      pullRequestPanelRef={props.panelRef ?? undefined}
      onOpenFileInPanel={onOpenFile}
      // A linked ask stays a link: an inline card would answer it outside this Space's Inbox.
      boardItemCards={false}
    />
  );
  return { askLinks, linkClicks, markdown };
}
