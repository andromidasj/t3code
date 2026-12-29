import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { AlarmClockIcon, ArchiveIcon, BotIcon, InboxIcon } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

import { queuedRunEditDraftId } from "~/composerDraftStore";
import { useComposerHandleContext } from "~/composerHandleContext";
import { PullRequestListGhost } from "~/components/pullRequest/PullRequestGhosts";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { SidebarInset, useSidebar } from "~/components/ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import {
  inboxAskPanelRef,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { useProjects, useQuietThreadShells, useThreadShell } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";

import { boardProjectKey, deskAsksRead, findBoardItem, findDeskThreadRef } from "./board.logic";
import { boardThreadLinkRef } from "./boardAnswer.logic";
import { useBoardData } from "./boardData";
import { BoardRefreshStatus } from "./boardPanels";
import { useAnsweredBoardData, useBoardSentAnswers } from "./boardSentAnswers";
import { useForkSettings } from "./forkSettings";
import {
  deskHub,
  deskMoving,
  deskRowTarget,
  deskTargetFromSearch,
  deskTargetRow,
  deskTargetSearch,
  holdDeskRows,
  NEW_WORK,
  type DeskHold,
  type DeskRow,
  type DeskSection,
  type DeskSections,
  type DeskTarget,
  turnDeskHolds,
} from "./frontDesk.logic";
import {
  DeskAskDock,
  deskRequestDraftId,
  DeskNewDock,
  DeskThreadDock,
  newWorkTaken,
  useDeskAsk,
} from "./FrontDeskDock";
import {
  DeskAskBody,
  DeskMovingBody,
  DeskMovingRow,
  DeskReplyBody,
  DeskRequestBody,
} from "./FrontDeskRows";
import {
  rememberDeskThread,
  rememberKnownHub,
  takeFirstDeskOpen,
  useDeskFocus,
  useKnownHub,
  usePickedHub,
} from "./frontDeskStore";
import {
  inboxMovePlace,
  inboxNeedsRows,
  inboxTabCount,
  type InboxItemEntry,
  type InboxTab,
} from "./inbox.logic";
import { useInboxItemScope } from "./InboxItemScope";
import { inboxKeyActs } from "./inboxKeys";
import { InboxGroup } from "./InboxListRow";
import { useInboxListProps } from "./InboxListShell";
import { useInboxOpened } from "./inboxOpened";
import {
  askThreadRef,
  InboxAskRow,
  InboxBoardFailed,
  InboxRequestRow,
  InboxThreadRow,
} from "./InboxPage";
import { inboxDigitFromEvent, matchesInboxShortcut } from "./inboxShortcuts.logic";
import { inboxThreadTitle, useInboxTabLabels } from "./InboxSidebar";
import { InboxSplitPanel } from "./InboxSplitPanel";
import { useInboxUiStore } from "./inboxUiStore";
import { focusInboxList, INBOX_PATH, inboxTabSearch, useActiveSpaceViewKey } from "./inboxView";
import { isLiveThread } from "./liveThreads.logic";
import { lineageProjectKey } from "./sidebarLineage";
import { useDeskScroll } from "./useDeskScroll";
import { retryInboxRequestCards, useInboxRequestThreadRef, useRequestWaits } from "./inboxRequests";
import { inAnotherInboxRow } from "./inboxRow";
import { filterSpaceThreads } from "./spacesView.logic";
import { readForkLauncherEdges } from "./useLaunchedLanes";
import {
  heldThreadShell,
  useInbox,
  useInboxStepKeys,
  useMoveInboxAsk,
  type InboxMoveChoice,
} from "./useInbox";

/** Rows a section lists before "N more", so all three show at once in a window of common height. */
const SHOWN: Readonly<Record<"columns" | "stacked", Readonly<Record<DeskSection, number>>>> = {
  columns: { needs: 10, back: 4, moving: 5 },
  stacked: { needs: 5, back: 3, moving: 4 },
};
/** The page's width, in pixels, from which its sections sit in two columns. */
const TWO_COLUMNS_FROM = 1120;
const NO_HOLDS: ReadonlyMap<string, DeskHold> = new Map();

