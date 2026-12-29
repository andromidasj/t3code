import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Option from "effect/Option";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, LayersIcon, MessagesSquareIcon } from "lucide-react";
import type { ReactNode } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { useThreadVisibleTurnItems, useThreadShell } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { useEnvironmentThread } from "~/state/threads";

import { plainBoardText, type BoardItemRow } from "./board.logic";
import {
  answerEnd,
  type DeskMovingEntry,
  type DeskMovingPart,
  type DeskMovingState,
} from "./frontDesk.logic";
import type { InboxRequestEntry } from "./inbox.logic";
import { InboxAskInPlace } from "./InboxItemView";
import { InboxListRow, InboxRowLines, InboxRowStatus } from "./InboxListRow";
import { useInboxRequestCard, useRequestWaits } from "./inboxRequests";
import { useAskThread } from "./InboxSplit";
import { Age, inboxThreadTitle } from "./InboxSidebar";
import { RUNNING_DOT_CLASS, RUNNING_TEXT_CLASS } from "./runningLook";
import { useOpenThread } from "./useInbox";

type AskInPlaceProps = Parameters<typeof InboxAskInPlace>[0];

/** An open ask, over the thread its answers go to. */
export function DeskAskBody(props: Omit<AskInPlaceProps, "threadRef">) {
  return <InboxAskInPlace {...props} threadRef={useAskThread(props.row)} />;
}

/** What a thread asks for, in words. Its controls are T3's own, in the message box. */
export function DeskRequestBody(props: { readonly entry: InboxRequestEntry }) {
  const gt = useGT();
  const { entry } = props;
  const { environmentId, id } = entry.thread;
  const waiting = useRequestWaits(scopeThreadRef(environmentId, id), entry.key);
  const openThread = useOpenThread();
  const card = useInboxRequestCard(entry.key);
  const partial = entry.title === null || card?.partial === true;
  const text = card?.text ?? entry.title;
  const hint = {
    approval:
      entry.title === null
        ? gt`It came without its details. Open the thread to see what it asks.`
        : partial
          ? gt`The message box can't show all it would approve. Open the thread to answer it.`
          : gt`Approve or decline it in the message box.`,
    question: gt`Answer it in the message box.`,
    plan: gt`Reply in the message box, or open the thread to read the whole plan.`,
    secret: gt`Open the thread to enter it.`,
    link: gt`Open the thread to link the machine.`,
    action: gt`Open the thread to see what it needs.`,
  }[entry.request];
  const elsewhere = waiting && (partial || !["approval", "question"].includes(entry.request));
  return (
    <>
      {text === null ? null : entry.request === "approval" ? (
        <code className="max-h-60 overflow-y-auto whitespace-pre-wrap font-mono text-xs leading-relaxed wrap-anywhere">
          {text.slice(0, 4000)}
        </code>
      ) : (
        <p className="whitespace-pre-wrap text-sm leading-relaxed wrap-anywhere">{text}</p>
      )}
      <p className="text-muted-foreground text-sm">
        {waiting ? hint : gt`This was already answered.`}
      </p>
      {elsewhere ? (
        <div>
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              void openThread(scopeThreadRef(entry.thread.environmentId, entry.thread.id))
            }
          >
            <ArrowUpRightIcon />
            {gt`Open thread`}
          </Button>
        </div>
      ) : null}
    </>
  );
}

/** The last thing the user said in a thread and the answer that came after it. */
function lastExchange(rows: ReturnType<typeof useThreadVisibleTurnItems>) {
  const answer = rows.findLast(
    ({ item }) => item.type === "assistant_message" && item.text.trim() !== "",
  )?.item;
  const question = rows.findLast(
    ({ item }) => item.type === "user_message" && item.text.trim() !== "",
  )?.item;
  return {
    answer: answer?.type === "assistant_message" ? answer.text : null,
    question: question?.type === "user_message" ? question.text : null,
  };
}

