import { T, useGT } from "gt-react";
import { BotIcon, CheckIcon, ChevronRightIcon, MinusIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { cn } from "~/lib/utils";

import {
  askOpenRound,
  askReply,
  askSentMessage,
  parseAskReply,
  type AskPoint,
  type AskRound,
} from "./askTurns.logic";
import { plainBoardText } from "./board.logic";
import { boardAnswerPreview } from "./boardAnswer.logic";
import type { BoardDesk, BoardItem, BoardTurnEntry } from "./boardData";
import { SentAnswerLink, SentTime } from "./SentAnswerLink";

export type RenderMarkdown = (text: string, inline?: boolean) => ReactNode;

const MESSAGE_LINK_CLASS =
  "rounded-sm underline decoration-muted-foreground/40 underline-offset-2 outline-none hover:text-foreground hover:decoration-current focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring";

/** Opens the chat at one of the user's messages; plain text for one with no thread recorded. */
function MessageLink(props: { readonly entry: BoardTurnEntry; readonly children: ReactNode }) {
  const sent = askSentMessage(props.entry);
  return sent === null ? (
    <span>{props.children}</span>
  ) : (
    <SentAnswerLink sent={sent} className={MESSAGE_LINK_CLASS}>
      {props.children}
    </SentAnswerLink>
  );
}

function Ago(props: { readonly at: string }) {
  const relative = useRelativeTimeState(props.at);
  return relative.status === "relative" ? <span>{relative.label}</span> : null;
}

/** Whose turn an ask with a history is, under its title; nothing before anything was sent on it. */
export function AskTurnLine(props: {
  readonly item: BoardItem;
  readonly desk: Pick<BoardDesk, "name">;
}) {
  const gt = useGT();
  const { item, desk } = props;
  const returned = askReply(item);
  if (item.turn !== "bot" && returned === null) return null;
  const since = item.turnSince ?? returned?.entry.at ?? null;
  return (
    <p
      data-ask-chrome
      data-ask-turn={item.turn}
      className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-muted-foreground text-xs"
    >
      <span className="font-medium text-foreground">
        {returned === null
          ? gt({
              context: "whose move an ask is: its bot desk's",
            })`${{ desk: desk.name }}'s turn`
          : gt({ context: "whose move an ask is: the user's" })`Your turn`}
      </span>
      {since === null ? null : (
        <>
          <span aria-hidden>·</span>
          <span>
            {returned === null ? (
              <T context="how long it has been a bot's turn on an ask">
                since <SentTime at={since} />
              </T>
            ) : (
              <T context="when a bot gave an ask back to the user, as in: back 22m ago">
                back <Ago at={since} />
              </T>
            )}
          </span>
        </>
      )}
      {returned === null || returned.message === null ? null : (
        <>
          <span aria-hidden>·</span>
          <MessageLink entry={returned.message}>
            <T context="link to what the user sent on an ask, and when">
              Your message, <SentTime at={returned.message.at} />
            </T>
          </MessageLink>
        </>
      )}
    </p>
  );
}

/** The user's messages on an ask, one line each: the link never gives way, the preview does. */
function AskMessages(props: { readonly messages: ReadonlyArray<BoardTurnEntry> }) {
  const gt = useGT();
  if (props.messages.length === 0) return null;
  return (
    <ul aria-label={gt`What you sent`} className="flex min-w-0 flex-col gap-1">
      {props.messages.map((entry) => (
        <li
          key={`${entry.at} ${entry.messageId ?? ""}`}
          data-ask-turn-message
          className="flex min-w-0 gap-1 whitespace-nowrap text-muted-foreground text-xs"
        >
          <span className="max-w-full shrink-0 truncate">
            <MessageLink entry={entry}>
              <T context="who wrote a message on an ask, and when; its text follows">
                You, <SentTime at={entry.at} />
              </T>
            </MessageLink>
            :
          </span>{" "}
          <span className="min-w-0 truncate">{boardAnswerPreview(entry.text)}</span>
        </li>
      ))}
    </ul>
  );
}

/** While its bot has the ask: what's still running, then what the user sent since it last asked. */
export function AskBotTurn(props: {
  readonly item: BoardItem;
  /** Its thread waits on the user, which Needs you lists as a request. */
  readonly waiting: boolean;
}) {
  const gt = useGT();
  const open = askOpenRound(props.item);
  if (open === null) return null;
  const { working, messages } = open.round;
  const line = props.waiting
    ? gt`Waiting on you: its thread needs your answer first.`
    : working === null
      ? ""
      : plainBoardText(working.text).trim();
  return (
    <div data-inbox-ask-progress className="flex min-w-0 flex-col gap-2">
      {line === "" ? null : (
        <p className="flex min-w-0 gap-1.5 text-sm">
          <BotIcon aria-hidden className="mt-0.75 size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 wrap-anywhere">{line}</span>
        </p>
      )}
      <AskMessages messages={messages} />
    </div>
  );
}

/** Done points a reply shows before the rest fold into "3 more done". */
const DONE_SHOWN = 3;

/**
 * A bot's reply: its first line, then the user's points, the ones that need them first. `full`
 * lists every done point.
 */
export function AskReplyView(props: {
  readonly text: string;
  readonly renderMarkdown: RenderMarkdown;
  readonly full?: boolean;
}) {
  const gt = useGT();
  const [showAll, setShowAll] = useState(false);
  const { lead, points, rest } = parseAskReply(props.text);
  const { renderMarkdown } = props;
  const body = (text: string) => renderMarkdown(text, !text.includes("\n"));
  const needs = points.filter((point) => point.state === "needs");
  const left = points.filter((point) => point.state === "left");
  const done = points.filter((point) => point.state === "done");
  const more = props.full ? 0 : Math.max(0, done.length - DONE_SHOWN);
  const listed = [...left, ...(more === 0 || showAll ? done : done.slice(0, DONE_SHOWN))];
  return (
    <div data-ask-reply className="flex min-w-0 flex-col gap-3 text-sm leading-relaxed">
      {lead === "" ? null : <div>{body(lead)}</div>}
      {needs.length === 0 ? null : (
        <ul aria-label={gt`Needs you`} className="flex min-w-0 flex-col gap-2">
          {needs.map((point, index) => (
            <li
              // oxlint-disable-next-line react/no-array-index-key -- a reply never changes once written
              key={index}
              data-ask-point="needs"
              className="min-w-0 rounded-lg border border-primary/24 bg-primary/6 px-3 py-2.5 dark:bg-primary/12"
            >
              {body(point.text)}
            </li>
          ))}
        </ul>
      )}
      {listed.length === 0 ? null : (
        <ul aria-label={gt`Your other points`} className="flex min-w-0 flex-col">
          {listed.map((point, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- a reply never changes once written
            <PointRow key={index} point={point}>
              {body(point.text)}
            </PointRow>
          ))}
          {more === 0 ? null : (
            <li
              data-ask-chrome
              className="flex items-center gap-2 border-border border-t pt-1 text-muted-foreground"
            >
              {showAll ? null : (
                <>
                  <CheckIcon aria-hidden className="size-3.5 shrink-0 text-success" />
                  <span>
                    {gt({
                      context: "more of the user's points a bot finished, folded away",
                    })`${{ count: more }} more done`}
                  </span>
                </>
              )}
              <Button
                size="xs"
                variant="ghost-muted"
                aria-expanded={showAll}
                onClick={() => setShowAll(!showAll)}
              >
                {showAll ? gt`Show less` : gt`Show`}
              </Button>
            </li>
          )}
        </ul>
      )}
      {rest === "" ? null : <div>{renderMarkdown(rest)}</div>}
    </div>
  );
}

function PointRow(props: { readonly point: AskPoint; readonly children: ReactNode }) {
  const gt = useGT();
  const leftOut = props.point.state === "left";
  const Icon = leftOut ? MinusIcon : CheckIcon;
  return (
    <li
      data-ask-point={props.point.state}
      className="flex min-w-0 gap-2 border-border border-t py-1.5 first:border-t-0 first:pt-0"
    >
      <Icon
        role="img"
        aria-label={
          leftOut
            ? gt({ context: "one of the user's points a bot didn't do" })`Left out`
            : gt({ context: "one of the user's points a bot finished" })`Done`
        }
        className={cn(
          "mt-1 size-3.5 shrink-0",
          leftOut ? "text-warning-foreground" : "text-success",
        )}
      />
      <div className="min-w-0 flex-1">{props.children}</div>
    </li>
  );
}

/** Rounds of an ask, oldest first: what the user sent as one-line previews, each reply in full. */
export function AskRounds(props: {
  readonly rounds: ReadonlyArray<AskRound>;
  readonly deskName: string;
  readonly renderMarkdown: RenderMarkdown;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {props.rounds.map((round, index) => (
        <div
          // oxlint-disable-next-line react/no-array-index-key -- rounds only grow at the end
          key={index}
          data-ask-round
          className="flex min-w-0 flex-col gap-2 border-border border-t pt-3 first:border-t-0 first:pt-0"
        >
          <AskMessages messages={round.messages} />
          {round.end === null ? null : round.end.kind === "reply" ? (
            <>
              <p className="text-muted-foreground text-xs">
                {props.deskName}, <SentTime at={round.end.at} />
              </p>
              <AskReplyView text={round.end.text} renderMarkdown={props.renderMarkdown} full />
            </>
          ) : (
            <p className="text-muted-foreground text-xs">
              <T context="a bot rewrote an ask, or handed it back, without writing a reply">
                Changed <SentTime at={round.end.at} />
              </T>
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

/** A folded section of an ask's card. */
export function AskFold(props: { readonly title: ReactNode; readonly children: ReactNode }) {
  return (
    <details data-ask-fold className="group/fold rounded-lg border border-border">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-3 py-2 font-medium text-muted-foreground text-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon className="size-3.5 shrink-0 group-open/fold:rotate-90" />
        {props.title}
      </summary>
      <div className="border-border border-t px-3 py-3">{props.children}</div>
    </details>
  );
}
