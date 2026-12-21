import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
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
import { useEffect, useRef } from "react";

import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { toastManager } from "~/components/ui/toast";
import { useStableCallback } from "~/hooks/useStableCallback";
import { openAssistantCitation } from "~/lib/assistantCitationNavigation";
import {
  useThreadHistory,
  useThreadShell,
  useThreadStatus,
  useThreadVisibleTurnItems,
} from "~/state/entities";

import { boardItemDomain, parseBoardItemKey, plainBoardText } from "./board.logic";
import { boardAnswerMessage } from "./boardAnswer.logic";
import { toastBoardSendFailure, useSendBoardAnswer } from "./boardAnswerSend";
import { retireBoardSentAnswer, reviseBoardSentAnswer } from "./boardSentAnswers";
import { useForkSettings } from "./forkSettings";
import {
  closedAskEvidence,
  closedAskThread,
  inboxClosedState,
  type InboxClosedAsk,
  type InboxClosedState,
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
} from "./inboxView";
import { useOpenThread } from "./useInbox";

/** Opens a closed ask in the main panel, or Recently closed's list with none. */
export function useOpenClosedAsk() {
  const navigate = useNavigate();
  return (key: string | null, replace = false) =>
    void navigate({
      to: INBOX_PATH,
      search: { ...inboxTabSearch("closed"), ...(key === null ? {} : { inboxClosed: key }) },
      replace,
    });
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
    <span data-inbox-closed-state={props.state} className="text-muted-foreground text-xs">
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

/** The Inbox page's main column, where a closed ask's bare arrows and Escape act. */
const INBOX_MAIN_COLUMN = "[data-inbox-main]";

/**
 * A closed ask in the main panel, read-only, as an open ask shows: what was answered and when,
 * what the bot said next, Show in thread on the answer itself, and Reopen. ↑↓ step through
 * Recently closed's asks; Escape goes back to the list. `pending` while the Board that would list
 * it hasn't fully answered, so a missing ask may still come.
 */
export function InboxClosedAskPanel(props: {
  readonly entry: InboxClosedAsk | null;
  readonly sequence: ReadonlyArray<InboxClosedAsk>;
  readonly pending: boolean;
}) {
  const gt = useGT();
  const { entry, sequence } = props;
  const router = useRouter();
  const openClosed = useOpenClosedAsk();
  const openThread = useOpenThread();
  const navigate = useNavigate();
  const sendAnswer = useSendBoardAnswer();
  const { inboxShortcuts } = useForkSettings();
  const ref = useRef<HTMLDivElement>(null);
  const thread = entry === null ? null : closedAskThread(entry);
  const threadRef = closedRef(thread);
  const shell = useThreadShell(threadRef);
  const items = useThreadVisibleTurnItems(threadRef);
  const threadStatus = useThreadStatus(threadRef);
  const history = useThreadHistory(threadRef);
  const itemId = entry === null ? null : (parseBoardItemKey(entry.key)?.itemId ?? null);
  const evidence =
    itemId === null || entry === null
      ? ({ kind: "none" } as const)
      : closedAskEvidence(items, itemId, entry.answer);
  const state = entry === null ? null : inboxClosedState(entry, shell);
  const answered =
    evidence.kind === "located" || evidence.kind === "unlocated" ? evidence.answer : null;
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
  const index = entry === null ? -1 : sequence.findIndex((ask) => ask.key === entry.key);
  const step = (by: 1 | -1) => sequence[index + by] ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stores the open closed ask as Recently closed's selection, where its list puts focus once it closes
  useEffect(() => {
    if (entry !== null && index >= 0) rememberInboxFocus("closed", entry.key, index);
  }, [entry, index]);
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
      (inMain || move === "previous" || move === "next") &&
      inboxKeyActs(event, move, inboxShortcuts, scope)
    ) {
      event.preventDefault();
      event.stopPropagation();
      const next = step(move === "listUp" || move === "previous" ? -1 : 1);
      if (next !== null) openClosed(next.key, true);
      return;
    }
    if (
      inMain &&
      matchesInboxShortcut(event, inboxShortcuts, "back", platform) &&
      inboxKeyActs(event, "back", inboxShortcuts, scope)
    ) {
      event.preventDefault();
      openClosed(null);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the panel's document keys: step through the closed asks, and back to the list
  useEffect(() => {
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onKeyDown]);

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
    // The citation path pages the thread's history to the message, and says so if it's gone.
    const text = boardAnswerMessage(itemId, answered.text);
    const quote = (text.split(/\r?\n/, 1)[0] ?? "").trim().slice(0, 500);
    openAssistantCitation(
      navigate,
      {
        version: 1,
        environmentId: EnvironmentId.make(target.environmentId),
        threadId: ThreadId.make(target.threadId),
        messageId: MessageId.make(messageId),
        text: quote,
        start: 0,
        end: quote.length,
        prefix: "",
        suffix: "",
      },
      null,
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
  const steps = [
    { id: "previous", target: step(-1), icon: <ArrowUpIcon />, key: "listUp" },
    { id: "next", target: step(1), icon: <ArrowDownIcon />, key: "listDown" },
  ] as const;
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
          <span className="inline-flex items-center gap-0.5">
            {position === 0 ? null : (
              <span
                data-inbox-ask-position
                className="px-1.5 text-muted-foreground text-xs tabular-nums"
              >
                {gt({ context: "an open ask's place in its list" })`${{ position }} of ${{
                  count: sequence.length,
                }}`}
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
                  aria-label={id === "previous" ? gt`Previous ask` : gt`Next ask`}
                  aria-keyshortcuts={inboxAriaKeyShortcut(inboxShortcuts, key, navigator.platform)}
                  onClick={() => {
                    if (target !== null) openClosed(target.key, true);
                  }}
                >
                  {icon}
                  {/* The arrow keys need no hint beside their own arrow. */}
                  {label === null || label === "↑" || label === "↓" ? null : <Kbd>{label}</Kbd>}
                </Button>
              );
            })}
          </span>
        </div>
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-xs/5">
          {entry.summary === "" ? null : (
            <p className="text-sm leading-relaxed">{plainBoardText(entry.summary)}</p>
          )}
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
                <p className="text-sm">{answered.text}</p>
              </>
            )}
          </section>
          {answered === null ? null : (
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
