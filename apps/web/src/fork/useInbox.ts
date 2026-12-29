import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useLocation, useNavigate, useRouter, type AnyRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { useEffect, useLayoutEffect, useRef } from "react";

import {
  readTimelinePosition,
  rememberTimelinePosition,
} from "~/components/chat/timelineScrollAnchoring";
import { threadShortcutContext } from "~/components/Sidebar.logic";
import { toastManager } from "~/components/ui/toast";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useThreadRouteRef } from "~/hooks/useThreadRouteTarget";
import { resolveShortcutCommand, threadTraversalDirectionFromCommand } from "~/keybindings";
import { useLocalStorage, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { openAssistantCitation } from "~/lib/assistantCitationNavigation";
import { isWorkspaceElementVisible } from "~/lib/workspaceFocus";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readProjects, useProjects, useQuietThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { environmentThreadDetails, environmentThreadShells } from "~/state/threads";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { useUiStateStore } from "~/uiStateStore";

import { askReturnMark } from "./askTurns.logic";
import { askTextRevision, boardForSpace, findBoardItem, type BoardItemRow } from "./board.logic";
import {
  boardAnswerPlaceGone,
  boardDestinationKey,
  boardItemRouting,
  boardRoutingRefs,
  boardThreadLinkRef,
  resolveBoardAnswerTarget,
  type BoardAnswerDestination,
  type BoardAnswerTarget,
  type FindBoardThread,
} from "./boardAnswer.logic";
import type { HeldThread } from "./boardAnswer.logic";
import { boardAnswerSending, toastBoardSendFailure, useSendBoardAnswer } from "./boardAnswerSend";
import {
  boardRunStepStatuses,
  catchUpBoard,
  readLatestBoardSnapshot,
  type BoardData,
  type BoardDesk,
} from "./boardData";
import { boardThreadsKnown, readBoardThread, useBoardThreads } from "./boardThreads";
import { boardProjectEntries } from "./homeProjects.logic";
import { inboxEndedRuns, noteSeenRuns, type RunBoard, type SeenRuns } from "./inboxRuns.logic";
import {
  findBoardSentAnswer,
  latestBoardSentAnswer,
  type BoardStandingAnswer,
  type BoardSentMessage,
  readAnsweredBoardData,
  readBoardAnswerRoute,
  readBoardSentAnswers,
  useAnsweredBoardData,
  useBoardAnswerRoute,
  type BoardSentAnswers,
} from "./boardSentAnswers";
import { useForkSettings } from "./forkSettings";
import { heldAnswerOut, sendAlone } from "./focusHold";
import { focusPageActions, readFocusTab } from "./focusView";
import { inboxKeyActs, pressedShortcut } from "./inboxKeys";
import { useBringInboxReply } from "./inboxReply";
import { dropSecondPress } from "./inboxSecondPress";
import { inboxDigitFromEvent, matchesInboxShortcut } from "./inboxShortcuts.logic";
import {
  buildInbox,
  EMPTY_INBOX,
  isInboxAskInProgress,
  inboxAskPlace,
  inboxAskTab,
  filterInbox,
  inboxFacets,
  inboxSequence,
  inboxTabAsks,
  inboxThreadWaits,
  nextInboxAsk,
  resolveInboxFilter,
  searchInbox,
  stepInbox,
  type InboxEntry,
  type InboxFilter,
  type InboxModel,
  type InboxRequestEntry,
  type InboxTab,
} from "./inbox.logic";
import {
  forgetInboxMoves,
  holdInboxMove,
  readInboxMoveAt,
  resolveInboxSnooze,
  useInboxMoveRecords,
  type InboxSnoozeChoice,
} from "./inboxMoves";
import {
  inboxMoveAnswer,
  inboxMoveFingerprint,
  retiredInboxMoves,
  type InboxMove,
} from "./inboxMoves.logic";
import {
  focusOpenInboxRow,
  INBOX_PATH,
  INBOX_SPLIT_PANE,
  inboxTabSearch,
  locationInboxTab,
  readActiveSpaceViewKey,
  readInboxShown,
  readInboxSplit,
  useActiveSpaceViewKey,
  useInboxFilter,
  useInboxSplit,
  useRouteInboxItem,
  useRouteInboxRequest,
  useRouteInboxTab,
} from "./inboxView";
import { useInboxRequestCards, useInboxRequestThread } from "./inboxRequests";
import { countSplitOpen, useInboxUiStore } from "./inboxUiStore";
import { openInboxSearch, useInboxSearch } from "./inboxSearch";
import { sharedResult, sharedValue } from "./sharedResult";
import { sidebarThreadKey } from "./sidebarHierarchy";
import { filterSpaceRequestThreads, filterSpaceThreads, type SpaceScope } from "./spacesView.logic";
import { readForkLauncherEdges } from "./useLaunchedLanes";
import { keepSpaceForRoute } from "./useSidebarSpaces";
import { useSpaceScope } from "./useSpaceScope";

const NO_THREADS: ReadonlyArray<never> = [];
const NO_DESKS: ReadonlyArray<BoardDesk> = [];

// Up to seven components show some of the Inbox at once. Each part below is worked out once for all
// of them, and only when what it reads changes.
const spaceBoard = sharedResult(boardForSpace);
const spaceThreads = sharedResult(
  (space: SpaceScope | null, threads: ReadonlyArray<EnvironmentThreadShell>) =>
    filterSpaceThreads(space, threads),
);
const spaceRequestThreads = sharedResult(
  (
    space: SpaceScope | null,
    threads: ReadonlyArray<EnvironmentThreadShell>,
    openThread: EnvironmentThreadShell | null,
  ) =>
    filterSpaceRequestThreads(space, threads).map((thread) =>
      openThread !== null && sidebarThreadKey(thread) === sidebarThreadKey(openThread)
        ? openThread
        : thread,
    ),
);
const projectEntries = sharedResult(boardProjectEntries);
const endedRuns = sharedResult(inboxEndedRuns);
const inboxInput = sharedValue<Parameters<typeof buildInbox>[0]>();
const sharedInbox = sharedResult(buildInbox);
const sharedFilter = sharedValue<InboxFilter>();
const pickedInbox = sharedResult(filterInbox);

/**
 * The shown Space's Inbox, narrowed the way the Board and Home are (useSpaceScope), before its
 * picks, and the Space's Board it reads. Inactive, it reads nothing and stays empty.
 */
function useUnfilteredInboxModel(active: boolean): {
  readonly model: InboxModel;
  readonly data: BoardData | null;
  readonly space: SpaceScope | null;
} {
  const board = useAnsweredBoardData(active);
  const { sent } = board;
  // Looked up before an ask opens, so it never opens over a thread that is gone.
  useBoardThreads(
    (board.data?.desks ?? NO_DESKS).flatMap((desk) =>
      desk.items.flatMap((item) => boardRoutingRefs({ item, desk }, null)),
    ),
  );
  const threads = useQuietThreadShells();
  const projects = useProjects();
  const space = useSpaceScope(threads);
  const moves = useInboxMoveRecords();
  const localLastVisitedAt = useUiStateStore((store) => store.threadLastVisitedAtById);
  const { threadPlacementOverrides } = useForkSettings();
  const now = `${useNowMinute()}:00.000Z`;
  const data = active ? spaceBoard(board.data, projects, space) : null;
  const retired = retiredInboxMoves(moves.stored, data, sent, Date.parse(now)).join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- deletes this device's stored moves that no longer stand, so a later Board state can never revive one
  useEffect(() => {
    if (retired !== "") forgetInboxMoves(retired.split("\n"));
  }, [retired]);
  const openThread = useInboxRequestThread();
  const requestThreads = spaceRequestThreads(space, threads, openThread);
  const requestCards = useInboxRequestCards(active ? requestThreads : NO_THREADS);
  const seenRuns = useSeenRuns(active ? board : null, Date.parse(now));
  if (!active) return { model: EMPTY_INBOX, data: null, space };
  const launchedLanes = readForkLauncherEdges(threads);
  const desks = data?.desks ?? NO_DESKS;
  const model = sharedInbox(
    inboxInput({
      data,
      reads: { failed: board.failed, unanswered: board.unanswered },
      sent,
      moves: moves.shown,
      threads: spaceThreads(space, threads),
      requestThreads,
      requestCards,
      projects: projectEntries(desks, threads, launchedLanes),
      endedRuns: endedRuns(seenRuns, desks, Date.parse(now)),
      rules: {
        now,
        localLastVisitedAt,
        ...(threadPlacementOverrides === undefined
          ? {}
          : { placementOverrides: threadPlacementOverrides }),
        launchedLanes,
      },
    }),
  );
  return { model, data, space };
}

const SEEN_RUNS_KEY = "t3code:fork:inbox-runs-seen:v2";
const SeenRunsSchema = Schema.Record(
  Schema.String,
  Schema.Struct({
    readAt: Schema.Number,
    runs: Schema.Record(
      Schema.String,
      Schema.Struct({
        title: Schema.String,
        status: Schema.String,
        environmentId: Schema.NullOr(Schema.String),
        threadId: Schema.NullOr(Schema.String),
        thread: Schema.NullOr(Schema.String),
        endedAt: Schema.NullOr(Schema.String),
        steps: Schema.Array(
          Schema.Struct({
            name: Schema.String,
            status: Schema.Literals(boardRunStepStatuses),
            summary: Schema.NullOr(Schema.String),
          }),
        ),
      }),
    ),
  }),
);
const NO_SEEN_RUNS: SeenRuns = {};
const sharedSeenRuns = sharedValue<SeenRuns>();
const sharedRunBoard = sharedValue<RunBoard>();
const notedRuns = sharedResult(noteSeenRuns);

/**
 * The desks' runs as this device last saw them (noteSeenRuns), kept up to date with `board`:
 * how Recently closed knows a run ended, since a desk's feed only lists open ones.
 */
function useSeenRuns(board: RunBoard | null, now: number): SeenRuns {
  const stored = sharedSeenRuns(useLocalStorage(SEEN_RUNS_KEY, NO_SEEN_RUNS, SeenRunsSchema)[0]);
  const seen =
    board === null
      ? stored
      : notedRuns(
          stored,
          sharedRunBoard({ data: board.data, boards: board.boards, unasked: board.unasked }),
          now,
        );
  const changed = Equal.equals(seen, stored) ? null : JSON.stringify(seen);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records the runs a Board read listed in this device's storage, which is all that remembers a run after it leaves its feed
  useEffect(() => {
    if (changed !== null) {
      writeLocalStorageValue(
        SEEN_RUNS_KEY,
        JSON.parse(changed) as SeenRuns,
        NO_SEEN_RUNS,
        SeenRunsSchema,
      );
    }
  }, [changed]);
  return seen;
}

/**
 * The shown Space's Inbox with its desk, domain and label picks applied, as every list and count
 * shows it; `all` is the Inbox before the picks, for their chips, `data` the Space's Board and
 * `space` what the Space holds (null with Spaces off or one Space).
 */
export function useInbox(active: boolean) {
  const { model: all, data, space } = useUnfilteredInboxModel(active);
  const [saved, setFilter] = useInboxFilter(useActiveSpaceViewKey());
  const filter = sharedFilter(
    resolveInboxFilter(saved, inboxFacets(all, "needs", saved), data?.desks ?? NO_DESKS),
  );
  return { all, model: pickedInbox(all, filter), filter, setFilter, data, space };
}

/** The shown Space's Inbox as its lists show it (see useInbox). */
export const useInboxModel = (active: boolean): InboxModel => useInbox(active).model;

/**
 * The model with the shown tab's search applied (searchInbox), as its list, its steps and an
 * ask's place in it read it; the sidebar's counts stay whole.
 */
export function useSearchedInboxModel(model: InboxModel): InboxModel {
  const tab = useRouteInboxTab();
  const query = useInboxSearch(tab);
  const shells = useQuietThreadShells();
  if (query === null || query.trim() === "") return model;
  const titles = new Map(
    shells.map((shell) => [`${shell.environmentId}/${shell.id}`, shell.title]),
  );
  return searchInbox(model, tab, query, (thread) =>
    thread === null ? undefined : titles.get(`${thread.environmentId}/${thread.threadId}`),
  );
}

/**
 * Whether the shown Space's Inbox lists the item, by the same Board scoping as the list, or the
 * Board is still loading. A Space only scopes the Board by its projects, so threads don't matter.
 */
export function useInboxItemInSpace(itemKey: string | null): boolean {
  const board = useAnsweredBoardData(itemKey !== null);
  const projects = useProjects();
  const space = useSpaceScope(NO_THREADS);
  if (itemKey === null) return false;
  const data = boardForSpace(board.data, projects, space);
  return data === null || findBoardItem(data, itemKey) !== null;
}

/**
 * Where an item's answers go now, by the Board's own routing (see resolveBoardAnswerTarget) over
 * the threads it can see, as BoardItemAnswer reads them (useVisibleThreadShells).
 */
export function resolveInboxItemTarget(
  row: BoardItemRow,
  environments: ReadonlyArray<{ readonly environmentId: string; readonly label: string }>,
  override?: BoardAnswerDestination | null,
  findThread?: FindBoardThread,
): BoardAnswerTarget {
  return resolveBoardAnswerTarget(readInboxItemRouting(row, environments, override, findThread));
}

const readInboxItemRouting = (
  row: BoardItemRow,
  environments: Parameters<typeof resolveInboxItemTarget>[1],
  override: BoardAnswerDestination | null = readBoardAnswerRoute(row.key, row.item.thread),
  findThread: FindBoardThread = readBoardThread,
) =>
  boardItemRouting(row, override, {
    environments,
    projects: readProjects(),
    threads: appAtomRegistry.get(environmentThreadShells.visibleThreadShellsAtom),
    findThread,
  });

/**
 * Why Focus sends nothing for an ask, or null: the machine whose Board failed may have moved on,
 * and one whose thread is gone goes elsewhere only once the user says so.
 */
function focusBlock(
  row: BoardItemRow,
  environments: Parameters<typeof resolveInboxItemTarget>[1],
  gt: ReturnType<typeof useGT>,
): string | null {
  if (!readFocusTab("needs")) return null;
  if (readLatestBoardSnapshot().failed.includes(row.desk.environmentId ?? "")) {
    return gt`The Board can't be read now, so nothing was sent.`;
  }
  return boardAnswerPlaceGone(readInboxItemRouting(row, environments))
    ? gt`The thread this answer was for is gone. Pick where it should go.`
    : null;
}

/**
 * Runs an ask's send the way Focus does: after the answer given before it, one window at a time,
 * over a Board just read. The list sends at once, as it always has.
 */
export async function sendFocusAnswer<Result>(
  row: BoardItemRow,
  send: () => Promise<Result>,
): Promise<Result> {
  if (!readFocusTab("needs")) return send();
  await heldAnswerOut();
  return sendAlone(row.key, async () => {
    await catchUpBoard(row.desk.environmentId ?? null);
    return send();
  });
}

/**
 * For an answer that waits before it goes out, as on its uploads: reads the ask now, and the
 * returned check says why it can't go where it was going any more, or null.
 */
export function boardAnswerRecheck(
  row: BoardItemRow,
  environments: Parameters<typeof resolveInboxItemTarget>[1],
  gt: ReturnType<typeof useGT>,
  /** It is a move that is going out, so that one stops nothing. */
  moving = false,
): () => string | null {
  const place = (at: BoardItemRow) => {
    const target = resolveInboxItemTarget(at, environments);
    return target.kind === "thread" || target.kind === "new" ? boardDestinationKey(target) : null;
  };
  // A bot's new reply is what the ask now asks, though its own words stay.
  const revision = (item: BoardItemRow["item"]) => askTextRevision(item) + askReturnMark(item);
  const asked = revision(row.item);
  const goingTo = place(row);
  const movedAt = readInboxMoveAt(row.key);
  return () => {
    const latest = findBoardItem(readAnsweredBoardData(), row.key);
    const blocked = focusBlock(latest ?? row, environments, gt);
    if (blocked !== null) return blocked;
    if (!moving && readFocusTab("needs") && readInboxMoveAt(row.key) !== movedAt) {
      return gt`You moved this ask, so your answer wasn't sent.`;
    }
    if (latest === null) return gt`This ask is no longer on the board.`;
    if (standingAnswer(latest, undefined) !== null) return gt`This ask is already answered.`;
    if (latest.item.status === "working") return gt`The bot is working on your answer.`;
    if (place(latest) !== goingTo) {
      return gt`This ask's answers go somewhere else now. Check where, then send it again.`;
    }
    return revision(latest.item) === asked
      ? null
      : gt`This ask changed. Read it again before you answer.`;
  };
}

/** Whether the item's answers still go to the thread the open item view shows. */
function inboxTargetIsThread(target: BoardAnswerTarget, threadRef: ScopedThreadRef): boolean {
  return (
    target.kind === "thread" &&
    boardDestinationKey(target) === boardDestinationKey({ kind: "thread", ...threadRef })
  );
}

/** Why a message typed on an ask can't go out now, or null. */
export type InboxMessageBlock = "sending" | "moved";

/** Why an ask can't take an answer (or a move) now, or null. */
export type InboxAnswerBlock = InboxMessageBlock | "answered" | "working";

interface InboxBlockContext {
  readonly environments: Parameters<typeof resolveInboxItemTarget>[1];
  readonly sent?: BoardSentAnswers;
  readonly override?: BoardAnswerDestination | null;
  readonly ownSend?: boolean;
  readonly findThread?: FindBoardThread;
}

const standingAnswer = (row: BoardItemRow, sent: BoardSentAnswers | undefined) =>
  findBoardSentAnswer(sent ?? readBoardSentAnswers(), row.key, row.item);

/**
 * The checks every Inbox answer passes, from the open ask's card (`threadRef`) or a list row
 * (null): no answer from here stands, the bot isn't working on one, and inboxMessageBlock's.
 * Unset `sent`/`override` read now.
 */
function inboxAnswerBlock(
  row: BoardItemRow,
  threadRef: ScopedThreadRef | null,
  context: InboxBlockContext,
): InboxAnswerBlock | null {
  const standing = standingAnswer(row, context.sent);
  // Running's own rule, so an ask Running lists never offers answers here.
  if (isInboxAskInProgress(row.item, standing)) return standing !== null ? "answered" : "working";
  return inboxMessageBlock(row, threadRef, context);
}

/**
 * The checks a message typed in the ask's composer passes, a follow-up on an answered or working
 * ask too: none but `ownSend` is going out, and the ask's answers go to that thread (from a list,
 * anywhere), or its standing one did, whatever its bot or this Mac has routed it to since.
 */
export function inboxMessageBlock(
  row: BoardItemRow,
  threadRef: ScopedThreadRef | null,
  context: InboxBlockContext,
): InboxMessageBlock | null {
  if (context.ownSend !== true && boardAnswerSending(row.key)) return "sending";
  const standing = threadRef === null ? null : standingAnswer(row, context.sent);
  if (
    standing !== null &&
    standing.environmentId === threadRef?.environmentId &&
    standing.threadId === threadRef.threadId
  ) {
    return null;
  }
  const target = resolveInboxItemTarget(
    row,
    context.environments,
    context.override,
    context.findThread,
  );
  const reachable =
    threadRef === null
      ? target.kind === "thread" || target.kind === "new"
      : inboxTargetIsThread(target, threadRef);
  return reachable ? null : "moved";
}

/**
 * inboxAnswerBlock for a rendered ask, by `sent` as the render read it, and current as this
 * Mac's pick for where its answers go changes (`override`, read only while there is an ask).
 */
export function useInboxAnswerBlock(
  row: BoardItemRow | null,
  threadRef: ScopedThreadRef | null,
  sent: BoardSentAnswers,
) {
  const { environments } = useEnvironments();
  const [override] = useBoardAnswerRoute(row?.key ?? "", row?.item.thread ?? null, row !== null);
  const findThread = useBoardThreads(row === null ? [] : boardRoutingRefs(row, override));
  const block =
    row === null
      ? null
      : inboxAnswerBlock(row, threadRef, { environments, sent, override, findThread });
  return { block, override };
}

/**
 * Whether a rendered ask's composer takes messages on it: null, or `moved`. A send going out isn't
 * one, as nothing renders the ask again when it ends; the composer's own checks catch it.
 */
export function useInboxMessageBlock(
  row: BoardItemRow | null,
  threadRef: ScopedThreadRef,
  sent: BoardSentAnswers,
): "moved" | null {
  const { environments } = useEnvironments();
  const [override] = useBoardAnswerRoute(row?.key ?? "", row?.item.thread ?? null, row !== null);
  const findThread = useBoardThreads(row === null ? [] : boardRoutingRefs(row, override));
  const block =
    row === null
      ? null
      : inboxMessageBlock(row, threadRef, {
          environments,
          sent,
          override,
          ownSend: true,
          findThread,
        });
  return block === "moved" ? block : null;
}

/**
 * Opens a Board item where inboxItemLocation puts it (Split: beside its list), in this Space even
 * when that thread is another's, with what was typed for it before its answers went elsewhere;
 * Focus shows it in place. One Running opens unfolded, to show what the bot does with the answer. It counts as read once its
 * card shows (InboxItemView).
 */
export function useOpenInboxItem() {
  const navigate = useNavigate();
  const router = useRouter();
  const { environments } = useEnvironments();
  const connectedIds = useConnectedEnvironmentIds();
  const bringReply = useBringInboxReply();
  return async (
    row: BoardItemRow,
    options: {
      readonly replace?: boolean;
      readonly tab?: InboxTab;
      /** The user just moved it: say so when attachments can't come along. */
      readonly changed?: boolean;
      /** Focus opens it from its list of what can wait. */
      readonly wait?: boolean;
    } = {},
  ) => {
    const tab = options.tab ?? locationInboxTab(router.state.location);
    const inPage = readInboxSplit() || readFocusTab(tab);
    const sent = findBoardSentAnswer(readBoardSentAnswers(), row.key, row.item);
    // Split corrects itself once open; Full would leave the ask behind with a missing chat.
    const lookup =
      sent !== null || inPage
        ? null
        : boardThreadsKnown(
            boardRoutingRefs(row, readBoardAnswerRoute(row.key, row.item.thread)).filter(
              (ref) => ref !== null && connectedIds.some((id) => id === ref.environmentId),
            ),
          );
    if (lookup !== null) {
      const { href } = router.state.location;
      await lookup;
      if (router.state.location.href !== href) return;
    }
    const location = inboxItemLocation(row, environments, tab, sent);
    const replace = options.replace ?? false;
    const threadRef =
      location.params === null
        ? null
        : scopeThreadRef(
            EnvironmentId.make(location.params.environmentId),
            ThreadId.make(location.params.threadId),
          );
    bringReply(row.key, threadRef, options.changed);
    if (isInboxAskInProgress(row.item, sent) && !readFocusTab(tab)) {
      useInboxUiStore.setState({ expandedKey: row.key });
    }
    if (inPage) {
      countSplitOpen();
      const search = options.wait
        ? { ...location.search, inboxWait: true as const }
        : location.search;
      await navigate({ to: INBOX_PATH, search, replace });
      return;
    }
    if (threadRef !== null) keepSpaceForRoute(threadRef);
    await (location.params === null
      ? navigate({ to: INBOX_PATH, search: location.search, replace })
      : navigate({
          to: "/$environmentId/$threadId",
          params: location.params,
          search: location.search,
          replace,
        }));
  };
}

/**
 * Where an ask opens in its tab: over the thread its standing answer went to, else the one its
 * answers go to (`params`), else, with no thread to sit on, as its card in the Inbox's main panel
 * (null `params`).
 */
function inboxItemLocation(
  row: BoardItemRow,
  environments: Parameters<typeof resolveInboxItemTarget>[1],
  tab: InboxTab,
  sent: BoardStandingAnswer | null,
) {
  return {
    params: inboxItemThread(row, environments, sent),
    search: { inboxItem: row.key, ...inboxTabSearch(tab) },
  };
}

/** The thread an ask opens over: the one its standing answer went to, else its answers' own. */
export function inboxItemThread(
  row: BoardItemRow,
  environments: Parameters<typeof resolveInboxItemTarget>[1],
  sent: BoardStandingAnswer | null,
): { readonly environmentId: string; readonly threadId: string } | null {
  if (sent !== null) return { environmentId: sent.environmentId, threadId: sent.threadId };
  const target = resolveInboxItemTarget(row, environments);
  return target.kind === "thread"
    ? { environmentId: target.environmentId, threadId: target.threadId }
    : null;
}

/**
 * Whether the thread an ask opens over waits on the user, which Needs you lists as a request
 * (in that thread's own Space, maybe another), by the shells this client holds.
 */
export function inboxAskThreadWaits(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  row: BoardItemRow,
  environments: Parameters<typeof resolveInboxItemTarget>[1],
  sent: BoardStandingAnswer | null,
): boolean {
  return inboxThreadWaits(threads, inboxItemThread(row, environments, sent));
}

/**
 * Opens a thread request from Needs you: its thread in the main panel, inside the Inbox, which
 * puts its card in front (InboxRequestBar), or beside the list in the Split layout.
 */
export function useOpenInboxRequest() {
  const navigate = useNavigate();
  return (entry: InboxRequestEntry, options: { readonly replace?: boolean } = {}) => {
    if (readInboxSplit() || readFocusTab("needs")) {
      countSplitOpen();
      return navigate({
        to: INBOX_PATH,
        search: { inboxRequest: entry.key },
        replace: options.replace ?? false,
      });
    }
    keepSpaceForRoute(scopeThreadRef(entry.thread.environmentId, entry.thread.id));
    return navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: entry.thread.environmentId, threadId: entry.thread.id },
      search: { inboxRequest: entry.key },
      replace: options.replace ?? false,
    });
  };
}