/** A thread's last exchange, loaded only while its row is open: what was asked, and how the answer ends. */
export function DeskReplyBody(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onConversation: () => void;
}) {
  const gt = useGT();
  const { threadRef } = props;
  const detail = useEnvironmentThread(threadRef.environmentId, threadRef.threadId);
  const { answer, question } = lastExchange(useThreadVisibleTurnItems(threadRef));
  const connected = useConnectedEnvironmentIds().includes(threadRef.environmentId);
  const shell = useThreadShell(threadRef);
  const end = answer === null ? null : answerEnd(answer);
  const loading = answer === null && Option.isNone(detail.error) && connected;
  return (
    <>
      {question === null ? null : (
        <p className="line-clamp-2 border-border border-s-2 ps-2.5 text-muted-foreground text-sm wrap-anywhere">
          <span className="sr-only">
            <T context="before the user's own last message, for screen readers">You said:</T>{" "}
          </span>
          {plainBoardText(question)}
        </p>
      )}
      {end !== null ? (
        <div data-desk-answer className="min-w-0 text-sm">
          {end.cut ? (
            <Button
              size="xs"
              variant="ghost-muted"
              className="-ms-2 mb-1"
              onClick={props.onConversation}
            >
              <MessagesSquareIcon />
              {gt`Show the whole answer`}
            </Button>
          ) : null}
          <ChatMarkdown
            text={end.text}
            cwd={shell?.worktreePath ?? undefined}
            environmentId={threadRef.environmentId}
            threadRef={threadRef}
          />
        </div>
      ) : loading ? (
        <div role="status" aria-label={gt`Loading the reply`} className="flex flex-col gap-2 py-1">
          <Skeleton className="h-3.5 w-11/12" />
          <Skeleton className="h-3.5 w-3/5" />
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">
          {connected
            ? gt`Could not load this reply. Open the thread to read it.`
            : gt`This machine is offline, so its reply can't load yet.`}
        </p>
      )}
    </>
  );
}

export function useMovingLabels(): Readonly<Record<DeskMovingState, string>> {
  const gt = useGT();
  return {
    failed: gt({ context: "work a bot was doing" })`Failed`,
    stalled: gt({ context: "work a bot was doing that has stopped moving" })`Stalled`,
    waiting: gt({ context: "a bot's thread that has a question for the user" })`Waiting on you`,
    working: gt({ context: "work a bot is doing" })`Working`,
  };
}

function MovingState(props: { readonly state: DeskMovingState }) {
  const labels = useMovingLabels();
  return (
    <span
      className={
        props.state === "failed"
          ? "text-destructive-foreground"
          : props.state === "working"
            ? RUNNING_TEXT_CLASS
            : "text-warning-foreground"
      }
    >
      {labels[props.state]}
    </span>
  );
}

const STATE_DOT: Readonly<Record<DeskMovingState, string>> = {
  failed: "bg-destructive",
  stalled: "bg-warning",
  waiting: "bg-warning",
  working: RUNNING_DOT_CLASS,
};

