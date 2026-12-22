import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  BotIcon,
  MessageSquareTextIcon,
  Undo2Icon,
} from "lucide-react";
import { useEffect, useRef, type RefObject } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { toastManager } from "~/components/ui/toast";
import { useStableCallback } from "~/hooks/useStableCallback";
import {
  useThreadHistory,
  useThreadShell,
  useThreadStatus,
  useThreadVisibleTurnItems,
} from "~/state/entities";

import { AskRounds } from "./AskTurns";
import { askRounds } from "./askTurns.logic";
import {
  boardItemDomain,
  parseBoardItemKey,
  plainBoardText,
  rewriteBoardThreadLinks,
} from "./board.logic";
import { boardAnswerMessage, readableBoardAnswer } from "./boardAnswer.logic";
import { toastBoardSendFailure, useSendBoardAnswer } from "./boardAnswerSend";
import { retireBoardSentAnswer, reviseBoardSentAnswer } from "./boardSentAnswers";
import { useForkSettings } from "./forkSettings";
import {
  closedAskEvidence,
  closedAskThread,
  inboxClosedState,
  type InboxClosedAsk,
  type InboxClosedState,
  type InboxTab,
} from "./inbox.logic";
import { inboxKeyActs } from "./inboxKeys";
import {
  inboxAriaKeyShortcut,
  inboxShortcutLabel,
  matchesInboxShortcut,
} from "./inboxShortcuts.logic";
import { Age } from "./InboxSidebar";
import {
  INBOX_PATH,
  inboxTabSearch,
  readActiveSpaceViewKey,
  rememberInboxFocus,
  useInboxSplit,
} from "./inboxView";
import { countSplitOpen } from "./inboxUiStore";
import { showMessageInThread, useOpenThread } from "./useInbox";

/** Opens a closed ask in the main panel, or Recently closed's list with none. */
export function useOpenClosedAsk() {
  const navigate = useNavigate();
  return (key: string | null, replace = false) => {
    if (key !== null) countSplitOpen();
    void navigate({
      to: INBOX_PATH,
      search: { ...inboxTabSearch("closed"), ...(key === null ? {} : { inboxClosed: key }) },
      replace,
    });
  };
}

const closedRef = (thread: { readonly environmentId: string; readonly threadId: string } | null) =>
  thread === null
    ? null
    : scopeThreadRef(EnvironmentId.make(thread.environmentId), ThreadId.make(thread.threadId));

/** A closed ask's state, from the thread's shell alone, as its row and card both show it. */
export function useClosedAskState(entry: InboxClosedAsk): InboxClosedState {
  return inboxClosedState(entry, useThreadShell(closedRef(closedAskThread(entry))));
}

export function ClosedStateLabel(props: { state: InboxClosedState }) {
  const gt = useGT();
  const label = {
    bot: gt`Closed by the bot`,
    going: gt({ context: "a closed ask whose thread is still working" })`Still going`,
    noReply: gt({ context: "a closed ask whose thread hasn't replied" })`No reply`,
    done: gt({ context: "a closed ask the bot finished" })`Done`,
  }[props.state];
  return (
    <span data-inbox-closed-state={props.state} className="text-muted-foreground">
      {label}
    </span>
  );
}

