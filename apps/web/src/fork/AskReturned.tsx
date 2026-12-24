import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { Badge } from "~/components/ui/badge";
import { cn } from "~/lib/utils";

import { askChangeBadge, askDetailParts } from "./askChanges.logic";
import { AskQuestions } from "./AskQuestions";
import { askDetails, splitAskQuestions } from "./askQuestions.logic";
import { AskFold, AskReplyView, AskRounds, type RenderMarkdown } from "./AskTurns";
import { isQuestion, type AskReturn } from "./askTurns.logic";
import { boardAnswerPreview } from "./boardAnswer.logic";
import type { BoardDesk, BoardItem, BoardItemPart } from "./boardData";

const NEW_TEXT_CLASS = "-mx-2 rounded-md bg-info/8 px-2 py-1 dark:bg-info/16";

/** Text that is new since the user wrote, on a tint. */
function NewText(props: { readonly isNew: boolean; readonly children: ReactNode }) {
  const gt = useGT();
  return props.isNew ? (
    <div role="group" aria-label={gt`New since your message`} className={NEW_TEXT_CLASS}>
      {props.children}
    </div>
  ) : (
    <div>{props.children}</div>
  );
}

/** An ask's summary, then its details; `parts` are those details with the new ones marked. */
export function AskText(props: {
  readonly summary: string;
  readonly details: string;
  readonly summaryNew?: boolean;
  readonly parts?: ReadonlyArray<BoardItemPart> | null;
  readonly renderMarkdown: RenderMarkdown;
}) {
  const { summary, details, parts, renderMarkdown } = props;
  if (summary === "" && details.trim() === "") return null;
  return (
    <div className="flex min-w-0 flex-col gap-3 text-sm">
      {summary === "" ? null : (
        <div className="leading-relaxed">
          <NewText isNew={props.summaryNew === true}>{renderMarkdown(summary, true)}</NewText>
        </div>
      )}
      {details.trim() === "" ? null : (
        <div className="flex flex-col gap-1.5 border-border border-t pt-3 first:border-t-0 first:pt-0">
          {parts == null
            ? renderMarkdown(details)
            : parts.map((part, index) => (
                // oxlint-disable-next-line react/no-array-index-key -- a part is only its place in the details
                <NewText key={index} isNew={part.new}>
                  {renderMarkdown(part.text)}
                </NewText>
              ))}
        </div>
      )}
    </div>
  );
}

const hasText = (item: BoardItem) => item.summary !== "" || askDetails(item).trim() !== "";

/** "What to do" or "The ask", and how it changed since the user wrote. */
export function AskNowLabel(props: { readonly item: BoardItem }) {
  const gt = useGT();
  const badge = askChangeBadge(props.item);
  return (
    <div data-ask-chrome className="flex items-center gap-1.5">
      <h3 className="font-semibold text-xs">
        {props.item.type === "do"
          ? gt({ context: "heading over an ask's steps for the user" })`What to do`
          : gt({ context: "heading over an ask's text" })`The ask`}
      </h3>
      {badge === null ? null : (
        <Badge size="sm" variant="info">
          {badge === "steps"
            ? gt({ context: "badge: a bot rewrote what an ask tells the user to do" })`New steps`
            : badge === "rewritten"
              ? gt({ context: "badge: a bot rewrote an ask" })`Rewritten`
              : badge === "title"
                ? gt({ context: "badge: only an ask's title changed" })`New title`
                : badge === "shortened"
                  ? gt({ context: "badge: a bot only took text out of an ask" })`Shortened`
                  : badge.count === 1
                    ? gt`1 change`
                    : gt`${{ count: badge.count }} changes`}
        </Badge>
      )}
    </div>
  );
}

/**
 * A returned ask above its answers: the bot's reply under one line of the message it answers, then
 * the ask as it reads now, unless it reads as it did (AskReturnedFolds has it then).
 */
