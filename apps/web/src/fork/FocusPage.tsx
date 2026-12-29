import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon, ListTodoIcon, MessagesSquareIcon, TriangleAlertIcon } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { SidebarInset } from "~/components/ui/sidebar";
import { toastManager } from "~/components/ui/toast";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { useStableCallback } from "~/hooks/useStableCallback";
import { isEditableFocused } from "~/lib/editableFocus";
import { cn } from "~/lib/utils";
import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";

import { askCitationMessageId } from "./askCitation";
import { findBoardItem, boardAskState, type BoardItemRow } from "./board.logic";
import { boardAnswerPreview, boardItemAnswers } from "./boardAnswer.logic";
import { BoardItemAnswer } from "./BoardItemAnswer";
import { BoardRefreshStatus } from "./boardPanels";
import { readBoardSentAnswers, useAnsweredBoardData } from "./boardSentAnswers";
import {
  EMPTY_FOCUS_QUEUE,
  nextFocus,
  shownFocusQueue,
  stepFocus,
  type FocusRow,
} from "./focus.logic";
import { FOCUS_ARTICLE_CLASS, FocusAnswerList, FocusCard } from "./FocusCard";
import { FocusEnd } from "./FocusEnd";
import { FocusProgressLine, useFocusRowName } from "./FocusProgress";
import { FocusRequestCard, FocusRequestTray } from "./FocusRequest";
import { FocusAnswerFlash, useFocusEntrance } from "./FocusReward";
import {
  focusAnswersCut,
  FocusAskTray,
  FocusNextButton,
  FocusTray,
  FocusTrayNote,
  FocusUndoButton,
} from "./FocusTray";
import {
  heldEntry,
  releaseHeldAnswer,
  recoverUnsentAnswers,
  undoHeldAnswer,
  useFocusOutbox,
  type UnsentAnswer,
} from "./focusOutbox";
import { FocusWait } from "./FocusWait";
import {
  focusPageActions,
  noteFocusSent,
  readFocusQueue,
  registerFocusPage,
  rewardFocusAnswer,
  useFocusStore,
  writeFocusQueue,
} from "./focusView";
import { useForkSettings } from "./forkSettings";
import {
  findInboxRequest,
  inboxMovePlace,
  NO_INBOX_FILTER,
  type InboxRequestEntry,
} from "./inbox.logic";
import { InboxToolbarButton } from "./InboxDetailToolbar";
import { useInboxItemScope } from "./InboxItemScope";
import { InboxAskScroll, useMarkInboxAskRead } from "./InboxItemView";
import { inboxKeyActs } from "./inboxKeys";
import { InboxFindAsk } from "./InboxPage";
import { hasInboxReply, saveReply, useInboxReplyHere } from "./inboxReply";
import { useInboxRequestThread } from "./inboxRequests";
import { InboxRightPanel, useInboxPanelRef } from "./InboxRightPanel";
import { dropSecondPress } from "./inboxSecondPress";
import {
  inboxDigitFromEvent,
  matchesInboxShortcut,
  type InboxShortcutId,
} from "./inboxShortcuts.logic";
import { useInboxTabLabels } from "./InboxSidebar";
import { InboxSplitChat } from "./InboxSplitChat";
import { inboxSearchKey, setInboxSearch, useInboxUiStore } from "./inboxUiStore";
import {
  armInboxScroll,
  INBOX_PATH,
  inboxScrollPlace,
  readActiveSpaceViewKey,
  toggleInboxConversation,
  useActiveSpaceViewKey,
  useInboxFilter,
} from "./inboxView";
import { useFocus, type FocusModel } from "./useFocus";
import { useAskDestination, useFocusAnswer } from "./useFocusAnswer";
import { useFocusRequest } from "./useFocusRequest";
import {
  useInboxStepKeys,
  useOpenInboxEntry,
  useOpenInboxItem,
  useOpenLastAnswerKey,
} from "./useInbox";

/** What the page shows: an ask, or a thread's request. `over` once the Inbox no longer has it. */
type FocusShown =
  | { readonly kind: "item"; readonly key: string; readonly row: BoardItemRow }
  | { readonly kind: "request"; readonly key: string; readonly entry: InboxRequestEntry };

const sameShown = (a: FocusShown | null, b: FocusShown | null) =>
  a?.key === b?.key &&
  (a?.kind === "item" ? b?.kind === "item" && a.row.item === b.row.item : true) &&
  (a?.kind === "request" ? b?.kind === "request" && a.entry === b.entry : true);