/** One effort at work: how many things are on it, how they stand and its pull requests. */
export function DeskMovingRow(props: {
  readonly entry: DeskMovingEntry;
  readonly index: number;
  readonly source: string;
  readonly shown: boolean;
  readonly expanded: boolean;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { entry } = props;
  const { parts, pulls } = entry;
  const title = inboxThreadTitle(plainBoardText(entry.title), gt);
  const checks =
    pulls.failing > 0
      ? gt`${{ count: pulls.failing }} failing checks`
      : pulls.pending > 0
        ? gt`checks running`
        : pulls.passing > 0
          ? gt`checks passing`
          : null;
  const details = [
    parts.length === 1 ? null : gt`${{ count: parts.length }} lanes`,
    pulls.open === 0
      ? null
      : pulls.open === 1
        ? gt`1 open pull request`
        : gt`${{ count: pulls.open }} open pull requests`,
    checks,
  ].filter((part) => part !== null);
  return (
    <InboxListRow
      entryKey={entry.key}
      title={title}
      index={props.index}
      shown={props.shown}
      expanded={props.expanded}
      onOpen={props.onOpen}
    >
      <InboxRowLines
        glyph={LayersIcon}
        title={title}
        source={props.source}
        sourceColor={null}
        summary={details.join(" · ")}
        status={
          <InboxRowStatus>
            <MovingState state={entry.state} />
          </InboxRowStatus>
        }
        at={entry.at}
      />
    </InboxListRow>
  );
}

const PART_CLASS =
  "flex min-h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-sm outline-none";

/** An open effort's lanes, each of which the message box can write to, then its pull requests. */
export function DeskMovingBody(props: {
  readonly entry: DeskMovingEntry;
  /** The thread the message box writes to, as a scoped thread key; null for none here. */
  readonly target: string | null;
  readonly panelRef: ScopedThreadRef;
  readonly onChoose: (part: DeskMovingPart) => void;
  /** An answered ask at work here, opened under its line. */
  readonly ask: { readonly key: string; readonly body: ReactNode } | null;
}) {
  const gt = useGT();
  const labels = useMovingLabels();
  const { environments } = useEnvironments();
  const { entry, panelRef } = props;
  const machineOf = (part: DeskMovingPart) => {
    const id = part.kind === "thread" ? part.thread.environmentId : partDesk(part)?.environmentId;
    return environments.find((environment) => environment.environmentId === id)?.label ?? "";
  };
  // Its row names the machine; its lanes do when they run on more than one.
  const severalMachines = new Set(entry.parts.map(machineOf)).size > 1;
  const links = new Map(
    entry.parts.flatMap((part) =>
      part.kind === "thread"
        ? part.thread.pullRequests
            .filter((link) => link.snapshot?.state === "open")
            .map((link) => [link.url, { link, thread: part.thread }] as const)
        : [],
    ),
  );
  return (
    <>
      <ul className="flex flex-col gap-0.5">
        {entry.parts.map((part) => {
          const current = part.key === props.target || part.key === props.ask?.key;
          const content = (
            <>
              <span
                aria-hidden
                className={cn("size-1.5 shrink-0 rounded-full", STATE_DOT[part.state])}
              />
              <span className="min-w-0 flex-1 truncate">
                {inboxThreadTitle(plainBoardText(part.title), gt)}
              </span>
              <span className="max-w-2/5 shrink-0 truncate text-muted-foreground text-xs">
                {[labels[part.state], severalMachines ? machineOf(part) : ""]
                  .filter((text) => text !== "")
                  .join(" · ")}
              </span>
              <span className="min-w-12 shrink-0 whitespace-nowrap text-right text-muted-foreground text-xs tabular-nums">
                {part.at === null ? null : <Age at={part.at} />}
              </span>
            </>
          );
          return (
            <li key={part.key}>
              {/* A job in a desk's feed takes no message of its own. */}
              {part.kind === "run" ? (
                <div className={PART_CLASS}>{content}</div>
              ) : (
                <button
                  type="button"
                  data-desk-lane={part.key}
                  aria-current={current || undefined}
                  onClick={() => props.onChoose(part)}
                  className={cn(
                    PART_CLASS,
                    "cursor-pointer hover:bg-accent/60 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset",
                    current && "bg-accent",
                  )}
                >
                  {content}
                </button>
              )}
              {props.ask?.key === part.key ? (
                <div className="px-2 py-2">{props.ask.body}</div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {links.size === 0 ? null : (
        <ul aria-label={gt`Pull requests`} className="flex flex-col gap-0.5">
          {[...links.values()].map(({ link, thread }) => (
            <li key={link.url}>
              <button
                type="button"
                onClick={() =>
                  useRightPanelStore.getState().openPullRequest(panelRef, {
                    ...(thread.environmentId === panelRef.environmentId
                      ? {}
                      : { environmentId: thread.environmentId }),
                    projectId: thread.projectId,
                    host: link.host,
                    repository: link.repository,
                    number: link.number,
                    url: link.url,
                  })
                }
                className={cn(
                  PART_CLASS,
                  "cursor-pointer hover:bg-accent/60 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset",
                )}
              >
                <PullRequestGlyph.pullRequest
                  aria-hidden
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 flex-1 truncate">{link.snapshot?.title ?? link.url}</span>
                <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                  #{link.number}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const partDesk = (part: DeskMovingPart): BoardItemRow["desk"] | null =>
  part.kind === "run" ? part.entry.desk : part.kind === "ask" ? part.entry.row.desk : null;
