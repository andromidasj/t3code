import { useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  CircleIcon,
  MessageCircleQuestionIcon,
  MinusIcon,
  TextSearchIcon,
  XIcon,
} from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { ComposerBanner } from "~/components/chat/ComposerBanner";
import { MessageCopyButton } from "~/components/chat/MessageCopyButton";
import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import type { AskPanelModel, AskPanelRow, UnsentPick } from "./askPanel.logic";

// Longer choices read better as a column of rows than as wrapping buttons.
const INLINE_CHOICE_LENGTH = 44;

export interface AskPanelViewProps {
  readonly model: AskPanelModel;
  readonly folded: boolean;
  readonly sending: boolean;
  /** Written before a choice's digit: the composer holds the keyboard, where a bare digit types. */
  readonly digitPrefix: string;
  /** The composer holds a message, which the answers go out with. */
  readonly withMessage: boolean;
  readonly sendKeys: string;
  /** Why the last answer didn't go out. */
  readonly problem: string | null;
  readonly onFold: (folded: boolean) => void;
  readonly onOpen: (version: string) => void;
  readonly onChoose: (row: AskPanelRow, choice: number) => void;
  readonly onWords: (row: AskPanelRow, text: string) => void;
  /** The words are finished; `send` sends every answer now. */
  readonly onWordsDone: (row: AskPanelRow, send: boolean) => void;
  readonly onSkip: (row: AskPanelRow) => void;
  readonly onShowInChat: (row: AskPanelRow) => void;
  /** Absent where side chats aren't available. */
  readonly onExplain: ((row: AskPanelRow) => void) | undefined;
  readonly onSend: () => void;
}

/**
 * The thread's open asks over its composer. One reads as a question with its buttons. Of several,
 * the open one keeps its place while the rest wait as short rows beside it, or under it where the
 * panel is narrow, so picking through them never moves the buttons.
 */
export function AskPanelView(props: AskPanelViewProps) {
  const gt = useGT();
  const { model, folded } = props;
  const many = model.rows.length > 1;
  const shown = model.rows[model.current ?? model.rows.length - 1];
  if (shown === undefined) return null;
  const position =
    model.current === null
      ? gt`All ${{ count: model.rows.length }} questions done`
      : gt`Question ${{ place: model.current + 1 }} of ${{ count: model.rows.length }}`;
  const fold = (
    <Button
      size="icon-xs"
      variant="ghost-muted"
      aria-expanded={!folded}
      aria-label={folded ? gt`Show the question` : gt`Hide the question`}
      data-testid="ask-panel-fold"
      onClick={() => props.onFold(!folded)}
    >
      <ChevronDownIcon className={cn("size-3.5", folded && "rotate-180")} />
    </Button>
  );
  if (folded) {
    return (
      <ComposerBanner.Attachment>
        <ComposerBanner.Root data-testid="ask-panel" data-folded>
          <div className="flex items-center gap-2 ps-3 pe-1">
            <button
              type="button"
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => props.onFold(false)}
            >
              {many ? (
                <span className="shrink-0 text-muted-foreground tabular-nums">{position}</span>
              ) : null}
              <span
                className="min-w-0 truncate font-medium text-foreground"
                dir={textDirection(shown.ask.question)}
              >
                {shown.ask.question}
              </span>
            </button>
            {fold}
          </div>
        </ComposerBanner.Root>
      </ComposerBanner.Attachment>
    );
  }
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root data-testid="ask-panel">
        {many ? (
          <div className="flex items-center justify-between ps-3 pe-1">
            <span
              className="font-medium text-muted-foreground tabular-nums"
              data-testid="ask-panel-position"
            >
              {position}
            </span>
            {fold}
          </div>
        ) : null}
        <ComposerBanner.Scroll>
          <div
            className={cn("flex flex-col ps-3", many ? "gap-2 pe-1 pb-1 @2xl:flex-row" : "pe-1")}
          >
            <div className="flex min-w-0 flex-1 items-start gap-1">
              <OpenAsk key={shown.version} {...props} row={shown} only={!many} />
              {many ? null : fold}
            </div>
            {many ? (
              <ol
                aria-label={gt`Every question`}
                className="-ms-2 flex shrink-0 flex-col gap-px border-border/60 border-t pt-1 @2xl:ms-1 @2xl:w-72 @2xl:self-stretch @2xl:border-s @2xl:border-t-0 @2xl:ps-2 @2xl:pt-0"
              >
                {model.rows.map((row) => (
                  <li key={row.version}>
                    <AskRow row={row} open={row === shown} onOpen={props.onOpen} />
                  </li>
                ))}
              </ol>
            ) : null}
          </div>
        </ComposerBanner.Scroll>
        <AskPanelFooter {...props} many={many} />
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