/** The first few lines of a reply, as plain text. */
const replyExcerpt = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => plainBoardText(line.replace(/^\s*(?:#+|[-*>]|\d+\.)\s+/, "")).trim())
    .filter((line) => line !== "")
    .slice(0, 3)
    .join("\n");

/** The Inbox page's main column, where an open panel's bare arrows and Escape act. */
const INBOX_MAIN_COLUMN = "[data-inbox-main]";

/**
 * An open panel's place in its tab's list and its document keys: ↑↓ and Previous/Next step
 * through `sequence` with `open` (from outside it, Next opens its first row), Escape goes back to
 * the list, and the open row is kept as the tab's selection, where the list puts focus once the
 * panel closes. In the Split layout ↑↓ are the list's beside it, and the panel has Escape.
 */
export function useInboxSequenceKeys<T extends { readonly key: string }>(props: {
  readonly tab: InboxTab;
  readonly entryKey: string | null;
  readonly sequence: ReadonlyArray<T>;
  readonly open: (entry: T) => void;
  readonly back: () => void;
  readonly ref: RefObject<HTMLElement | null>;
}) {
  const { tab, entryKey, sequence, ref } = props;
  const router = useRouter();
  const split = useInboxSplit();
  const { inboxShortcuts } = useForkSettings();
  const index = entryKey === null ? -1 : sequence.findIndex((entry) => entry.key === entryKey);
  const step = (by: 1 | -1): T | null => sequence[index + by] ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stores the open row as its tab's selection, where its list puts focus once the panel closes
  useEffect(() => {
    if (entryKey !== null && index >= 0) rememberInboxFocus(tab, entryKey, index);
  }, [entryKey, index, tab]);
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    const platform = navigator.platform;
    const scope = { router, surface: ref.current };
    // The bare keys belong to what has focus: the right panel's arrows scroll it.
    const target = event.target instanceof Node ? event.target : null;
    const inMain =
      target === null ||
      target === document.body ||
      (ref.current?.closest(INBOX_MAIN_COLUMN)?.contains(target) ?? false);
    const move = (["listUp", "listDown", "previous", "next"] as const).find((id) =>
      matchesInboxShortcut(event, inboxShortcuts, id, platform),
    );
    if (
      move !== undefined &&
      ((inMain && !split) || move === "previous" || move === "next") &&
      inboxKeyActs(event, move, inboxShortcuts, scope)
    ) {
      event.preventDefault();
      event.stopPropagation();
      const next = step(move === "listUp" || move === "previous" ? -1 : 1);
      if (next !== null) props.open(next);
      return;
    }
    if (
      inMain &&
      !split &&
      matchesInboxShortcut(event, inboxShortcuts, "back", platform) &&
      inboxKeyActs(event, "back", inboxShortcuts, scope)
    ) {
      event.preventDefault();
      props.back();
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the panel's document keys: step through its list, and back to it
  useEffect(() => {
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onKeyDown]);
  return { index, step };
}

/** An open panel's "2 of 5" and its ↑ and ↓ buttons, with their keys as hints. */
export function InboxSequenceSteps<T extends { readonly key: string }>(props: {
  readonly index: number;
  readonly step: (by: 1 | -1) => T | null;
  readonly open: (entry: T) => void;
  readonly positionLabel: string;
  readonly previousLabel: string;
  readonly nextLabel: string;
}) {
  const { inboxShortcuts } = useForkSettings();
  const split = useInboxSplit();
  const steps = [
    {
      id: "previous",
      target: props.step(-1),
      icon: <ArrowUpIcon />,
      key: split ? "previous" : "listUp",
    },
    {
      id: "next",
      target: props.step(1),
      icon: <ArrowDownIcon />,
      key: split ? "next" : "listDown",
    },
  ] as const;
  return (
    <span className="inline-flex items-center gap-0.5">
      {props.index < 0 ? null : (
        <span data-inbox-ask-position className="px-1.5 text-muted-foreground text-xs tabular-nums">
          {props.positionLabel}
        </span>
      )}
      {steps.map(({ id, target, icon, key }) => {
        const label = inboxShortcutLabel(inboxShortcuts, key, navigator.platform);
        return (
          <Button
            key={id}
            size="xs"
            variant="ghost-muted"
            disabled={target === null}
            aria-label={id === "previous" ? props.previousLabel : props.nextLabel}
            aria-keyshortcuts={inboxAriaKeyShortcut(inboxShortcuts, key, navigator.platform)}
            onClick={() => {
              if (target !== null) props.open(target);
            }}
          >
            {icon}
            {/* The arrow keys need no hint beside their own arrow. */}
            {label === null || label === "↑" || label === "↓" ? null : <Kbd>{label}</Kbd>}
          </Button>
        );
      })}
    </span>
  );
}

/**
 * A closed ask in the main panel, read-only, as an open ask shows: what was answered and when,
 * what the bot said next, Show in thread on the answer itself, and Reopen. ↑↓ step through
 * Recently closed's asks; Escape goes back to the list. `pending` while the Board that would list
 * it hasn't fully answered, so a missing ask may still come.
 */
export function InboxClosedAskPanel(props: {
  readonly entry: InboxClosedAsk | null;
  /** Recently closed's asks and runs, which its steps open. */
  readonly sequence: ReadonlyArray<{ readonly key: string }>;
  readonly pending: boolean;
}) {
  const gt = useGT();
  const { entry, sequence } = props;
  const router = useRouter();
  const openClosed = useOpenClosedAsk();
  const openThread = useOpenThread();
  const navigate = useNavigate();
  const sendAnswer = useSendBoardAnswer();
  const ref = useRef<HTMLDivElement>(null);
  const thread = entry === null ? null : closedAskThread(entry);
  const threadRef = closedRef(thread);
  const shell = useThreadShell(threadRef);
  const items = useThreadVisibleTurnItems(threadRef);
  const threadStatus = useThreadStatus(threadRef);
  const history = useThreadHistory(threadRef);
  const itemId = entry === null ? null : (parseBoardItemKey(entry.key)?.itemId ?? null);
  const rounds = askRounds(entry?.turns ?? []);
  // A history says what was sent and what came of it, so the thread needn't.
  const evidence =
    itemId === null || entry === null || rounds.length > 0
      ? ({ kind: "none" } as const)
      : closedAskEvidence(items, itemId, entry.answer);
  const state = entry === null ? null : inboxClosedState(entry, shell);
  const answered =
    evidence.kind === "located" || evidence.kind === "unlocated"
      ? evidence.answer
      : rounds.length > 0
        ? (entry?.answer ?? null)
        : null;
  // Until the thread's history settles, the answer's message may just not have arrived.
  const loading =
    threadRef !== null &&
    evidence.kind === "unlocated" &&
    ((threadStatus !== "live" && threadStatus !== "deleted") || history.loading);
  // Only a verified answer routes to its own thread; otherwise the done row's thread.
  const target = entry === null ? null : answered === null ? entry.thread : thread;
  const revision =
    evidence.kind === "withdrawn"
      ? null
      : evidence.kind === "located" && evidence.revised !== null
        ? evidence.revised
        : undefined;
  const receiptKey = entry?.answer == null ? null : entry.key;
  const receiptAt = entry?.answer?.at ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the thread records what was sent: a queued answer edited after sending updates this Mac's receipt (or drops it once it answers nothing here), so its row says the same
  useEffect(() => {
    if (receiptKey === null || receiptAt === null || revision === undefined) return;
    reviseBoardSentAnswer(receiptKey, receiptAt, revision);
  }, [receiptKey, receiptAt, revision]);
  const { index, step } = useInboxSequenceKeys({
    tab: "closed",
    entryKey: entry?.key ?? null,
    sequence,
    open: (next) => openClosed(next.key, true),
    back: () => openClosed(null),
    ref,
  });

  const showInThread = () => {
    if (target === null || entry === null || itemId === null) return;
    if (answered === null) {
      void openThread(target);
      return;
    }
    const { messageId } = answered;
    if (messageId === null) {
      void openThread(target);
      toastManager.add({
        type: "warning",
        title: gt`Couldn't find your answer in this thread.`,
        description: gt`It may be further back than this thread has loaded.`,
      });
      return;
    }
    showMessageInThread(
      navigate,
      scopeThreadRef(EnvironmentId.make(target.environmentId), ThreadId.make(target.threadId)),
      messageId,
      boardAnswerMessage(itemId, answered.text),
    );
  };
  const reopen = async () => {
    if (entry === null || target === null || itemId === null) return;
    const spaceId = readActiveSpaceViewKey();
    const result = await sendAnswer({
      itemKey: entry.key,
      item: { id: itemId, ask: entry.ask },
      target: { kind: "thread", ...target },
      // oxlint-disable-next-line t3code/no-untranslated-copy -- the bot desks' Board protocol, never shown
      text: "Reopen",
    });
    if (result.kind === "sent") {
      if (entry.answer !== null) retireBoardSentAnswer(entry.key, entry.answer.at, result.sentAt);
      toastManager.add({
        type: "success",
        title: gt`Asked the bot to reopen it.`,
        description: gt`It comes back to Needs you once its desk reopens it.`,
      });
      // Only while this Space still shows this closed ask: a step or switch meanwhile stays put.
      const { location } = router.state;
      if (
        readActiveSpaceViewKey() === spaceId &&
        location.pathname === INBOX_PATH &&
        location.search.inboxClosed === entry.key
      ) {
        openClosed(null);
      }
      return;
    }
    toastBoardSendFailure(result, gt);
  };

  if (entry === null) {
    return (
      <div ref={ref} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto px-4 outline-none">
        <div className="chat-content-lane flex flex-col items-start gap-2 py-4">
          <p className="text-muted-foreground text-sm">
            {props.pending ? gt`Loading the board…` : gt`This ask is no longer in Recently closed.`}
          </p>
          {props.pending ? null : (
            <Button size="xs" variant="outline" onClick={() => openClosed(null)}>
              <ArrowLeftIcon />
              {gt`Back to Recently closed`}
            </Button>
          )}
        </div>
      </div>
    );
  }
  const domain = boardItemDomain(entry.desk, { domain: entry.domain });
  const excerpt =
    evidence.kind === "located" && evidence.reply !== null ? replyExcerpt(evidence.reply) : "";
  const pendingLabel = gt({ context: "a closed ask's thread history is still loading" })`Loading…`;
  const position = index + 1;
  return (
    <div ref={ref} className="min-h-0 flex-1 overflow-y-auto px-4">
      <article
        data-inbox-closed-card
        tabIndex={-1}
        aria-label={gt`Closed ask`}
        className="chat-content-lane flex flex-col gap-3 py-4 outline-none"
      >
        <header className="flex min-w-0 flex-col gap-1">
          <h2 className="font-semibold text-base leading-snug">{plainBoardText(entry.ask)}</h2>
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-muted-foreground text-xs">
            {domain === null ? null : (
              <>
                <span>{domain.label}</span>
                <span aria-hidden>·</span>
              </>
            )}
            <span>
              {gt({ context: "when a closed ask closed, before a relative time" })`Closed`}{" "}
              <Age at={entry.at} />
            </span>
            <span aria-hidden>·</span>
            <span className="truncate">
              {gt({
                context: "inbox item header, followed by the name of the bot desk it came from",
              })`from ${{ desk: entry.desk.name }}`}
            </span>
          </div>
        </header>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="xs"
            variant="outline"
            disabled={target === null || (loading && answered?.messageId === null)}
            onClick={showInThread}
          >
            <MessageSquareTextIcon />
            {answered === null ? gt`Open thread` : gt`Show in thread`}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={target === null || itemId === null}
            onClick={() => void reopen()}
          >
            <Undo2Icon />
            {gt({ context: "move a closed ask back to Needs you" })`Reopen`}
          </Button>
          <InboxSequenceSteps
            index={index}
            step={step}
            open={(next) => openClosed(next.key, true)}
            positionLabel={gt({ context: "an open ask's place in its list" })`${{ position }} of ${{
              count: sequence.length,
            }}`}
            previousLabel={gt`Previous ask`}
            nextLabel={gt`Next ask`}
          />
        </div>
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-xs/5">
          {entry.summary === "" ? null : (
            <p className="text-sm leading-relaxed">{plainBoardText(entry.summary)}</p>
          )}
          {rounds.length === 0 ? null : (
            <section
              data-inbox-closed-rounds
              aria-label={gt`Rounds`}
              className="border-border border-t pt-3 first:border-t-0 first:pt-0"
            >
              <AskRounds
                rounds={rounds}
                deskName={entry.desk.name}
                renderMarkdown={(text, inline) => (
                  <ChatMarkdown
                    inline={inline ?? false}
                    text={rewriteBoardThreadLinks(text)}
                    cwd={undefined}
                    environmentId={
                      entry.desk.environmentId == null
                        ? undefined
                        : EnvironmentId.make(entry.desk.environmentId)
                    }
                    boardItemCards={false}
                  />
                )}
              />
            </section>
          )}
          {rounds.length > 0 ? null : (
            <section
              data-inbox-closed-answer
              aria-label={gt`Your answer`}
              className="flex flex-col gap-1 border-border border-t pt-3 first:border-t-0 first:pt-0"
            >
              {answered === null ? (
                <p className="flex items-center gap-1.5 text-muted-foreground text-sm">
                  <BotIcon aria-hidden className="size-3.5 shrink-0" />
                  {gt`Closed by the bot`}
                </p>
              ) : (
                <>
                  <p className="font-medium text-2xs text-muted-foreground uppercase tracking-wide">
                    {gt`You answered`}
                    {" · "}
                    <Age at={answered.at} />
                  </p>
                  <p className="whitespace-pre-line text-sm wrap-anywhere">
                    {readableBoardAnswer(answered.text)}
                  </p>
                </>
              )}
            </section>
          )}
          {answered === null || rounds.length > 0 ? null : (
            <section
              data-inbox-closed-next
              aria-label={gt`What happened next`}
              className="flex flex-col gap-1 border-border border-t pt-3"
            >
              <p className="font-medium text-2xs text-muted-foreground uppercase tracking-wide">
                {gt`What happened next`}
              </p>
              {excerpt !== "" ? (
                <p className="line-clamp-4 whitespace-pre-line text-muted-foreground text-sm">
                  {excerpt}
                </p>
              ) : (
                <p className="text-muted-foreground text-sm">
                  {evidence.kind === "located"
                    ? state === "going"
                      ? gt({ context: "a closed ask whose thread is still working" })`Still going`
                      : state === "done"
                        ? gt({
                            context: "a closed ask whose answer's turn ended with no reply",
                          })`Finished without a reply`
                        : gt`No reply yet`
                    : loading
                      ? pendingLabel
                      : gt`Not in what this thread has loaded. Show in thread finds it.`}
                </p>
              )}
            </section>
          )}
        </div>
      </article>
    </div>
  );
}
