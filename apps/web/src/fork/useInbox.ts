import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import * as Schema from "effect/Schema";

import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { createNewThreadHandler } from "~/hooks/useHandleNewThread";
import { readLocalStorageValue, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { useNowMinute } from "~/hooks/useNowMinute";
import {
  readProjects,
  readThreadShells,
  useProjects,
  useQuietThreadShells,
} from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { useUiStateStore } from "~/uiStateStore";

import { boardForSpace, type BoardItemRow } from "./board.logic";
import {
  boardDestinationKey,
  boardItemRouting,
  resolveBoardAnswerTarget,
  type BoardAnswerTarget,
} from "./boardAnswer.logic";
import { BOARD_PATH } from "./boardNavigation";
import { openBoardPanel } from "./boardPanelStore";
import {
  readBoardAnswerRoute,
  useAnsweredBoardData,
  useBoardSentAnswers,
} from "./boardSentAnswers";
import { useForkSettings } from "./forkSettings";
import { buildInbox, EMPTY_INBOX, nextNeedsYou, type InboxModel } from "./inbox.logic";
import { filterSpaceThreads } from "./spacesView.logic";
import { readForkLauncherEdges } from "./useLaunchedLanes";
import { useSpaceScope } from "./useSpaceScope";

/**
 * The shown Space's Inbox, narrowed the way the Board and Home are (useSpaceScope). Inactive, it
 * reads nothing and stays empty.
 */
export function useInboxModel(active: boolean): InboxModel {
  const board = useAnsweredBoardData(active);
  const threads = useQuietThreadShells();
  const projects = useProjects();
  const space = useSpaceScope(threads);
  const [sent] = useBoardSentAnswers();
  const localLastVisitedAt = useUiStateStore((store) => store.threadLastVisitedAtById);
  const { threadPlacementOverrides } = useForkSettings();
  const nowMinute = useNowMinute();
  if (!active) return EMPTY_INBOX;
  return buildInbox({
    data: boardForSpace(board.data, projects, space),
    sent,
    threads: filterSpaceThreads(space, threads),
    rules: {
      now: `${nowMinute}:00.000Z`,
      localLastVisitedAt,
      placementOverrides: threadPlacementOverrides,
      launchedLanes: readForkLauncherEdges(threads),
    },
  });
}

/** Where an item's answers go now, by the Board's own routing (see resolveBoardAnswerTarget). */
export function resolveInboxItemTarget(
  row: BoardItemRow,
  environments: ReadonlyArray<{ readonly environmentId: string; readonly label: string }>,
): BoardAnswerTarget {
  return resolveBoardAnswerTarget(
    boardItemRouting(row, readBoardAnswerRoute(row.key, row.item.thread), {
      environments,
      projects: readProjects(),
      threads: readThreadShells(),
    }),
  );
}

/**
 * Whether the item's answers still go where the open item view would send them: its thread, or
 * for a new-thread draft, a new thread in the draft's machine and project.
 */
export function inboxTargetMatchesRoute(
  target: BoardAnswerTarget,
  route: { readonly routeKind: "server" | "draft"; readonly threadRef: ScopedThreadRef },
): boolean {
  if (route.routeKind === "server") {
    return (
      target.kind === "thread" &&
      boardDestinationKey(target) === boardDestinationKey({ kind: "thread", ...route.threadRef })
    );
  }
  const draft = useComposerDraftStore.getState().getDraftSessionByRef(route.threadRef);
  return (
    target.kind === "new" &&
    draft !== null &&
    draft.environmentId === target.environmentId &&
    draft.projectId === target.projectId
  );
}

// Each item that starts a new thread keeps its own draft, so two items in one project never
// share text and reopening an item finds what was typed for it.
const INBOX_DRAFTS_KEY = "t3code:fork:inbox-drafts";
const InboxDraftsSchema = Schema.Record(Schema.String, DraftId);
const NO_INBOX_DRAFTS: Readonly<Record<string, DraftId>> = {};

function readInboxItemDraft(
  itemKey: string,
  target: { readonly environmentId: string; readonly projectId: string },
): DraftId | null {
  const draftId = readLocalStorageValue(INBOX_DRAFTS_KEY, NO_INBOX_DRAFTS, InboxDraftsSchema)[
    itemKey
  ];
  if (draftId === undefined) return null;
  const session = useComposerDraftStore.getState().getDraftSession(draftId);
  return session !== null &&
    session.promotedTo == null &&
    session.environmentId === target.environmentId &&
    session.projectId === target.projectId
    ? draftId
    : null;
}

function rememberInboxItemDraft(itemKey: string, draftId: DraftId): void {
  writeLocalStorageValue(
    INBOX_DRAFTS_KEY,
    (current) => ({
      ...Object.fromEntries(Object.entries(current).filter(([, id]) => id !== draftId)),
      [itemKey]: draftId,
    }),
    NO_INBOX_DRAFTS,
    InboxDraftsSchema,
  );
}

/**
 * Opens a Board item as the Inbox shows it: over the thread its answers go to (the item's, else
 * its desk's), or over its own new thread's draft in the project they would start in. An item
 * with nowhere to send answers opens on the Board, where its details say why.
 */
export function useOpenInboxItem() {
  const navigate = useNavigate();
  const router = useRouter();
  const { environments } = useEnvironments();
  return async (row: BoardItemRow, options: { readonly replace?: boolean } = {}) => {
    const target = resolveInboxItemTarget(row, environments);
    const search = { inboxItem: row.key };
    if (target.kind === "thread") {
      await navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: target.environmentId, threadId: target.threadId },
        search,
        replace: options.replace ?? false,
      });
      return;
    }
    if (target.kind === "new") {
      const kept = readInboxItemDraft(row.key, target);
      const draftId =
        kept ??
        (
          await createNewThreadHandler(router)(
            scopeProjectRef(
              EnvironmentId.make(target.environmentId),
              ProjectId.make(target.projectId),
            ),
            { replace: options.replace ?? false },
          )
        )?.draftId ??
        null;
      if (draftId === null) return;
      if (kept === null) rememberInboxItemDraft(row.key, draftId);
      await navigate({
        to: "/draft/$draftId",
        params: { draftId },
        search,
        // A new draft's handler already navigated to it; this adds the item.
        replace: kept === null || (options.replace ?? false),
      });
      return;
    }
    openBoardPanel({ kind: "item", key: row.key });
    await navigate({ to: BOARD_PATH });
  };
}

/** Opens a thread from the Inbox the normal way, with no item over it. */
export function useOpenInboxThread() {
  const navigate = useNavigate();
  return (ref: { readonly environmentId: string; readonly threadId: string }) =>
    navigate({
      to: "/$environmentId/$threadId",
      params: scopeThreadRef(EnvironmentId.make(ref.environmentId), ThreadId.make(ref.threadId)),
    });
}

/**
 * Opens the Needs you item after `answeredKey` once it is answered, reading the list as it stood
 * before the answer moved it. Stays put when it was the last one, or when the user has already
 * moved on from the answered item.
 */
export function useInboxAdvance(model: InboxModel) {
  const openItem = useOpenInboxItem();
  const router = useRouter();
  return (answeredKey: string) => {
    if (router.state.location.search.inboxItem !== answeredKey) return;
    const next = nextNeedsYou(model.needs, answeredKey);
    if (next !== null) void openItem(next.row);
  };
}