/** Away this long, the next look at Focus starts a new sitting, most pressing first. */
const NEW_SITTING_MS = 30 * 60_000;
let lastSeenAt = 0;

/** How long today waits for a slow machine's Board before it opens on the others'. */
const SLOW_BOARD_MS = 2_500;

const focusArticle = (node: HTMLElement | null) => {
  if (node === null || isEditableFocused(document.activeElement)) return;
  if (document.activeElement?.closest('[role="dialog"], [role="menu"]')) return;
  node.focus({ preventScroll: true });
};

/** Whether a decision that is over was answered here, not moved or closed by its bot. */
const answeredNow = (key: string): boolean => {
  const sentAt = Date.parse(readBoardSentAnswers()[key]?.sentAt ?? "");
  const at = Math.max(sentAt || 0, useFocusStore.getState().acted[key] ?? 0);
  return (
    Date.now() - at < 60_000 ||
    useFocusOutbox.getState().entries.some((entry) => entry.key === key && entry.left)
  );
};

/** What was answered goes with it: a reply or conversation left open must not open on the next. */
const closeChat = () => {
  useFocusStore.setState({ replyKey: null });
  useInboxUiStore.setState({ expandedKey: null });
};

/**
 * Focus: the shown Space's decisions for today, one at a time with the answer always in the same
 * place, then its replies to read and what can wait. The route names the open one, as the list's
 * does, so moves, a Space switch and a link all work the same.
 */
