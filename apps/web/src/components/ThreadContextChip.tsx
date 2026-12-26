import { useAtomValue } from "@effect/atom-react";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  sideThreadOpenIntentOf,
  type SideThreadOpenIntent,
} from "@t3tools/client-runtime/side-thread";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ThreadContextRecord } from "@t3tools/contracts/composerContext";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { Link, useNavigate } from "@tanstack/react-router";
import { MessagesSquareIcon } from "lucide-react";
import { useGT } from "gt-react";

import { useClientSettings } from "~/hooks/useSettings";
import { useProjectIconFallbacks } from "~/state/projects";
import { useForkSettings } from "~/fork/forkSettings";
import { forkSidePanelOpenTarget } from "~/fork/sidePanelLanes";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { canOpenThreadInPanel, resolveThreadOpenRoute } from "~/lib/sideChatPane";
import { isMacPlatform } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { useEnvironmentConnected } from "~/state/environments";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";
import { readThreadShell, useProject } from "~/state/entities";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";
import { environmentThreadShells } from "~/state/threads";
import { ContextChip, ContextChipLabel } from "./ContextChip";
import { ProjectFavicon } from "./ProjectFavicon";
import { ThreadChipHoverCard } from "./ThreadChipHoverCard";
import { ThreadHoverCardPopup } from "./ThreadHoverCard";
import { Tooltip, TooltipTrigger } from "./ui/tooltip";

const selectShellTitle = (shell: EnvironmentThreadShell | null) =>
  shell === null ? null : shell.title.trim();
const selectShellProjectId = (shell: EnvironmentThreadShell | null) =>
  shell === null ? null : shell.projectId;

export function ThreadContextChip(props: {
  record: Pick<ThreadContextRecord, "environmentId" | "threadId" | "title">;
  projectId?: ProjectId | null;
  copyMarkdown?: string;
  unreadable?: boolean;
  /**
   * Fork: the thread the chip is written in. A thread of another environment this client is
   * connected to then also opens beside it: a plain click while Labs `openInSidePanelOnClick` is
   * on (⌘/Ctrl or a middle click opens the main view), else ⌘/Ctrl or a middle click, and the
   * context menu either way.
   */
  panelRef?: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const { environmentId, threadId } = props.record;
  const threadRef = { environmentId, threadId };
  const shellAtom = environmentThreadShells.quietThreadShellAtom(threadRef);
  const shellTitle = useAtomValue(shellAtom, selectShellTitle);
  const shellProjectId = useAtomValue(shellAtom, selectShellProjectId);
  const lookup = useEnvironmentQuery(
    shellTitle === null && props.projectId === undefined
      ? orchestrationEnvironment.threadLinkMetadata({
          environmentId,
          input: { threadIds: [threadId] },
        })
      : null,
  );
  const metadata = lookup.data?.[threadId];
  const projectId = shellProjectId ?? props.projectId ?? metadata?.projectId;
  const project = useProject(projectId ? scopeProjectRef(environmentId, projectId) : null);
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const iconFallbacks = useProjectIconFallbacks(project, groupingSettings);
  const title = shellTitle || metadata?.title.trim() || props.record.title;
  const navigate = useNavigate();
  const view = useOwnerWindow();
  const trigger = useSideThreadTrigger();
  const connected = useEnvironmentConnected(environmentId);
  const panelRef = props.panelRef ?? null;
  const sidePanel =
    panelRef !== null &&
    panelRef.environmentId !== environmentId &&
    canOpenThreadInPanel(threadRef, panelRef, connected ? [environmentId] : []);
  const { openInSidePanelOnClick } = useForkSettings();
  // Fork: where a gesture opens the thread. A plain click opens the side panel while the Labs
  // setting is on (⌘/Ctrl and a middle click then open the main view), else the other way round.
  const openFor = (intent: SideThreadOpenIntent) => {
    const target = forkSidePanelOpenTarget({
      openInSidePanelOnClick,
      intent,
      panelAvailable: true,
    });
    if (target === "main") {
      void navigate({ to: "/$environmentId/$threadId", params: { environmentId, threadId } });
    } else if (panelRef !== null) {
      useRightPanelStore.getState().openThread(panelRef, threadId, environmentId);
    }
  };
  const sidePanelHandlers = sidePanel ? trigger(openFor) : {};
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ContextChip
            kind="thread"
            {...(props.unreadable ? { state: "invalid" as const } : {})}
            render={
              <Link
                to="/$environmentId/$threadId"
                params={{ environmentId, threadId }}
                {...sidePanelHandlers}
                onClick={(event) => {
                  if (sidePanel) {
                    const intent = sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform));
                    const plain =
                      event.button === 0 &&
                      !event.metaKey &&
                      !event.ctrlKey &&
                      !event.shiftKey &&
                      !event.altKey;
                    // Off, a plain click stays the link's own navigation.
                    if (intent === "alternate" || (plain && openInSidePanelOnClick)) {
                      event.preventDefault();
                      openFor(intent);
                      return;
                    }
                  }
                  const shell = readThreadShell(threadRef);
                  if (shell?.lineage.sideChat !== true || event.button !== 0) return;
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  // A side chat opens as a tab beside its parent, not as its own page.
                  event.preventDefault();
                  void navigate({
                    to: "/$environmentId/$threadId",
                    params: buildThreadRouteParams(
                      resolveThreadOpenRoute(threadRef, shell, view !== window),
                    ),
                  });
                }}
                draggable={false}
              />
            }
            aria-label={gt`Thread, ${{ title }}`}
            data-markdown-copy={props.copyMarkdown}
            className="no-underline"
          >
            {project ? (
              <ProjectFavicon
                project={project}
                fallbackProjects={iconFallbacks}
                className="size-[1em] self-center"
              />
            ) : (
              <MessagesSquareIcon />
            )}
            <ContextChipLabel dir={textDirection(title)}>{title}</ContextChipLabel>
          </ContextChip>
        }
      />
      <ThreadHoverCardPopup side="top">
        <ThreadChipHoverCard
          threadRef={threadRef}
          title={title}
          project={project}
          iconFallbacks={iconFallbacks}
          unreadable={props.unreadable === true}
        />
      </ThreadHoverCardPopup>
    </Tooltip>
  );
}