/** The desk's rows for the shown Space, as they stand now. */
function useDeskSections(now: string) {
  // Unfiltered: the list's filters have no place here to show or clear them.
  const { all: model, data, space } = useInbox(true);
  const projects = useProjects();
  const allThreads = useQuietThreadShells();
  const { threadPlacementOverrides } = useForkSettings();
  const threads = space === null ? allThreads : filterSpaceThreads(space, allThreads);
  const spaceProjects = projects.filter(
    (project) =>
      project.archivedAt == null &&
      (space === null ||
        space.projectKeys.has(
          lineageProjectKey({ environmentId: project.environmentId, projectId: project.id }),
        )),
  );
  const deskThreads = new Set(
    (data?.desks ?? []).flatMap((desk) => {
      const written = boardThreadLinkRef(desk.thread, heldThreadShell);
      const held = findDeskThreadRef(desk, projects, allThreads);
      return [written, held].flatMap((ref) =>
        ref === null
          ? []
          : [
              scopedThreadKey(
                scopeThreadRef(EnvironmentId.make(ref.environmentId), ThreadId.make(ref.threadId)),
              ),
            ],
      );
    }),
  );
  const moving = deskMoving({
    model,
    threads,
    allThreads,
    launchers: readForkLauncherEdges(allThreads),
    deskThreads,
    isLive: (thread) => isLiveThread(thread, now),
    placementOverrides: threadPlacementOverrides,
  });
  const live: DeskSections = {
    needs: inboxNeedsRows(model, Date.parse(now)),
    back: model.replies,
    moving,
  };
  return { live, model, data, threads, projects: spaceProjects };
}

/** Each Space's page, afresh, so nothing open or typed in one shows in another. */
export function FrontDeskPage() {
  const spaceKey = useActiveSpaceViewKey();
  return <SpaceDesk key={spaceKey ?? ""} spaceKey={spaceKey} />;
}

/**
 * Front desk: what needs the user, what came back and what is moving in the Space, on one page, over
 * a message box that writes to whichever row is chosen, or starts new work. Rows open in place and
 * stay where they were opened. Only the user changes who the message box writes to: the route holds
 * it, and nothing that arrives touches the route.
 */