function AskPanelFooter(props: AskPanelViewProps & { readonly many: boolean }) {
  const gt = useGT();
  const { model, many, withMessage, problem } = props;
  const count = model.answers.length;
  // One ask sends as it is picked; only a message to go with it leaves something to press.
  const sends = count > 0 && (many || withMessage);
  if (!sends && !many && problem === null) return null;
  return (
    <div className="flex min-h-8 items-center justify-end gap-3 ps-3 pe-2 pb-1">
      <span
        role={problem === null ? undefined : "alert"}
        className={cn(
          "min-w-0 flex-1",
          problem === null ? "text-muted-foreground" : "text-destructive-foreground",
        )}
      >
        {problem ??
          (withMessage && count > 0
            ? gt`Goes out with the message you're writing.`
            : gt`Your answers go out together, after the last one.`)}
      </span>
      {sends ? (
        <Button
          size="xs"
          variant={withMessage || model.left === 0 ? "default" : "outline"}
          disabled={props.sending}
          onClick={props.onSend}
          data-testid="ask-panel-send"
        >
          {props.sending ? <Spinner /> : null}
          {withMessage || model.left === 0
            ? gt({ context: "send the answers" })`Send`
            : gt`Send ${{ count }} now`}
          <span className="font-normal opacity-70">{props.sendKeys}</span>
        </Button>
      ) : null}
    </div>
  );
}