/** Opens one of the Inbox's rows: an ask in `tab`, a thread request, a job, a project, or a reply's thread. */
export function useOpenInboxEntry() {
  const openItem = useOpenInboxItem();
  const openRequest = useOpenInboxRequest();
  const openThread = useOpenThread();
  const navigate = useNavigate();
  return (entry: InboxEntry, tab: InboxTab, options: { readonly replace?: boolean } = {}) =>
    entry.kind === "item"
      ? openItem(entry.row, { tab, ...options })
      : entry.kind === "request"
        ? openRequest(entry, options)
        : entry.kind === "run"
          ? navigate({
              to: INBOX_PATH,
              search: { ...inboxTabSearch("running"), inboxRun: entry.key },
              replace: options.replace ?? false,
            })
          : entry.kind === "project"
            ? navigate({
                to: INBOX_PATH,
                search: { ...inboxTabSearch("projects"), inboxProject: entry.key },
                replace: options.replace ?? false,
              })
            : openThread({ environmentId: entry.thread.environmentId, threadId: entry.thread.id });
}

/** Whether this client holds the thread now, so a Board link's id as written names it. */
export const heldThreadShell: HeldThread = (ref) =>
  appAtomRegistry.get(
    environmentThreadShells.threadShellAtom(
      scopeThreadRef(EnvironmentId.make(ref.environmentId), ThreadId.make(ref.threadId)),
    ),
  ) !== null;