export function FocusPage() {
  const gt = useGT();
  const labels = useInboxTabLabels();
  const focus = useFocus(true);
  const { all, board, data, ready, slow, spaceKey, today, wait } = focus;
  const { inboxItem, inboxRequest, inboxWait } = useSearch({ from: "/_chat/inbox" });
  const router = useRouter();
  const navigate = useNavigate();
  const openEntry = useOpenInboxEntry();
  const openItem = useOpenInboxItem();
  const panelRef = useInboxPanelRef();
  const { inboxShortcuts } = useForkSettings();
  // A Space switch brings back the ask it was left on. One whose Board can't say is not waited for.
  const leaving = useInboxUiStore((state) => state.threadReturn !== null);
  const returning = useInboxUiStore(
    (state) =>
      state.threadReturn !== null ||
      (state.spaceReturn !== null && !(ready && state.spaceReturn.waitingFor !== null)),
  );
  const answered = useAnsweredBoardData(true);
  const requestThread = useInboxRequestThread();
  const pageRef = useRef<HTMLDivElement>(null);
  /** The decision the right panel is maximized over, and the width it is kept at there. */
  const [covered, setCovered] = useState<{
    readonly key: string | null;
    readonly width: number;
  } | null>(null);
  const inWait = inboxWait === true;
  useInboxStepKeys(all);
  useOpenLastAnswerKey(null, () => pageRef.current);

  const askKey = useInboxItemScope(inboxItem ?? null);
  const routeKey = inboxItem ?? inboxRequest ?? null;
  const unnamed = routeKey === null && !inWait;
  const currentKey = unnamed ? (ready ? (today[0]?.key ?? null) : null) : routeKey;
  const live = ((): FocusShown | null => {
    if (currentKey === null) return null;
    if (inboxItem !== undefined && askKey === null) return null;
    const request = findInboxRequest(all, currentKey);
    if (request !== null) return { kind: "request", key: currentKey, entry: request };
    const row = findBoardItem(answered.data, currentKey);
    return row === null ? null : { kind: "item", key: currentKey, row };
  })();
  // One that leaves while it is open stays as it read, with the way on, rather than jumping away.
  const [held, setHeld] = useState<FocusShown | null>(null);
  if (live !== null && !sameShown(live, held)) setHeld(live);
  const shown = live ?? (held !== null && held.key === currentKey ? held : null);
  const over = live === null;

  const replying = useFocusStore((state) => currentKey !== null && state.replyKey === currentKey);
  const expanded = useInboxUiStore(
    (state) => currentKey !== null && state.expandedKey === currentKey,
  );

  // An address that names nothing here: gone, or its machine can't say.
  const missing = shown === null && routeKey !== null && !returning;
  const goneAsk =
    missing && inboxItem !== undefined && boardAskState(board, inboxItem) !== "unknown"
      ? inboxItem
      : null;
  const goneRequest = missing && inboxRequest !== undefined && ready && requestThread !== null;

  const open = (row: FocusRow, waiting = inWait) =>
    row.kind === "item"
      ? openItem(row.row, { tab: "needs", replace: true, wait: waiting })
      : openEntry(row, "needs", { replace: true });
  const goTo = (search: { readonly inboxWait?: true }) =>
    navigate({ to: INBOX_PATH, search, replace: true });
  const openKey = (key: string | null, waiting = false) => {
    lastSeenAt = Date.now();
    const row = key === null ? undefined : focus.rows.get(key);
    closeChat();
    return row === undefined ? goTo({}) : open(row, waiting);
  };

  const adopted = unnamed && !returning ? currentKey : null;
  const toList = useRef(false);
  const activeSpace = useActiveSpaceViewKey();
  const [, setFilter] = useInboxFilter(activeSpace);
  const adopt = useStableCallback(() => {
    if (toList.current) return;
    const row = currentKey === null ? undefined : focus.rows.get(currentKey);
    if (row !== undefined) void open(row, false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bare address takes the first decision's, which answers, moves and a Space switch read from the route
  useEffect(() => {
    if (adopted !== null) adopt();
  }, [adopt, adopted]);
  const showList = async () => {
    // The list opens on its rows, not on the decision this address names.
    toList.current = true;
    closeChat();
    // All of them, as its label counts.
    setFilter(NO_INBOX_FILTER);
    setInboxSearch(inboxSearchKey(activeSpace, "needs"), null);
    await goTo({});
    useFocusStore.setState({ asList: true });
  };
  const leaveRequest = useStableCallback(() => void goTo({}));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an address of a request that is over goes to what is waiting now
  useEffect(() => {
    if (goneRequest && !returning) leaveRequest();
  }, [goneRequest, leaveRequest, returning]);

  const shownIn = useRef(spaceKey);
  const enterSpace = useStableCallback((entered: string) => {
    if (shownIn.current === entered) return;
    shownIn.current = entered;
    // A Space left on its Inbox is brought back to its own place by the sidebar.
    if (returning || routeKey === null || focus.rows.has(routeKey)) return;
    void goTo(inWait ? { inboxWait: true } : {});
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a Space not opened before keeps the address of the one it was entered from, whose decision isn't its own
  useEffect(() => enterSpace(spaceKey), [enterSpace, spaceKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one timer for how long today waits on a machine that doesn't answer
  useEffect(() => {
    if (!slow) return;
    const timer = setTimeout(() => useFocusStore.setState({ started: true }), SLOW_BOARD_MS);
    return () => clearTimeout(timer);
  }, [slow]);

  const startAgain = useStableCallback(() => {
    const away = Date.now() - lastSeenAt > NEW_SITTING_MS;
    lastSeenAt = Date.now();
    if (!away || replying || expanded || returning) return;
    writeFocusQueue(spaceKey, EMPTY_FOCUS_QUEUE);
    if (!inWait && routeKey !== null && focus.queue.order.includes(routeKey)) void goTo({});
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- coming back to the window after a while starts a new sitting, which only the document can tell
  useEffect(() => {
    if (lastSeenAt === 0) lastSeenAt = Date.now();
    startAgain();
    const onVisible = () => {
      if (document.visibilityState === "visible") startAgain();
      else lastSeenAt = Date.now();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [startAgain]);

  // The sitting as it can be gone through now: a row whose machine is away is stepped over.
  const shownQueue = (queue = readFocusQueue(spaceKey)) =>
    shownFocusQueue(queue, (key) => key === currentKey || focus.rows.has(key));
  const left = useRef(false);
  const advance = useStableCallback((key: string) => {
    // An answer can go through after the page, or the ask, was left: the user is elsewhere now.
    if (left.current || key !== currentKey || useInboxUiStore.getState().threadReturn !== null) {
      return;
    }
    const sent = readBoardSentAnswers()[key];
    if (sent !== undefined && Date.now() - Date.parse(sent.sentAt) < 60_000) {
      noteFocusSent(key);
    }
    if (answeredNow(key)) rewardFocusAnswer(key);
    dropSecondPress();
    // What its links opened was for this one.
    if (panelRef !== null) useRightPanelStore.getState().closeAllSurfaces(panelRef);
    useInboxUiStore.setState({ panelLink: null });
    if (inWait) {
      closeChat();
      void goTo({ inboxWait: true });
    } else void openKey(nextFocus(shownQueue(), key));
  });
  const closeReply = () => {
    // The same card stands where the chat was, scrolled as it was left.
    if (currentKey !== null) {
      armInboxScroll(readActiveSpaceViewKey(), inboxScrollPlace({ item: currentKey }));
    }
    useFocusStore.setState({ replyKey: null });
  };
  const back = useStableCallback(() => {
    if (expanded) useInboxUiStore.setState({ expandedKey: null });
    else if (replying) closeReply();
    else if (inWait) void goTo(routeKey === null ? {} : { inboxWait: true });
  });
  const step = useStableCallback((by: 1 | -1) => {
    if (currentKey === null) {
      if (!inWait) void openKey(today[0]?.key ?? null);
      return;
    }
    const keys = wait.map((row) => row.key);
    const place = keys.indexOf(currentKey);
    const next = inWait
      ? place < 0
        ? null
        : (keys[place + by] ?? null)
      : stepFocus(shownQueue(), currentKey, by);
    if (next !== null) void openKey(next, inWait);
  });
  const jump = useStableCallback((place: number) => {
    const row = today[place - 1];
    if (row !== undefined) void openKey(row.key);
  });
  const undo = useStableCallback(() => {
    const key = undoHeldAnswer();
    if (key !== null && !inWait) void openKey(key);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an answer still held goes out as its Space or this page leaves, where Undo no longer shows
  useEffect(
    () => releaseHeldAnswer,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- another Space is another page of answers
    [spaceKey],
  );
  const bringBack = useStableCallback((unsent: UnsentAnswer) => {
    // Something typed for the ask stays its draft, and the answer is only named.
    const drafted = hasInboxReply(unsent.key);
    if (!drafted) saveReply(unsent.key, unsent.answer);
    const row = focus.rows.get(unsent.key);
    toastManager.add({
      type: "info",
      title: gt`Your last answer wasn't sent`,
      description: drafted
        ? gt`T3 Code closed before “${{ answer: boardAnswerPreview(unsent.answer) }}” went out. Answer it again.`
        : gt`T3 Code closed before it went out. It is kept as a draft.`,
      ...(drafted ? { timeout: 0 } : {}),
      ...(row === undefined
        ? {}
        : {
            actionProps: {
              children: gt({ context: "opens the ask whose answer wasn't sent" })`Open`,
              onClick: () => void openKey(unsent.key),
            },
          }),
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an answer that hadn't gone out when the app closed comes back once
  useEffect(() => {
    if (!ready) return;
    const leaving = new AbortController();
    recoverUnsentAnswers(bringBack, leaving.signal);
    return () => leaving.abort();
  }, [bringBack, ready]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- answers, moves and keys outside this page act through it while it shows
  useLayoutEffect(() => {
    left.current = false;
    const unregister = registerFocusPage({ advance, back, step, undo, jump });
    return () => {
      left.current = true;
      unregister();
    };
  }, [advance, back, step, undo, jump]);

  const reply = useStableCallback(() => {
    if (shown === null) return;
    armInboxScroll(readActiveSpaceViewKey(), inboxScrollPlace({ item: shown.key }));
    useFocusStore.setState({ replyKey: shown.key });
    if (shown.kind === "item")
      requestWorkspaceFocus({ area: "composer", selector: '[contenteditable="true"]' });
    // The thread's own panel answers it without asking here first.
    else releaseHeldAnswer();
  });

  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    const page = pageRef.current;
    if (page === null) return;
    const platform = navigator.platform;
    if (covered !== null) {
      // The panel is in front: nothing answers what it covers, and Back uncovers it.
      if (!matchesInboxShortcut(event, inboxShortcuts, "back", platform)) return;
      const surface = page.parentElement;
      if (!inboxKeyActs(event, "back", inboxShortcuts, { router, surface })) return;
      event.preventDefault();
      setCovered(null);
      return;
    }
    const scope = { router, surface: page };
    const press = (id: InboxShortcutId, selector: string) => {
      const target = page.querySelector<HTMLElement>(selector);
      if (target === null || !inboxKeyActs(event, id, inboxShortcuts, scope)) return;
      event.preventDefault();
      // A held key is one press.
      if (!event.repeat) target.click();
    };
    const digit = inboxDigitFromEvent(event, inboxShortcuts, platform, "answer");
    if (digit !== null) {
      press("answer", `[data-focus-tray] [data-board-option="${digit}"]`);
      return;
    }
    const matches = (id: Exclude<InboxShortcutId, "answer" | "jumpToAsk">) =>
      matchesInboxShortcut(event, inboxShortcuts, id, platform);
    if (matches("reply")) press("reply", "[data-focus-tray] [data-focus-reply]");
    else if (matches("later")) press("later", "[data-focus-tray] [data-focus-later]");
    else if (matches("undo")) {
      // Not through its button: it works wherever the page shows, while an answer is held.
      if (heldEntry(useFocusOutbox.getState()) === null) return;
      if (!inboxKeyActs(event, "undo", inboxShortcuts, scope)) return;
      event.preventDefault();
      if (!event.repeat) undo();
    } else if (matches("unfold")) press("unfold", "[data-focus-evidence]");
    else if (matches("conversation")) press("conversation", "[data-focus-conversation]");
    else if (matches("back") && (expanded || replying || inWait)) {
      if (!inboxKeyActs(event, "back", inboxShortcuts, scope)) return;
      event.preventDefault();
      if (!event.repeat) back();
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the page's document keys, after a focused widget had its turn
  useEffect(() => {
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onKeyDown]);

  const panelShown = useRightPanelStore((state) => {
    if (panelRef === null) return false;
    const panel = selectThreadRightPanelState(state.byThreadKey, panelRef);
    return panel.isOpen && panel.surfaces.length > 0;
  });
  if (covered !== null && (!panelShown || covered.key !== currentKey)) setCovered(null);
  const maximized = covered !== null;
  const toggleMaximized = () =>
    setCovered(maximized ? null : { key: currentKey, width: pageRef.current?.offsetWidth ?? 0 });

  const connectBoard = () => void navigate({ to: "/settings/labs" });
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const queue = shownQueue(focus.queue);
  const following = nextFocus(queue, currentKey);
  const followingRow = following === null ? undefined : focus.rows.get(following);
  const nameOf = useFocusRowName();
  const idle =
    inWait || currentKey === null || !queue.order.includes(currentKey)
      ? null
      : followingRow === undefined
        ? gt`The last one for today`
        : gt({
            context: "names the decision after this one",
          })`Next: ${{ title: nameOf(followingRow) }}`;
  // A chat, the list and an ask that can't be read have no tray to offer it in.
  const undoHere = shown !== null ? replying || expanded : routeKey !== null || inWait;
  const otherUrgent = focus.urgent.filter((row) => row.key !== currentKey);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none [&_button:enabled]:cursor-pointer">
      <div className="relative flex min-h-0 flex-1">
        <div
          ref={pageRef}
          data-focus-page
          data-inbox-main
          inert={maximized}
          data-chat-column-maximized-away={maximized || undefined}
          className={cn(
            "@container/inbox flex min-h-0 min-w-0 flex-col bg-background",
            maximized ? "absolute inset-y-0 left-0 max-w-full opacity-0" : "flex-1",
          )}
          style={covered === null ? undefined : { width: covered.width }}
        >
          <WorkspacePageHeader electron={isElectron} className="relative bg-background">
            <WorkspaceBreadcrumb ariaLabel={gt`Inbox breadcrumb`} className="shrink-0">
              <WorkspaceBreadcrumbItem current>
                <h1 className="truncate">
                  {inWait
                    ? gt({ context: "the asks that aren't for today" })`Can wait`
                    : labels.needs}
                </h1>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
            {inWait || today.length === 0 || !ready ? null : (
              <FocusProgressLine
                focus={focus}
                queue={queue}
                current={currentKey}
                onOpen={(key) => void openKey(key)}
                onList={() => void showList()}
              />
            )}
            <div className="min-w-0 flex-1" />
            <div className="flex min-w-0 items-center gap-1 *:shrink-0 [-webkit-app-region:no-drag]">
              {undoHere ? (
                <span className="flex min-w-0 shrink! px-2 text-muted-foreground *:min-w-0 *:shrink">
                  <FocusUndoButton named />
                </span>
              ) : null}
              {otherUrgent.length === 0 || !ready ? null : (
                <Button size="xs" variant="ghost" onClick={() => void openKey(otherUrgent[0]!.key)}>
                  <Badge size="sm" variant="error">
                    {gt`${{ count: otherUrgent.length }} urgent`}
                  </Badge>
                </Button>
              )}
              {!ready ? null : inWait ? (
                <Button size="xs" variant="ghost-muted" onClick={() => void openKey(null)}>
                  <ArrowLeftIcon />
                  {today.length === 0
                    ? gt({ context: "back from the asks that can wait" })`Back`
                    : gt`${{ count: today.length }} for today`}
                </Button>
              ) : wait.length === 0 ? null : (
                <Button
                  size="xs"
                  variant="ghost-muted"
                  data-focus-wait
                  aria-label={gt`${{ count: wait.length }} can wait`}
                  onClick={() => {
                    closeChat();
                    void goTo({ inboxWait: true });
                  }}
                >
                  <ListTodoIcon />
                  <span className="@max-xl/inbox:hidden">{gt`${{ count: wait.length }} can wait`}</span>
                  <span className="hidden tabular-nums @max-xl/inbox:inline">{wait.length}</span>
                </Button>
              )}
              <BoardRefreshStatus board={board} onConnect={connectBoard} />
            </div>
          </WorkspacePageHeader>
          {leaving ? (
            <FocusGhost />
          ) : goneAsk !== null ? (
            <InboxFindAsk
              find={{ key: goneAsk, environmentId: null }}
              gone={goneAsk}
              all={all}
              board={board}
            />
          ) : shown !== null ? (
            shown.kind === "item" ? (
              <FocusAsk
                key={shown.key}
                row={shown.row}
                over={over}
                focus={focus}
                wait={inWait}
                idle={idle}
                panelRef={panelRef}
                replying={replying}
                expanded={expanded}
                onReply={reply}
                onCloseReply={closeReply}
                onReplyTo={setReplyTo}
                advance={advance}
              />
            ) : (
              <FocusThreadRequest
                key={shown.key}
                entry={shown.entry}
                over={over}
                idle={idle}
                last={today.length < 2}
                panelRef={panelRef}
                open={replying}
                onOpen={reply}
                onSkip={() => void openKey(nextFocus(shownQueue(), shown.key))}
                advance={advance}
              />
            )
          ) : missing && !goneRequest && ready ? (
            <FocusUnread
              refreshing={board.loading}
              onRetry={board.refresh}
              onNext={today.length === 0 ? null : () => void openKey(today[0]!.key)}
            />
          ) : !ready || routeKey !== null || adopted !== null ? (
            <FocusGhost />
          ) : inWait ? (
            <FocusWait
              key={spaceKey}
              focus={focus}
              onOpen={(row) => void open(row, row.kind === "item")}
            />
          ) : (
            <FocusEnd
              focus={focus}
              desks={data?.desks ?? []}
              onConnect={connectBoard}
              onWait={() => void goTo({ inboxWait: true })}
            />
          )}
        </div>
        {panelRef === null ? null : (
          <InboxRightPanel
            hostRef={panelRef}
            replyTo={replyTo}
            maximize={{ maximized, onToggle: toggleMaximized }}
          />
        )}
        <FocusAnswerFlash />
      </div>
    </SidebarInset>
  );
}

const refOf = (ref: { readonly environmentId: string; readonly threadId: string }) =>
  scopeThreadRef(EnvironmentId.make(ref.environmentId), ThreadId.make(ref.threadId));

/** One ask: its card over the tray, or over the reply that takes the tray's place. */
function FocusAsk(props: {
  readonly row: BoardItemRow;
  /** It left the Board while it was open. */
  readonly over: boolean;
  readonly focus: FocusModel;
  readonly wait: boolean;
  readonly idle: string | null;
  readonly panelRef: ScopedThreadRef | null;
  readonly replying: boolean;
  readonly expanded: boolean;
  readonly onReply: () => void;
  readonly onCloseReply: () => void;
  readonly onReplyTo: (key: string | null) => void;
  readonly advance: (key: string) => void;
}) {
  const gt = useGT();
  const titleId = useId();
  const { row, panelRef } = props;
  const entering = useFocusEntrance();
  const openItem = useOpenInboxItem();
  const destination = useAskDestination(row);
  const answer = useFocusAnswer(row, destination, () => props.advance(row.key));
  const { placed } = destination;
  const threadRef =
    answer.sent !== null ? refOf(answer.sent) : placed?.kind === "thread" ? refOf(placed) : null;
  const inChat = threadRef !== null && panelRef !== null && (props.replying || props.expanded);
  // With its thread gone the tray stands in for the reply until another place is picked.
  const docked = props.replying && threadRef === null && !(destination.gone && answer.open);
  const [dock, setDock] = useState<HTMLElement | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the field shows only once its place has mounted, and leaves the focus nowhere as it goes
  useEffect(() => {
    if (!docked || dock === null) return;
    dock.querySelector("textarea")?.focus({ preventScroll: true });
    return () =>
      focusArticle(document.getElementById(titleId)?.closest<HTMLElement>("article") ?? null);
  }, [dock, docked, titleId]);
  useMarkInboxAskRead(row);
  useInboxReplyHere(threadRef === null && !props.over ? row : null, null);
  const quotes = threadRef === null && answer.open && !props.over ? row.key : null;
  const { onReplyTo } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the panel beside the card which reply a file's quote goes to, for as long as the card shows
  useEffect(() => {
    onReplyTo(quotes);
    return () => onReplyTo(null);
  }, [onReplyTo, quotes]);

  const leaveReply = (event: ReactKeyboardEvent) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    props.onCloseReply();
  };
  const labels = boardItemAnswers(row.item).map((option) => option.label);
  const card = (
    <InboxAskScroll itemKey={row.key} className="chat-composer-lane min-h-0 flex-1 overflow-y-auto">
      <article
        ref={focusArticle}
        data-fork-inbox-card
        data-ask-message={askCitationMessageId(row)}
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(FOCUS_ARTICLE_CLASS, entering && "focus-enter")}
      >
        <FocusCard row={row} titleId={titleId} threadRef={undefined} panelRef={panelRef} />
        {answer.open && focusAnswersCut(labels) ? <FocusAnswerList labels={labels} /> : null}
      </article>
    </InboxAskScroll>
  );
  if (inChat) {
    return (
      <div className="relative flex min-h-0 flex-1 flex-col">
        <FocusBackButton />
        <FocusConversationButton itemKey={row.key} expanded={props.expanded} />
        <InboxSplitChat
          key={`${threadRef.environmentId}:${threadRef.threadId}`}
          threadRef={threadRef}
          hostRef={panelRef}
          itemKey={row.key}
          requestKey={null}
          fallback={
            <p className="chat-composer-lane pt-8 text-muted-foreground text-sm">
              {gt`Its thread is gone. Go back to pick another place for your answer.`}
            </p>
          }
        />
      </div>
    );
  }
  return (
    <div
      data-board-keys
      tabIndex={-1}
      className="relative flex min-h-0 flex-1 flex-col outline-none"
    >
      {threadRef === null || panelRef === null ? null : (
        <FocusConversationButton itemKey={row.key} expanded={false} />
      )}
      {card}
      {props.over ? (
        <FocusTray destination={null} actions={null} status={null}>
          <FocusTrayNote action={<FocusNextButton onNext={() => props.advance(row.key)} />}>
            {gt`This one closed while you had it open. Anything you typed is kept.`}
          </FocusTrayNote>
        </FocusTray>
      ) : docked ? (
        <div
          className="chat-composer-lane relative shrink-0"
          onKeyDown={leaveReply}
          // The field's own Escape stops at the card.
          onKeyDownCapture={(event) => {
            if (event.target instanceof HTMLTextAreaElement) leaveReply(event);
          }}
        >
          <div ref={setDock} />
          <BoardItemAnswer
            key={row.key}
            itemKey={row.key}
            item={row.item}
            desk={row.desk}
            markdownEnvironmentId={destination.environmentId}
            panelThreadRef={null}
            dock={dock}
            replyOnly
            onSent={() => props.advance(row.key)}
            onPickDestination={() =>
              void openItem(row, { replace: true, changed: true, wait: props.wait })
            }
          />
        </div>
      ) : (
        <FocusAskTray
          idle={props.idle}
          row={row}
          destination={destination}
          answer={answer}
          model={props.focus.all}
          place={inboxMovePlace(props.focus.all, row.key)}
          onReply={props.onReply}
          onRouted={() => void openItem(row, { replace: true, changed: true, wait: props.wait })}
          onNext={() => props.advance(row.key)}
        />
      )}
    </div>
  );
}

/** From a reply or a conversation back to the answers. */
function FocusBackButton() {
  const gt = useGT();
  return (
    <div className="absolute top-2 left-3 z-10">
      <InboxToolbarButton
        label={gt`Back to the answers`}
        shortcut="back"
        size="icon-xs"
        onClick={() => focusPageActions()?.back()}
      >
        <ArrowLeftIcon />
      </InboxToolbarButton>
    </div>
  );
}

/** Shows or hides the conversation behind an ask. */
function FocusConversationButton(props: { readonly itemKey: string; readonly expanded: boolean }) {
  const gt = useGT();
  return (
    <div className="absolute top-2 right-3 z-10">
      <InboxToolbarButton
        data-focus-conversation
        label={props.expanded ? gt`Hide conversation` : gt`Show full conversation`}
        shortcut="conversation"
        size="icon-xs"
        aria-expanded={props.expanded}
        onClick={() => toggleInboxConversation(props.itemKey)}
      >
        <MessagesSquareIcon />
      </InboxToolbarButton>
    </div>
  );
}

/** A thread's request over its tray, or answered in the thread itself. */
function FocusThreadRequest(props: {
  readonly entry: InboxRequestEntry;
  readonly over: boolean;
  readonly idle: string | null;
  readonly last: boolean;
  readonly panelRef: ScopedThreadRef | null;
  readonly open: boolean;
  readonly onOpen: () => void;
  readonly onSkip: () => void;
  readonly advance: (key: string) => void;
}) {
  const gt = useGT();
  const titleId = useId();
  const { entry, panelRef } = props;
  const entering = useFocusEntrance();
  const next = () => props.advance(entry.key);
  const request = useFocusRequest(entry, next);
  if (props.open && panelRef !== null && !props.over) {
    return (
      <div className="relative flex min-h-0 flex-1 flex-col">
        <FocusBackButton />
        <InboxSplitChat
          threadRef={scopeThreadRef(entry.thread.environmentId, entry.thread.id)}
          hostRef={panelRef}
          itemKey={null}
          requestKey={entry.key}
          fallback={
            <p className="chat-composer-lane pt-8 text-muted-foreground text-sm">
              {gt`Its thread is gone.`}
            </p>
          }
        />
      </div>
    );
  }
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <InboxAskScroll
        itemKey={entry.key}
        className="chat-composer-lane min-h-0 flex-1 overflow-y-auto"
      >
        <article
          ref={focusArticle}
          data-focus-request
          aria-labelledby={titleId}
          tabIndex={-1}
          className={cn(FOCUS_ARTICLE_CLASS, entering && "focus-enter")}
        >
          <FocusRequestCard entry={entry} titleId={titleId} request={request} />
        </article>
      </InboxAskScroll>
      <FocusRequestTray
        idle={props.idle}
        entry={entry}
        request={request}
        over={props.over}
        last={props.last}
        onOpen={props.onOpen}
        onSkip={props.onSkip}
        onNext={next}
      />
    </div>
  );
}

/** An address of an ask its machine can't show now. */
function FocusUnread(props: {
  readonly refreshing: boolean;
  readonly onRetry: () => void;
  readonly onNext: (() => void) | null;
}) {
  const gt = useGT();
  return (
    <Empty size="compact" className="flex-1">
      <EmptyMedia variant="icon">
        <TriangleAlertIcon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>{gt`This ask can't be read right now`}</EmptyTitle>
        <EmptyDescription>{gt`Its machine didn't answer. It opens here once it does.`}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={props.onRetry}>
            {gt`Try again`}
          </Button>
          {props.onNext === null ? null : (
            <Button size="sm" onClick={props.onNext}>
              {gt`Go to today`}
            </Button>
          )}
        </div>
      </EmptyContent>
    </Empty>
  );
}

const GHOST_LINES = ["w-40 h-3", "w-4/5 h-7", "w-full h-4", "w-11/12 h-4", "w-3/5 h-4"];

/** The card's and the tray's places, still, until the first decision is read. */
function FocusGhost() {
  const gt = useGT();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="chat-composer-lane min-h-0 flex-1 overflow-hidden">
        <div className={FOCUS_ARTICLE_CLASS}>
          <span className="sr-only" role="status">{gt`Loading the board…`}</span>
          {GHOST_LINES.map((line) => (
            <div key={line} aria-hidden className={cn("rounded-sm bg-muted-foreground/10", line)} />
          ))}
        </div>
      </div>
      <FocusTray destination={null} actions={null} status={null}>
        {null}
      </FocusTray>
    </div>
  );
}