function SpaceDesk(props: { readonly spaceKey: string | null }) {
  const gt = useGT();
  const { spaceKey } = props;
  const now = `${useNowMinute()}:00.000Z`;
  const search = useSearch({ from: "/_chat/inbox" });
  const navigate = useNavigate();
  const router = useRouter();
  const { inboxShortcuts } = useForkSettings();
  const composerRef = useComposerHandleContext();
  const { environments } = useEnvironments();
  const connected = useConnectedEnvironmentIds();
  const board = useBoardData(true);
  const answered = useAnsweredBoardData(true);
  const { live: read, model, data, threads, projects } = useDeskSections(now);
  const firstRead =
    board.data === null &&
    board.loading &&
    (board.unanswered.length > 0 || (board.lastFetchedAt === null && board.failed.length === 0));
  // The Board says which work belongs together, so work under way waits for it.
  const live = firstRead ? { ...read, moving: [] } : read;
  const [picked, pickHub] = usePickedHub(spaceKey);
  const known = useKnownHub(spaceKey);
  const hub = deskHub({ data, projects, picked, known });
  const readHub =
    data === null || hub.hub === null ? null : boardProjectKey(hub.hub.environmentId, hub.hub.id);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the project the Board gave, for the next time the Board can't be read
  useEffect(() => {
    if (readHub !== null) rememberKnownHub(spaceKey, readHub);
  }, [readHub, spaceKey]);
  const returning = useInboxUiStore((state) => state.spaceReturn);

  // A Space switch shows this page before the sidebar opens the Space's own place.
  const routed = returning?.waitingFor === null ? NEW_WORK : deskTargetFromSearch(search);
  const askInSpace = useInboxItemScope(routed.kind === "ask" ? routed.key : null);
  // Only an ask another Space lists is left out: one that closed keeps its message box and its text.
  const elsewhere =
    routed.kind === "ask" &&
    askInSpace === null &&
    findBoardItem(answered.data, routed.key) !== null;
  const target: DeskTarget = elsewhere ? NEW_WORK : routed;

  // Open rows, held where they were opened until they are closed.
  const [heldRows, setHolds] = useState(NO_HOLDS);
  const holds = turnDeskHolds(live, heldRows);
  if (holds !== heldRows) setHolds(holds);
  const targetRow = deskTargetRow(holdDeskRows(live, holds), target);
  const targetKey = targetRow?.row.key ?? null;
  // A link, Back or a step key chose it, so it opens too: once, as the user can close it again.
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const aim = JSON.stringify(target);
  if (target.kind === "new" ? openedFor !== null : targetRow !== null && openedFor !== aim) {
    setOpenedFor(target.kind === "new" ? null : aim);
    if (targetRow !== null && !holds.has(targetRow.row.key)) {
      setHolds(new Map(holds).set(targetRow.row.key, targetRow));
    }
  }
  const sections = holdDeskRows(live, holds);

  const go = (next: DeskTarget, options: { readonly focus?: boolean } = {}) => {
    if (options.focus) useDeskFocus.setState({ wanted: true });
    const { deskThread } = deskTargetSearch(next);
    rememberDeskThread(spaceKey, deskThread ?? null);
    void navigate({ to: INBOX_PATH, search: deskTargetSearch(next) });
  };
  const goNew = () => go(NEW_WORK, { focus: true });
  const steps = [...sections.needs, ...sections.back, ...sections.moving].filter(
    (row) => deskRowTarget(row) !== null,
  );
  useInboxStepKeys(model, {
    rows: steps,
    currentKey: targetKey,
    open: (key) => {
      const row = steps.find((entry) => entry.key === key);
      const next = row === undefined ? null : deskRowTarget(row);
      if (next !== null) go(next);
    },
  });
  const closeRow = (key: string) => {
    const next = new Map(holds);
    next.delete(key);
    setHolds(next);
  };
  // An ask that starts a thread has a reply field of its own instead.
  const focusComposer = () => {
    const composer = composerRef?.current;
    if (composer) composer.focusAtEnd();
    else dockRef.current?.querySelector<HTMLElement>("textarea")?.focus();
  };
  // A click opens a row and puts the cursor in the message box; Enter opens it and stays on it, and
  // pressed again goes to the message box.
  const byPointer = useRef(false);
  const openRow = useStableCallback((section: DeskSection, row: DeskRow) => {
    const pointer = byPointer.current;
    byPointer.current = false;
    if (targetKey === row.key) {
      if (!pointer) focusComposer();
      else {
        closeRow(row.key);
        go(NEW_WORK);
      }
      return;
    }
    const next = deskRowTarget(row);
    // A row that names no one to write to only opens and closes.
    if (next === null && holds.has(row.key)) {
      closeRow(row.key);
      return;
    }
    const index = sections[section].findIndex((entry) => entry.key === row.key);
    setHolds(new Map(holds).set(row.key, { section, index: Math.max(0, index), row }));
    if (next !== null) go(next, { focus: pointer });
  });

  const askRow = target.kind === "ask" ? findBoardItem(answered.data, target.key) : null;
  const askKey = target.kind === "ask" ? target.key : null;
  const ask = useDeskAsk(askKey, askRow);
  const namedThread = useTargetThread(target);
  const targetThread = askKey === null ? namedThread : ask.threadRef;
  const shell = useThreadShell(targetThread);
  const requestOpen = useRequestWaits(targetThread, target.kind === "request" ? target.key : null);
  // Its approval has a row of its own; over anything else of that thread, the message box says so.
  const approval =
    targetThread === null
      ? undefined
      : model.requests.find(
          (entry) =>
            entry.request === "approval" &&
            entry.thread.environmentId === targetThread.environmentId &&
            entry.thread.id === targetThread.threadId &&
            !(target.kind === "request" && target.key === entry.key),
        );
  // Links read files and pull requests on the panel's own machine, so each machine has its panel.
  const machine =
    targetThread?.environmentId ??
    (askRow?.desk.environmentId == null
      ? undefined
      : EnvironmentId.make(askRow.desk.environmentId)) ??
    hub.hub?.environmentId ??
    connected[0] ??
    environments[0]?.environmentId;
  const hostOn = (environmentId: EnvironmentId | undefined) =>
    inboxAskPanelRef(environmentId ?? EnvironmentId.make("none"), "desk", spaceKey ?? "all");
  const hostRef = hostOn(machine);
  // A row left open keeps its own machine's panel, which choosing something in it makes the page's.
  const rowHost = (row: DeskRow) => {
    if (row.key === targetKey) return hostRef;
    if (row.kind === "reply") return hostOn(row.thread.environmentId);
    if (row.kind !== "item") return hostRef;
    const own = askThreadRef(row.row)?.environmentId ?? row.row.desk.environmentId;
    return own == null ? hostRef : hostOn(EnvironmentId.make(own));
  };
  const side = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, hostRef),
  );
  const sideLink = side.surfaces.some(
    (surface) => surface.id === side.activeSurfaceId && surface.kind !== "inbox",
  );
  const sideOpen = side.isOpen && (sideLink || target.kind !== "new");
  const conversationOpen = sideOpen && !sideLink;
  const closeSide = () => useRightPanelStore.getState().close(hostRef);
  const showConversation = (at = hostRef) => useRightPanelStore.getState().openInboxAsk(at);
  const [conversation, setConversation] = useState<HTMLElement | null>(null);
  const [layoutElement, setLayoutElement] = useState<HTMLElement | null>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  useDeskScroll(listRef, contentRef, targetKey);
  // What opens on the right takes the second column's place.
  const columns = useIsWide(listRef) && !sideOpen;

  useClosedSidebarOnFirstDesk();
  const deskThread = deskTargetSearch(target).deskThread ?? null;
  const lastThread = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Back and Forward change the route with no handler here, and the Space opens again on the thread it last showed
  useEffect(() => {
    if (lastThread.current === deskThread) return;
    lastThread.current = deskThread;
    if (returning?.waitingFor !== null) rememberDeskThread(spaceKey, deskThread);
  }, [deskThread, returning, spaceKey]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- each visit reads again the thread requests' cards not read yet from their environments
  useEffect(() => retryInboxRequestCards(), []);

  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    const digit = inboxDigitFromEvent(event, inboxShortcuts, navigator.platform, "answer");
    if (digit === null || target.kind !== "ask") return;
    // Focus inside another open row reads that one, so its digits never answer this ask.
    if (inAnotherInboxRow(event.target)) return;
    if (!inboxKeyActs(event, "answer", inboxShortcuts, { router, surface: dockRef.current }))
      return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    dockRef.current
      ?.querySelector<HTMLElement>(`[data-desk-answers] [data-board-option="${digit}"]`)
      ?.click();
  });
  const onEscape = useStableCallback((event: KeyboardEvent) => {
    if (event.isComposing || event.repeat) return;
    if (!matchesInboxShortcut(event, inboxShortcuts, "back", navigator.platform)) return;
    // The editor may prevent an Escape's default; its own uses (a menu, a held send) also stop it.
    const editorEscape =
      event.key === "Escape" &&
      event.target instanceof Element &&
      event.target.closest(".ProseMirror") !== null;
    if (event.defaultPrevented && !editorEscape) return;
    // A reply field in the message box's place steps back as the composer does.
    const replyField =
      event.key === "Escape" &&
      event.target instanceof HTMLTextAreaElement &&
      dockRef.current?.contains(event.target) === true;
    if (
      !replyField &&
      !inboxKeyActs(event, "back", inboxShortcuts, { router, surface: listRef.current })
    ) {
      return;
    }
    // One step at a time: the right side, then the message box, then the open row.
    const row =
      targetKey === null
        ? null
        : (listRef.current?.querySelector<HTMLElement>(
            `[data-inbox-row][data-inbox-key="${CSS.escape(targetKey)}"]`,
          ) ?? null);
    if (sideOpen) {
      closeSide();
      focusComposer();
    } else if (dockRef.current?.contains(document.activeElement)) {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      if (row !== null) row.focus();
      else focusInboxList(listRef.current);
    } else if (target.kind !== "new") {
      if (targetKey !== null) closeRow(targetKey);
      go(NEW_WORK);
      row?.focus();
    } else return;
    event.preventDefault();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the page's document keys: an open ask's answers in the capture phase, and the way back after the focused field had its turn
  useEffect(() => {
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("keydown", onEscape);
    };
  }, [onEscape, onKeyDown]);

  const listProps = useInboxListProps({
    ref: listRef,
    tab: "needs",
    label: gt`Front desk`,
    search: null,
    clearSearch: () => {},
  });
  const count = sections.needs.length + sections.back.length + sections.moving.length;
  const unread = board.failed.length > 0 || (data?.desks ?? []).some((desk) => !deskAsksRead(desk));

  const rows = useDeskRows({
    now,
    model,
    targetKey,
    holds,
    onOpen: openRow,
  });
  const body = (row: DeskRow): ReactNode => {
    const selected = row.key === targetKey;
    switch (row.kind) {
      case "item": {
        const latest = findBoardItem(answered.data, row.key) ?? row.row;
        return <DeskAskBody row={latest} panelRef={rowHost(row)} />;
      }
      case "request":
        return <DeskRequestBody entry={row} />;
      case "reply":
        return (
          <DeskReplyBody
            threadRef={scopeThreadRef(row.thread.environmentId, row.thread.id)}
            onConversation={() => showConversation(rowHost(row))}
          />
        );
      case "moving":
        return (
          <DeskMovingBody
            entry={row}
            target={askKey !== null || targetThread === null ? null : scopedThreadKey(targetThread)}
            panelRef={hostRef}
            onChoose={(part) =>
              go(
                part.kind === "ask"
                  ? { kind: "ask", key: part.entry.key }
                  : part.kind === "thread"
                    ? {
                        kind: "thread",
                        environmentId: part.thread.environmentId,
                        threadId: part.thread.id,
                      }
                    : NEW_WORK,
                { focus: true },
              )
            }
            ask={
              selected && target.kind === "ask" && askRow !== null
                ? {
                    key: target.key,
                    body: <DeskAskBody row={askRow} panelRef={hostRef} />,
                  }
                : null
            }
          />
        );
    }
  };
  const section = (id: DeskSection, label: string, empty: string) => (
    <DeskSectionList
      key={id}
      label={label}
      rows={sections[id]}
      shown={SHOWN[columns ? "columns" : "stacked"][id]}
      // Two columns keep every heading, so nothing changes sides as rows come and go.
      empty={columns ? empty : null}
      open={holds}
      targetKey={targetKey}
      renderRow={(row, index) => rows(id, row, index)}
      renderBody={body}
      onChoose={(row) => {
        const next = deskRowTarget(row);
        if (row.key !== targetKey && next !== null) go(next);
      }}
    />
  );
  const page = {
    hostRef,
    spaceKey,
    seen: conversationOpen || (targetRow?.row.kind === "reply" && holds.has(targetRow.row.key)),
    onApproval:
      approval === undefined
        ? null
        : () => go({ kind: "request", key: approval.key }, { focus: true }),
    conversation: conversationOpen ? conversation : null,
    conversationOpen,
    onToggleConversation: () => (conversationOpen ? closeSide() : showConversation()),
    onReply: (threadRef: ScopedThreadRef) => go({ kind: "thread", ...threadRef }, { focus: true }),
    onNew: goNew,
    newWorkTaken: () => newWorkTaken(spaceKey, hub.hub),
    onComposer: () => {
      if (!useDeskFocus.getState().wanted) return;
      useDeskFocus.setState({ wanted: false });
      // The editor takes focus after its own mount effects.
      requestAnimationFrame(focusComposer);
    },
  };
  const choices = threads.flatMap((thread) =>
    thread.archivedAt === null && thread.deletedAt === null && thread.lineage.sideChat !== true
      ? [
          {
            title: thread.title,
            at: Date.parse(thread.latestUserMessageAt ?? "") || 0,
            threadRef: scopeThreadRef(thread.environmentId, thread.id),
          },
        ]
      : [],
  );
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none [&_button:enabled]:cursor-pointer">
      <div ref={setLayoutElement} className="relative flex min-h-0 flex-1">
        <div
          data-front-desk
          className="@container/inbox flex min-h-0 min-w-0 flex-1 flex-col bg-background"
        >
          <WorkspacePageHeader
            electron={isElectron}
            reserveNativeControls={isElectron && !sideOpen}
            className="relative bg-background"
          >
            <WorkspaceBreadcrumb ariaLabel={gt`Front desk breadcrumb`}>
              <WorkspaceBreadcrumbItem current>
                <h1 className="truncate">{gt`Front desk`}</h1>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
            <div className="min-w-0 flex-1" />
            <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
              <BoardRefreshStatus
                board={{ ...board, error: null }}
                onConnect={() => void navigate({ to: "/settings/labs" })}
              />
            </div>
          </WorkspacePageHeader>
          <div
            {...listProps}
            onPointerDownCapture={() => {
              byPointer.current = true;
            }}
            onKeyDownCapture={() => {
              byPointer.current = false;
            }}
            className={cn(
              "topbar-scroll-fade chat-composer-lane scrollbar-gutter-both min-h-0 flex-1 scroll-pt-(--workspace-titlebar-scroll-fade-height) scroll-pb-2 overflow-y-auto",
              // The open row is what stays in place then (useDeskScroll).
              targetKey !== null && "[overflow-anchor:none]",
            )}
          >
            <div
              ref={contentRef}
              className={cn(
                "flex min-h-full flex-col gap-4 pt-3 pb-6",
                columns ? "mx-auto w-full max-w-6xl" : "chat-content-lane",
              )}
            >
              {board.error === null ? null : (
                <InboxBoardFailed
                  machines={board.failed.map(
                    (id) => environments.find((entry) => entry.environmentId === id)?.label ?? "",
                  )}
                  error={board.error}
                  refreshing={board.loading}
                  onRetry={board.refresh}
                />
              )}
              {firstRead && count === 0 ? (
                <PullRequestListGhost rows={4} caption={gt`Loading the board…`} />
              ) : count === 0 ? (
                <Empty className="flex-1">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <InboxIcon />
                    </EmptyMedia>
                    <EmptyTitle>
                      {unread ? gt`Some asks could not be read` : gt`Nothing needs you`}
                    </EmptyTitle>
                    <EmptyDescription>
                      {unread
                        ? gt`Something may still need you. New work can start below.`
                        : gt`Start something below. What needs you and what comes back shows up here.`}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <div
                  data-desk-columns={columns ? 2 : 1}
                  className={cn(
                    columns ? "grid grid-cols-2 items-start gap-x-8" : "flex flex-col gap-4",
                  )}
                >
                  {section(
                    "needs",
                    gt({ context: "Front desk section" })`Needs you`,
                    gt`Nothing needs you.`,
                  )}
                  <div className="flex min-w-0 flex-col gap-4 empty:hidden">
                    {section(
                      "back",
                      gt({ context: "Front desk section of threads with a new answer" })`Came back`,
                      gt({ context: "no threads have a new answer" })`No new replies.`,
                    )}
                    {section(
                      "moving",
                      gt({ context: "Front desk section of work bots are doing" })`Moving`,
                      firstRead
                        ? gt`Loading the board…`
                        : gt({ context: "no bots are working" })`Nothing is running.`,
                    )}
                  </div>
                </div>
              )}
              <DeskPlaces all={model} />
            </div>
          </div>
          <div ref={dockRef} data-desk-dock className="relative flex shrink-0 flex-col">
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-full h-6 bg-linear-to-t from-background to-transparent"
            />
            {target.kind === "new" ? (
              <div className="flex flex-col">
                <DeskNewDock
                  page={page}
                  spaceKey={spaceKey}
                  hub={hub}
                  pending={firstRead}
                  onPickHub={(project) =>
                    pickHub(boardProjectKey(project.environmentId, project.id))
                  }
                  threads={choices}
                />
              </div>
            ) : target.kind === "ask" ? (
              <DeskAskDock
                key={target.key}
                page={page}
                itemKey={target.key}
                ask={ask}
                row={askRow}
                loaded={answered.data !== null}
              />
            ) : targetThread === null ? null : (
              <DeskThreadDock
                page={page}
                threadRef={targetThread}
                requestKey={target.kind === "request" ? target.key : null}
                waiting={requestOpen}
              />
            )}
          </div>
        </div>
        {sideOpen ? (
          <InboxSplitPanel
            asLeft
            layoutElement={layoutElement}
            onClose={closeSide}
            open={{
              kind: "desk",
              key: targetKey ?? "",
              hostRef,
              title: shell === null ? gt`Conversation` : inboxThreadTitle(shell.title, gt),
              threadRef: targetThread,
              draftTarget:
                targetThread === null
                  ? null
                  : askKey !== null
                    ? queuedRunEditDraftId(targetThread, `inbox:${askKey}`)
                    : target.kind === "request" && requestOpen
                      ? deskRequestDraftId(targetThread, target.key)
                      : targetThread,
              replyTo: targetThread === null && !ask.moved ? askKey : null,
            }}
          >
            {targetThread === null ? (
              <Empty className="flex-1">
                <EmptyHeader>
                  <EmptyTitle>{gt`No conversation yet`}</EmptyTitle>
                  <EmptyDescription>{gt`Your answer starts one.`}</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div
                ref={setConversation}
                className="relative flex min-h-0 min-w-0 flex-1 flex-col"
              />
            )}
          </InboxSplitPanel>
        ) : null}
      </div>
    </SidebarInset>
  );
}