/** One line of the list of asks: its state, its question and what was picked. */
function AskRow(props: {
  readonly row: AskPanelRow;
  readonly open: boolean;
  readonly onOpen: (version: string) => void;
}) {
  const gt = useGT();
  const { open } = props;
  const { ask, pick, state, version } = props.row;
  const note = state === "picked" ? pick?.answer : state === "skipped" ? gt`Later` : null;
  return (
    <button
      type="button"
      data-testid={`ask-row-${ask.id}`}
      data-state={state}
      aria-current={open ? "step" : undefined}
      onClick={() => props.onOpen(version)}
      className={cn(
        "flex min-h-6.5 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-start text-xs outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-10",
        open && "bg-foreground/6",
      )}
    >
      {state === "picked" ? (
        <CheckIcon aria-label={gt`Picked`} className="size-3.5 shrink-0 text-success-foreground" />
      ) : state === "skipped" ? (
        <MinusIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      ) : (
        <CircleIcon
          aria-hidden
          className={cn("size-3.5 shrink-0", open ? "text-foreground" : "text-muted-foreground/60")}
        />
      )}
      <span
        dir={textDirection(ask.question)}
        className={cn(
          "min-w-0 flex-1 truncate",
          state === "left" ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {ask.question}
      </span>
      {note === null ? null : (
        <span
          className={cn(
            "max-w-2/5 shrink-0 truncate",
            state === "picked" ? "font-medium text-foreground" : "text-muted-foreground",
          )}
        >
          {note}
        </span>
      )}
    </button>
  );
}

function OpenAsk(props: AskPanelViewProps & { readonly row: AskPanelRow; readonly only: boolean }) {
  const gt = useGT();
  const { row, sending, only } = props;
  const { ask, pick } = row;
  const [writes, setWrites] = useState(false);
  const writing = writes || ask.choices.length === 0 || pick?.choice === null;
  const column = ask.choices.some((choice) => choice.label.length > INLINE_CHOICE_LENGTH);
  return (
    <div
      data-testid={`ask-${ask.id}`}
      className="flex min-w-0 flex-1 flex-col gap-2 py-1 wrap-anywhere"
    >
      <div className="flex flex-col gap-0.5">
        <p dir={textDirection(ask.question)} className="font-semibold text-foreground text-sm">
          {ask.question}
        </p>
        {ask.reason === null ? null : (
          <ChatMarkdown
            text={ask.reason}
            cwd={undefined}
            lineBreaks
            className="text-muted-foreground text-sm"
          />
        )}
      </div>
      {ask.choices.length === 0 ? null : (
        <div
          role="group"
          aria-label={ask.question}
          className={cn("flex flex-col gap-1.5", !column && "@md:flex-row @md:flex-wrap")}
        >
          {ask.choices.map((choice, index) => {
            const picked = pick?.choice === index;
            return (
              <button
                // oxlint-disable-next-line react/no-array-index-key -- a choice is its place in the list; two can read alike
                key={index}
                type="button"
                aria-pressed={picked}
                disabled={sending}
                onClick={() => props.onChoose(row, index)}
                className={cn(
                  "flex min-h-8 max-w-full cursor-pointer items-center gap-2 rounded-lg border px-2 py-1 text-start text-foreground text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-64 pointer-coarse:min-h-11",
                  picked
                    ? "border-primary/60 bg-primary/12"
                    : "border-input bg-popover hover:bg-accent dark:bg-input/32 dark:hover:bg-input/64",
                )}
              >
                {index < 9 || picked ? (
                  <span className="shrink-0 whitespace-nowrap">
                    <Kbd>
                      {picked ? (
                        <CheckIcon aria-label={gt`Picked`} />
                      ) : (
                        `${props.digitPrefix}${index + 1}`
                      )}
                    </Kbd>
                  </span>
                ) : null}
                <span className="min-w-0 font-medium" dir={textDirection(choice.label)}>
                  {choice.label}
                </span>
                {choice.recommended ? (
                  <span className="ms-auto shrink-0 ps-1 text-muted-foreground text-xs">
                    {gt`Recommended`}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      )}
      {writing ? (
        <div className="flex items-end gap-1.5">
          <Textarea
            size="sm"
            rows={1}
            disabled={sending}
            autoFocus={writes}
            value={pick?.choice === null ? pick.answer : ""}
            aria-label={gt`Your answer to: ${{ question: ask.question }}`}
            placeholder={gt`Answer in your own words`}
            onChange={(event) => props.onWords(row, event.currentTarget.value)}
            onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.stopPropagation();
              props.onWordsDone(row, event.metaKey || event.ctrlKey);
            }}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={sending || pick?.choice !== null || pick.answer.trim() === ""}
            onClick={() => props.onWordsDone(row, false)}
          >
            {only ? gt({ context: "send the answers" })`Send` : gt`Next`}
          </Button>
        </div>
      ) : null}
      <div className="-ms-2 flex flex-wrap items-center gap-x-1">
        {writing ? null : (
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={sending}
            onClick={() => setWrites(true)}
          >
            {gt`Answer in words`}
          </Button>
        )}
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={sending}
          onClick={() => props.onSkip(row)}
        >
          {gt({ context: "leave this question open and go on" })`Skip for now`}
        </Button>
        <Button size="xs" variant="ghost-muted" onClick={() => props.onShowInChat(row)}>
          <TextSearchIcon aria-hidden />
          <span className="sr-only @sm:not-sr-only">
            {gt({ context: "scroll the chat to where the question was asked" })`Show in chat`}
          </span>
        </Button>
        {props.onExplain === undefined ? null : (
          <Button size="xs" variant="ghost-muted" onClick={() => props.onExplain?.(row)}>
            <MessageCircleQuestionIcon aria-hidden />
            <span className="sr-only @sm:not-sr-only">
              {gt({ context: "ask the bot to explain its question in a side chat" })`Explain`}
            </span>
          </Button>
        )}
      </div>
    </div>
  );
}

/** Answers that never went out, because their question changed or closed first. */
export function UnsentAnswers(props: {
  readonly picks: readonly UnsentPick[];
  readonly onDismiss: (version: string) => void;
}) {
  const gt = useGT();
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root data-testid="ask-unsent" variant="warning">
        {props.picks.map(({ version, question, answer }) => (
          <ComposerBanner.Row key={version}>
            <ComposerBanner.Content>
              <span className="min-w-0 flex-1 py-1 wrap-anywhere">
                <span className="block text-muted-foreground" dir={textDirection(question)}>
                  {gt`Not sent, the question changed or closed: ${{ question }}`}
                </span>
                <span className="line-clamp-3 text-foreground" dir={textDirection(answer)}>
                  {answer}
                </span>
              </span>
            </ComposerBanner.Content>
            <ComposerBanner.Actions>
              <MessageCopyButton text={answer} />
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Dismiss`}
                onClick={() => props.onDismiss(version)}
              >
                <XIcon />
              </Button>
            </ComposerBanner.Actions>
          </ComposerBanner.Row>
        ))}
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}