/** The thread a Board's thread link names, as this client holds it. */
export const scopedLinkRef = (href: string | null): ScopedThreadRef | null => {
  const ref = boardThreadLinkRef(href, heldThreadShell);
  return ref === null
    ? null
    : scopeThreadRef(EnvironmentId.make(ref.environmentId), ThreadId.make(ref.threadId));
};

/** Opens a thread as a plain chat, with no ask over it. */
export function useOpenThread() {
  const navigate = useNavigate();
  return (ref: { readonly environmentId: string; readonly threadId: string }) =>
    navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    });
}

/**
 * Shows a sent message in its thread. The citation path pages the thread's history to the message,
 * marks it, and says so if it's gone.
 */
export function showMessageInThread(
  navigate: ReturnType<typeof useNavigate>,
  ref: ScopedThreadRef,
  messageId: string,
  text: string,
): void {
  // A quote, image, link or Markdown shows there as something else, so only the plain text before
  // the first one can be found.
  // So does the ask's own `Board <id>:`, which its title replaces (BoardMessageText).
  const said = text.replace(/^Board [A-Za-z0-9][\w.-]*:\s*/, "");
  const quote = (said.split(/\r?\n|!?\[|[`*_~$<\\&]|https?:/, 1)[0] ?? "").trim().slice(0, 500);
  openAssistantCitation(
    navigate,
    {
      version: 1,
      environmentId: ref.environmentId,
      threadId: ref.threadId,
      messageId: MessageId.make(messageId),
      text: quote,
      start: 0,
      end: quote.length,
      prefix: "",
      suffix: "",
    },
    null,
  );
}

/** The message's text as the thread's timeline shows it; null while queued or not loaded. */
function shownMessageText(ref: ScopedThreadRef, messageId: string): string | null {
  const projection = appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(ref))?.projection;
  for (const { item } of projection?.visibleTurnItems ?? []) {
    if (item.type !== "user_message" || item.messageId !== messageId) continue;
    const run = projection?.runs.find((candidate) => candidate.id === item.runId);
    return run?.status === "queued" ? null : item.text;
  }
  return null;
}

/** How long the message has to load in a chat opened from an answer before it stays at its end. */
const SENT_ANSWER_LOAD_MS = 10_000;

/** The message's text once the open thread shows it; null once the user goes elsewhere, or in time. */
function messageOnceShown(
  router: AnyRouter,
  ref: ScopedThreadRef,
  messageId: string,
): Promise<string | null> {
  return new Promise((resolve) => {
    const stops: Array<() => void> = [];
    const end = (text: string | null) => {
      for (const stop of stops.splice(0)) stop();
      resolve(text);
    };
    const check = () => {
      const text = shownMessageText(ref, messageId);
      if (text !== null) end(text);
    };
    const timer = setTimeout(() => end(null), SENT_ANSWER_LOAD_MS);
    stops.push(
      () => clearTimeout(timer),
      router.history.subscribe(() => end(null)),
      appAtomRegistry.subscribe(environmentThreadDetails.quietThreadAtom(ref), check),
    );
    check();
  });
}

/**
 * Opens the chat an answer went to at the message sent. Where that isn't loaded, it opens at the end
 * and then shows the message, which a long reply can have pushed out of view. A chat left even just now isn't kept up to date, so it can lack the
 * message until it has caught up. One still queued stays in the queue, at the end.
 */
export function useOpenSentAnswer() {
  const navigate = useNavigate();
  const router = useRouter();
  const openThread = useOpenThread();
  return async (sent: BoardSentMessage) => {
    const ref = scopeThreadRef(
      EnvironmentId.make(sent.environmentId),
      ThreadId.make(sent.threadId),
    );
    const { messageId } = sent;
    const loaded = messageId === undefined ? null : shownMessageText(ref, messageId);
    if (messageId !== undefined && loaded !== null) {
      showMessageInThread(navigate, ref, messageId, loaded);
      return;
    }
    const key = scopedThreadKey(ref);
    const left = readTimelinePosition(key);
    if (left?.atEnd === false) rememberTimelinePosition(key, left, true);
    await openThread(sent);
    if (messageId === undefined) return;
    const text = await messageOnceShown(router, ref, messageId);
    // Reading further up already: leave the user there.
    if (text === null || readTimelinePosition(key)?.atEnd === false) return;
    // In place of the entry just opened, so Back still returns to the Inbox.
    const replace: typeof navigate = (options) => navigate({ ...options, replace: true });
    showMessageInThread(replace, ref, messageId, text);
  };
}

/**
 * The last-answer key while the Inbox's list or an open ask (`surface`) shows: opens the thread
 * of the "Sent to" strip that carries the key (`shown`), else of this Mac's last answer, in
 * Threads, where a wrong answer can be stopped. Says so when there is none.
 */
export function useOpenLastAnswerKey(
  shown: BoardStandingAnswer | null,
  surface: () => HTMLElement | null | undefined,
) {
  const gt = useGT();
  const router = useRouter();
  const { inboxShortcuts } = useForkSettings();
  const openSentAnswer = useOpenSentAnswer();
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat) return;
    if (!matchesInboxShortcut(event, inboxShortcuts, "openLastAnswer", navigator.platform)) return;
    const node = surface();
    const scope = node === undefined ? { router } : { router, surface: node };
    if (!inboxKeyActs(event, "openLastAnswer", inboxShortcuts, scope)) return;
    event.preventDefault();
    const entry = shown ?? latestBoardSentAnswer(readBoardSentAnswers());
    if (entry === null) {
      toastManager.add({ type: "info", title: gt`No answer sent from this Mac yet.` });
      return;
    }
    void openSentAnswer(entry);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the window's last-answer key while the Inbox's list or an ask shows
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [onKeyDown]);
}

/**
 * Opens the row after `answeredKey` in its tab once it is answered (an ask, or on Needs you maybe a
 * thread request), reading the list as it stood before the answer moved it, with `beforeOpen` told
 * an ask's key first. The last one goes to its tab's list, empty of asks now (inbox zero on Needs
 * you). Stays put when the user has already moved on from the answered ask.
 */
function useInboxAdvance(model: InboxModel) {
  const openEntry = useOpenInboxEntry();
  const navigate = useNavigate();
  const router = useRouter();
  // With a search on, the next ask is the next result, as the steps take it.
  const searched = useSearchedInboxModel(model);
  return (answeredKey: string, beforeOpen?: (nextKey: string) => void): void => {
    const { search } = router.state.location;
    if (search.inboxItem !== answeredKey) return;
    const tab = locationInboxTab(router.state.location);
    if (readFocusTab(tab)) {
      focusPageActions()?.advance(answeredKey);
      return;
    }
    const next = nextInboxAsk(inboxTabAsks(searched, tab), answeredKey);
    if (next === null) {
      void navigate({ to: INBOX_PATH, search: inboxTabSearch(tab) });
      return;
    }
    if (next.kind === "item") beforeOpen?.(next.key);
    dropSecondPress();
    void openEntry(next, tab);
  };
}

/**
 * useInboxAdvance once an ask is answered from its card, then the "Sent to" notice above the ask
 * it opened. Bound to the Space the card showed in: an answer that lands after a switch to
 * another Space, or to Threads, opens nothing there.
 */
export function useInboxAdvanceWithNotice(model: InboxModel) {
  const advance = useInboxAdvance(model);
  const router = useRouter();
  const spaceId = useActiveSpaceViewKey();
  return (answeredKey: string): void => {
    if (readActiveSpaceViewKey() !== spaceId || !readInboxShown(router)) return;
    advance(answeredKey, (nextKey) =>
      useInboxUiStore.setState({ sentNotice: { answeredKey, nextKey, spaceId, href: null } }),
    );
  };
}

const cardStillShown = (router: Pick<AnyRouter, "state">, spaceId: string | null) =>
  readInboxShown(router) && readActiveSpaceViewKey() === spaceId;

/**
 * Back to the main list from an open ask, on its tab, with that ask's row focused. In the Split
 * layout, where the list is beside it, focus goes to the row first, and from the list it closes.
 */
export function useBackToInboxList() {
  const navigate = useNavigate();
  const router = useRouter();
  return () => {
    const { location } = router.state;
    const focus = readFocusTab(locationInboxTab(location)) ? focusPageActions() : null;
    if (focus !== null) {
      focus.back();
      return;
    }
    if (readInboxSplit() && focusOpenInboxRow()) return;
    // The open ask is its tab's selection already (InboxAskSteps), so the list focuses its row.
    useInboxUiStore.setState({ sentNotice: null });
    void navigate({ to: INBOX_PATH, search: inboxTabSearch(locationInboxTab(location)) });
  };
}

const MOVE_TAB: Readonly<Record<InboxMove["kind"], InboxTab>> = {
  snooze: "snoozed",
  park: "snoozed",
  unpark: "needs",
};

/** A move as its menu names it (park is No wake time); a snooze's time is read when picked. */
export type InboxMoveChoice =
  | { readonly kind: "park" }
  | { readonly kind: "unpark" }
  | { readonly kind: "snooze"; readonly time: InboxSnoozeChoice };

/**
 * Snoozes, parks or unparks an ask from a list row or the open `card`: an answer that passes
 * inboxAnswerBlock, on an Inbox place, when offered and when sent. A pick that outlives where it
 * was made (page, tab, Space, revision, list, destination) sends nothing. Once sent, only a
 * card still shown opens the next ask.
 */
export function useMoveInboxAsk(
  model: InboxModel,
  card: { readonly threadRef: ScopedThreadRef | null } | null = null,
) {
  const threadRef = card?.threadRef ?? null;
  const gt = useGT();
  const router = useRouter();
  const { environments } = useEnvironments();
  const sendAnswer = useSendBoardAnswer();
  const advance = useInboxAdvance(model);
  const spaceId = useActiveSpaceViewKey();
  const mounted = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a move's send finishes outside React, maybe after its card closed, which then opens nothing
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // The model as last rendered, for where the ask sits once a picked time comes back.
  const currentModel = useStableCallback(() => model);
  const origin = (key: string) => {
    const { location } = router.state;
    return JSON.stringify([
      location.pathname,
      location.search.inboxItem,
      locationInboxTab(location),
      readActiveSpaceViewKey(),
      inboxAskPlace(currentModel(), key),
    ]);
  };
  const destination = (row: BoardItemRow) => {
    const target = resolveInboxItemTarget(row, environments);
    return target.kind === "thread" || target.kind === "new" ? boardDestinationKey(target) : null;
  };
  /** Sends a move for the ask as it was when picked (`at`). */
  const sendMove = async (
    row: BoardItemRow,
    move: InboxMove,
    at: {
      readonly from: string;
      readonly fingerprint: string;
      readonly routedTo: string | null;
      readonly movedAt: string | null;
    },
  ): Promise<void> => {
    const latest = findBoardItem(readAnsweredBoardData(), row.key);
    const target = latest === null ? null : resolveInboxItemTarget(latest, environments);
    const block = latest === null ? null : inboxAnswerBlock(latest, threadRef, { environments });
    const focusBlocked = focusBlock(latest ?? row, environments, gt);
    if (
      focusBlocked !== null ||
      (readFocusTab("needs") && readInboxMoveAt(row.key) !== at.movedAt) ||
      latest === null ||
      target === null ||
      (target.kind !== "thread" && target.kind !== "new") ||
      block !== null ||
      !readInboxShown(router) ||
      origin(latest.key) !== at.from ||
      inboxMoveFingerprint(latest.item) !== at.fingerprint ||
      destination(latest) !== at.routedTo
    ) {
      toastManager.add({
        type: "info",
        title: gt`Nothing was sent.`,
        description:
          focusBlocked ??
          (block === "answered"
            ? gt`This ask is already answered.`
            : block === "working"
              ? gt`The bot is working on your answer.`
              : block === "sending"
                ? gt`Another answer for this ask is still sending.`
                : gt`This ask changed, or you left it, before the move went out.`),
      });
      return;
    }
    const recheck = readFocusTab("needs")
      ? boardAnswerRecheck(latest, environments, gt, true)
      : undefined;
    const settle = holdInboxMove(latest.key, {
      ...move,
      fingerprint: at.fingerprint,
      at: new Date().toISOString(),
    });
    const leavesTab = inboxAskTab(model, latest.key) !== MOVE_TAB[move.kind];
    const result = await sendAnswer({
      itemKey: latest.key,
      item: latest.item,
      target,
      text: inboxMoveAnswer(move),
      recheck,
    });
    settle(result.kind === "sent");
    if (result.kind === "sent") {
      if (leavesTab && card !== null && mounted.current && cardStillShown(router, spaceId)) {
        advance(latest.key);
      }
      return;
    }
    toastBoardSendFailure(result, gt);
  };
  return async (row: BoardItemRow, choice: InboxMoveChoice): Promise<void> => {
    const from = origin(row.key);
    const fingerprint = inboxMoveFingerprint(row.item);
    const routedTo = destination(row);
    const movedAt = readInboxMoveAt(row.key);
    const move: InboxMove | null =
      choice.kind === "snooze"
        ? await resolveInboxSnooze(
            choice.time,
            gt`Choose when this ask comes back to your Inbox.`,
          ).then((until) => (until === null ? null : { kind: "snooze", until }))
        : choice;
    if (move === null) return;
    await sendFocusAnswer(row, () => sendMove(row, move, { from, fingerprint, routedTo, movedAt }));
  };
}

/**
 * The Inbox surface on screen that ask jumps and steps act from: the main list, an open ask, or
 * an open thread request's bar.
 */
function shownInboxSurface(): HTMLElement | null {
  const surfaces = [
    document.querySelector<HTMLElement>("[data-inbox-list]"),
    document.querySelector<HTMLElement>("[data-focus-page]"),
    document.querySelector<HTMLElement>("[data-fork-inbox-card]"),
    document.querySelector<HTMLElement>("[data-inbox-request-bar]"),
    document.querySelector<HTMLElement>(INBOX_SPLIT_PANE),
  ];
  return surfaces.find((node) => node !== null && isWorkspaceElementVisible(node)) ?? null;
}

/** Whether the Split layout's panel or Focus shows a thread's chat, and no list beside it is in use. */
const splitChatHasKeys = (event: KeyboardEvent) =>
  document.querySelector(
    `${INBOX_SPLIT_PANE} [data-chat-canvas], [data-focus-page] [data-chat-canvas]`,
  ) !== null &&
  !(event.target instanceof Element && event.target.closest("[data-inbox-list]") !== null);

/**
 * The keys that step through the shown tab's rows (previous and next, and the app's own
 * thread.previous/next) and jump to its Nth ask, while its list or one of its asks is in the main
 * panel. Ahead of upstream's thread jumps and steps, which keep these keys everywhere else.
 */
export function useInboxStepKeys(model: InboxModel) {
  const tab = useRouteInboxTab();
  const routeItem = useRouteInboxItem();
  const routeRequest = useRouteInboxRequest();
  const split = useInboxSplit();
  // The Split layout's panels step beside their list: a job or a project as one of its tab's rows,
  // Recently closed's by its own keys (useInboxSequenceKeys), whose rows this tab's sequence lacks.
  const routeRun = useLocation({ select: (location) => location.search.inboxRun ?? null });
  const routeProject = useLocation({ select: (location) => location.search.inboxProject ?? null });
  const closedOpen = useLocation({ select: (location) => location.search.inboxClosed != null });
  const besideKey = tab === "running" ? routeRun : tab === "projects" ? routeProject : null;
  const currentKey = routeItem ?? routeRequest ?? (split ? besideKey : null);
  const routeThread = useThreadRouteRef();
  const openEntry = useOpenInboxEntry();
  const router = useRouter();
  const { inboxShortcuts } = useForkSettings();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const sequence = inboxSequence(model, tab);
  const onStepKey = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat) return;
    const platform = navigator.platform;
    const jump = inboxDigitFromEvent(event, inboxShortcuts, platform, "jumpToAsk");
    const surface = shownInboxSurface();
    // Ahead of chat.find: an ask over a thread searches its Inbox list, not the thread, unless
    // its full conversation is shown, which puts the thread in front, as a thread request does.
    // A card alone has none.
    const conversationShown =
      (routeThread !== null || splitChatHasKeys(event)) &&
      (routeRequest !== null ||
        (routeItem !== null && useInboxUiStore.getState().expandedKey === routeItem));
    if (
      !conversationShown &&
      matchesInboxShortcut(event, inboxShortcuts, "searchList", platform) &&
      inboxKeyActs(event, "searchList", inboxShortcuts, {
        router,
        surface: surface ?? document.querySelector<HTMLElement>("[data-inbox-closed-card]"),
      })
    ) {
      event.preventDefault();
      event.stopPropagation();
      openInboxSearch(router);
      return;
    }
    if (jump !== null && inboxKeyActs(event, "jumpToAsk", inboxShortcuts, { router, surface })) {
      // A digit past the tab's last ask opens nothing.
      event.preventDefault();
      event.stopPropagation();
      if (readFocusTab(tab)) {
        focusPageActions()?.jump(jump);
        return;
      }
      const entry = inboxTabAsks(model, tab)[jump - 1];
      if (entry !== undefined) void openEntry(entry, tab);
      return;
    }
    // The app's thread.previous/next chords (Ctrl+Tab on desktop) step the rows the tab lists.
    const inboxId = matchesInboxShortcut(event, inboxShortcuts, "next", platform)
      ? "next"
      : matchesInboxShortcut(event, inboxShortcuts, "previous", platform)
        ? "previous"
        : null;
    const id =
      inboxId ??
      threadTraversalDirectionFromCommand(
        resolveShortcutCommand(event, keybindings, {
          platform,
          matchCommand: (candidate) => threadTraversalDirectionFromCommand(candidate) !== null,
          readContext: () => threadShortcutContext(routeThread),
        }),
      );
    if (split && closedOpen && tab === "closed") return;
    // An app binding is gated on the key pressed: a bare letter bound to thread.next still types.
    const pressed = inboxId === null ? pressedShortcut(event) : undefined;
    if (id === null || !inboxKeyActs(event, id, inboxShortcuts, { router, surface }, pressed)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (readFocusTab(tab)) {
      focusPageActions()?.step(id === "next" ? 1 : -1);
      return;
    }
    const nextKey = stepInbox(sequence, currentKey, id === "next" ? 1 : -1);
    const entry = sequence.find((candidate) => candidate.key === nextKey);
    if (entry !== undefined) void openEntry(entry, tab);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the Inbox's previous/next and ask-jump keys on the window, ahead of upstream's thread.previous/next and thread.jump, while an Inbox place shows
  useEffect(() => {
    window.addEventListener("keydown", onStepKey, { capture: true });
    return () => window.removeEventListener("keydown", onStepKey, { capture: true });
  }, [onStepKey]);
}