/**
 * The thread the route names; null for new work and for an ask, which finds its own (useDeskAsk). A
 * request's thread stays known once it is gone, so what was typed for it can still be kept.
 */
function useTargetThread(target: DeskTarget): ScopedThreadRef | null {
  const named = useInboxRequestThreadRef();
  const [held, setHeld] = useState<{ key: string; threadRef: ScopedThreadRef } | null>(null);
  if (target.kind === "thread") {
    return { environmentId: target.environmentId, threadId: target.threadId };
  }
  if (target.kind !== "request") return null;
  if (named !== null && held?.key !== target.key) setHeld({ key: target.key, threadRef: named });
  return named ?? (held?.key === target.key ? held.threadRef : null);
}

/** Whether the page has room for two columns, known before it first paints. */
function useIsWide(ref: RefObject<HTMLElement | null>): boolean {
  const [wide, setWide] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- watches the page's own width, which the sidebar and the right side change as well as the window
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const measure = () => setWide(element.offsetWidth >= TWO_COLUMNS_FROM);
    measure();
    return observeResize(element, measure);
  }, [ref]);
  return wide;
}

/** The page opens with the sidebar closed the first time on a device; its toggle stays the user's. */
function useClosedSidebarOnFirstDesk() {
  const { setOpen, isMobile } = useSidebar();
  const close = useStableCallback(() => {
    if (!isMobile && takeFirstDeskOpen()) setOpen(false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the app's sidebar once per device as the page first shows, which no user action does
  useLayoutEffect(() => close(), [close]);
}

/** Draws each kind of row, shared with the Inbox's lists. */
function useDeskRows(input: {
  readonly now: string;
  readonly model: ReturnType<typeof useInbox>["model"];
  readonly targetKey: string | null;
  readonly holds: ReadonlyMap<string, DeskHold>;
  readonly onOpen: (section: DeskSection, row: DeskRow) => void;
}) {
  const { model, targetKey, holds, onOpen } = input;
  const opened = useInboxOpened();
  const [sentAnswers] = useBoardSentAnswers();
  const shells = useQuietThreadShells();
  const { environments } = useEnvironments();
  const moveAsk = useMoveInboxAsk(model);
  const onMove = useStableCallback(
    (entry: InboxItemEntry, move: InboxMoveChoice) => void moveAsk(entry.row, move),
  );
  const onOpenNeeds = useStableCallback((entry: DeskRow) => onOpen("needs", entry));
  const machineOf = (environmentId: string) =>
    environments.find((entry) => entry.environmentId === environmentId)?.label ?? "";
  const titles = new Map(
    shells.map((shell) => [
      scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id)),
      shell.title,
    ]),
  );
  const stuck = new Set(model.inflight.stuck.map((entry) => entry.key));
  const repliesNow = new Set(model.replies.map((entry) => entry.key));
  return (section: DeskSection, row: DeskRow, index: number) => {
    const shown = row.key === targetKey;
    const expanded = holds.has(row.key);
    switch (row.kind) {
      case "item": {
        const own = askThreadRef(row.row);
        return (
          <InboxAskRow
            index={index}
            entry={row}
            source={(own && titles.get(scopedThreadKey(own))) ?? row.row.desk.name}
            place={inboxMovePlace(model, row.key)}
            movable
            stuck={stuck.has(row.key)}
            opened={opened}
            sentAnswers={sentAnswers}
            shown={shown}
            expanded={expanded}
            onOpen={onOpenNeeds}
            onMove={onMove}
          />
        );
      }
      case "request":
        return (
          <InboxRequestRow
            index={index}
            entry={row}
            machine={machineOf(row.thread.environmentId)}
            shown={shown}
            expanded={expanded}
            onOpen={onOpenNeeds}
          />
        );
      case "reply":
        return (
          <InboxThreadRow
            index={index}
            entry={row}
            source={machineOf(row.thread.environmentId)}
            shown={shown}
            expanded={expanded}
            seen={!repliesNow.has(row.key)}
            onOpen={() => onOpen("back", row)}
          />
        );
      case "moving": {
        const first = row.parts[0]!;
        const environmentId =
          row.thread?.environmentId ??
          (first.kind === "thread"
            ? first.thread.environmentId
            : first.kind === "run"
              ? first.entry.desk.environmentId
              : first.entry.row.desk.environmentId);
        return (
          <DeskMovingRow
            index={index}
            entry={row}
            source={environmentId == null ? "" : machineOf(environmentId)}
            shown={shown}
            expanded={expanded}
            onOpen={() => onOpen(section, row)}
          />
        );
      }
    }
  };
}

/** One section: its rows, each with its body under it while open, then how many more there are. */
function DeskSectionList(props: {
  readonly label: string;
  readonly rows: ReadonlyArray<DeskRow>;
  readonly shown: number;
  /** What stands in for its rows while there are none; null to leave the section out then. */
  readonly empty: string | null;
  readonly open: ReadonlyMap<string, DeskHold>;
  readonly targetKey: string | null;
  readonly renderRow: (row: DeskRow, index: number) => ReactNode;
  readonly renderBody: (row: DeskRow) => ReactNode;
  readonly onChoose: (row: DeskRow) => void;
}) {
  const gt = useGT();
  const { rows, open, targetKey } = props;
  const [all, setAll] = useState(false);
  if (rows.length === 0) {
    return props.empty === null ? null : (
      <div className="flex min-w-0 flex-col">
        <InboxGroup label={props.label} rows={[]} />
        <p className="px-3 py-1.5 text-muted-foreground text-sm">{props.empty}</p>
      </div>
    );
  }
  // An open row past the fold still shows, where it was opened.
  const visible = rows.filter((row, index) => all || index < props.shown || open.has(row.key));
  const more = rows.length - visible.length;
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <InboxGroup
        label={props.label}
        count={rows.length}
        rows={visible.map((row, index) => {
          const isOpen = open.has(row.key);
          const selected = row.key === targetKey;
          return (
            <div
              key={row.key}
              role="presentation"
              data-desk-row={row.key}
              data-desk-open={selected || undefined}
              className={cn(
                "rounded-lg",
                isOpen && "my-1 border border-border/60",
                selected && "border-border bg-accent/25",
              )}
            >
              {props.renderRow(row, index)}
              {isOpen ? (
                <div
                  role="group"
                  aria-label={gt`Details`}
                  // Choosing something inside an open row also points the message box at it.
                  onClickCapture={(event) => {
                    const lane =
                      event.target instanceof Element && event.target.closest("[data-desk-lane]");
                    if (!lane) props.onChoose(row);
                  }}
                  className="flex min-w-0 flex-col gap-3 ps-9 pe-3 pt-1 pb-3 @max-md/inbox:ps-3"
                >
                  {props.renderBody(row)}
                </div>
              ) : null}
            </div>
          );
        })}
      />
      {rows.length <= props.shown || (more === 0 && !all) ? null : (
        <Button
          size="xs"
          variant="ghost-muted"
          className="ms-2"
          aria-expanded={all}
          aria-label={
            all
              ? gt`Show fewer: ${{ label: props.label }}`
              : gt`${{ count: more }} more: ${{ label: props.label }}`
          }
          onClick={() => setAll(!all)}
        >
          {all ? gt`Show fewer` : gt`${{ count: more }} more`}
        </Button>
      )}
    </div>
  );
}

/** The Inbox's other lists, which the desk leaves out. */
function DeskPlaces(props: { readonly all: ReturnType<typeof useInbox>["all"] }) {
  const navigate = useNavigate();
  const labels = useInboxTabLabels();
  const places = [
    { tab: "running", icon: BotIcon },
    { tab: "snoozed", icon: AlarmClockIcon },
    { tab: "closed", icon: ArchiveIcon },
  ] as const satisfies ReadonlyArray<{ tab: InboxTab; icon: typeof BotIcon }>;
  return (
    <div className="mt-auto flex flex-wrap gap-1 px-1.5">
      {places.map(({ tab, icon: Icon }) => {
        const count = tab === "closed" ? props.all.closed.length : inboxTabCount(props.all, tab);
        return count === 0 ? null : (
          <Button
            key={tab}
            size="xs"
            variant="ghost-muted"
            onClick={() => void navigate({ to: INBOX_PATH, search: inboxTabSearch(tab) })}
          >
            <Icon />
            {labels[tab]}
            <span className="tabular-nums">{count}</span>
          </Button>
        );
      })}
    </div>
  );
}