export function AskReturnedText(props: {
  readonly item: BoardItem;
  readonly returned: AskReturn;
  readonly renderMarkdown: RenderMarkdown;
  /** For the reply, where it renders apart from the ask. */
  readonly renderReply?: RenderMarkdown;
}) {
  const gt = useGT();
  const { item, returned, renderMarkdown } = props;
  const { entry, message } = returned;
  const changes = item.changes;
  const { details, questions } = splitAskQuestions(askDetails(item));
  const quote = message === null ? "" : boardAnswerPreview(message.text);
  return (
    <>
      {entry.kind !== "reply" ? null : (
        <div
          data-ask-answer
          className="flex min-w-0 flex-col gap-1.5 border-primary/50 border-s-2 ps-3"
        >
          {message === null ? null : (
            <p data-ask-chrome className="truncate text-muted-foreground text-xs">
              {isQuestion(message) ? gt`You asked: "${{ quote }}"` : gt`You wrote: "${{ quote }}"`}
            </p>
          )}
          <AskReplyView
            key={entry.at}
            text={entry.text}
            renderMarkdown={props.renderReply ?? renderMarkdown}
          />
        </div>
      )}
      {changes?.state === "same" || !hasText(item) ? null : (
        <section
          data-ask-now
          className={cn(
            "flex min-w-0 flex-col gap-2",
            entry.kind === "reply" && "border-border border-t pt-3",
          )}
        >
          <AskNowLabel item={item} />
          <AskText
            summary={item.summary}
            details={details}
            summaryNew={changes?.state === "some" && changes.summaryNew}
            parts={askDetailParts(item)}
            renderMarkdown={renderMarkdown}
          />
          <AskQuestions questions={questions} renderMarkdown={renderMarkdown} />
        </section>
      )}
    </>
  );
}

/** A returned ask's folds, under its answers. */
export function AskReturnedFolds(props: {
  readonly item: BoardItem;
  readonly desk: Pick<BoardDesk, "name">;
  readonly returned: AskReturn;
  readonly renderMarkdown: RenderMarkdown;
}) {
  const gt = useGT();
  const { item, returned, renderMarkdown } = props;
  const { changes } = item;
  const { message, earlier } = returned;
  const { details, questions } = splitAskQuestions(askDetails(item));
  const revised = changes === undefined || changes.state === "same" ? null : changes;
  const beforeDetails = revised === null ? "" : splitAskQuestions(revised.before.details).details;
  return (
    <>
      {changes?.state !== "same" || !hasText(item) ? null : (
        <AskFold title={gt`The ask (unchanged)`}>
          <div className="flex flex-col gap-3">
            <AskText summary={item.summary} details={details} renderMarkdown={renderMarkdown} />
            <AskQuestions questions={questions} renderMarkdown={renderMarkdown} />
          </div>
        </AskFold>
      )}
      {revised === null ||
      (!revised.askNew && revised.before.summary === "" && beforeDetails.trim() === "") ? null : (
        <AskFold
          title={
            message !== null && isQuestion(message)
              ? gt`Before your question`
              : gt`Before your message`
          }
        >
          <div className="flex flex-col gap-3">
            {revised.askNew ? (
              <div className="font-medium text-sm">{renderMarkdown(revised.before.ask, true)}</div>
            ) : null}
            <AskText
              summary={revised.before.summary}
              details={beforeDetails}
              renderMarkdown={renderMarkdown}
            />
          </div>
        </AskFold>
      )}
      {(item.details === null ? [] : item.folds).map((fold) => (
        <AskFold key={fold.title} title={fold.title}>
          {renderMarkdown(fold.text)}
        </AskFold>
      ))}
      {earlier.length === 0 ? null : (
        <AskFold title={gt`Earlier rounds (${{ count: earlier.length }})`}>
          <AskRounds rounds={earlier} deskName={props.desk.name} renderMarkdown={renderMarkdown} />
        </AskFold>
      )}
    </>
  );
}
