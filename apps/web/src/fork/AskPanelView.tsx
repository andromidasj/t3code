import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { part, plural, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleIcon,
  CornerLeftUpIcon,
  MessageCircleQuestionIcon,
  MinusIcon,
  TextSearchIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode, type Ref } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { ComposerBanner } from "~/components/chat/ComposerBanner";
import { MessageCopyButton } from "~/components/chat/MessageCopyButton";
import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import {
  goesOnFrom,
  type AskPanelModel,
  type AskPanelRow,
  type UnsentPick,
} from "./askPanel.logic";
import type { WaitingNote } from "./askNotes";
import { AskWordsField } from "./AskWordsField";
import { MAX_CHOICE_DIGIT } from "./chatKeys";
import { choiceRowClass } from "./choiceRow";

// Longer choices read better as a column of rows than as wrapping buttons.
const INLINE_CHOICE_LENGTH = 44;

export interface AskPanelViewProps {
  /** The thread's panel (askPanelKey), and the machine its files go to. */
  readonly panelKey: string;
  readonly environmentId: EnvironmentId;
  readonly model: AskPanelModel;
  readonly folded: boolean;
  /** The key held with a choice's digit in the composer, where a bare digit types. */
  readonly digitModifier: string;
  /** The composer holds the keyboard. */
  readonly digitsModified: boolean;
  /** The message box holds something, which can answer an ask instead. */
  readonly hasMessage: boolean;
  /** The message moved to answer the open ask can go back. */
  readonly hasMoved: boolean;
  /** Why the last answer didn't go out. */
  readonly problem: string | null;
  readonly onFold: (folded: boolean) => void;
  readonly onOpen: (version: string) => void;
  readonly onChoose: (row: AskPanelRow, choice: number) => void;
  /** `adding` a file to them, which is part of the answer as a word is. */
  readonly onOpenWords: (row: AskPanelRow, adding?: boolean) => void;
  /** Back to the choices. */
  readonly onCloseWords: (row: AskPanelRow) => void;
  readonly onWords: (row: AskPanelRow, text: string) => void;
  /** The words are finished: on to the next ask. */
  readonly onWordsDone: (row: AskPanelRow) => void;
  readonly onUseMessage: (row: AskPanelRow) => void;
  readonly onMessageBack: (row: AskPanelRow) => void;
  readonly onProblem: (problem: string | null) => void;
  readonly onSkip: (row: AskPanelRow) => void;
  readonly onShowInChat: (row: AskPanelRow) => void;
  /** Absent where side chats aren't available. */
  readonly onExplain: ((row: AskPanelRow) => void) | undefined;
  /** What the message box's Send does; `next` goes on to the next thread after. */
  readonly onSend: (next: boolean) => void;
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
  const shown = model.rows[model.current];
  if (shown === undefined) return null;
  const position = model.rests
    ? many
      ? gt`${{ count: model.rows.length }} questions for later`
      : gt`For later`
    : gt`Question ${{ place: model.rows.indexOf(shown) + 1 }} of ${{ count: model.rows.length }}`;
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
  const problem =
    props.problem === null ? null : (
      <p role="alert" className="px-3 pb-2 text-destructive-foreground">
        {props.problem}
      </p>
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
              {many || model.rests ? (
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
          {problem}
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
              <OpenAsk key={shown.version} {...props} row={shown} />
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
        {problem}
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

function useFileCountLabel() {
  const gt = useGT();
  return (count: number) =>
    gt`${plural({ count }, { one: part`${{ count }} file`, other: part`${{ count }} files` })}`;
}

/** One line of the list of asks: its state, its question and what was picked. */
function AskRow(props: {
  readonly row: AskPanelRow;
  readonly open: boolean;
  readonly onOpen: (version: string) => void;
}) {
  const gt = useGT();
  const { open } = props;
  const fileCount = useFileCountLabel();
  const { ask, pick, state, version, files, words } = props.row;
  const note =
    state === "picked"
      ? (pick?.answer ?? words).trim() || fileCount(files)
      : state === "skipped"
        ? gt`Later`
        : null;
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

function ChoiceButton(props: {
  /** Counted from 1, and its number key. */
  readonly place: number;
  readonly digitModifier: string;
  readonly digitsModified: boolean;
  readonly picked: boolean;
  readonly onPress: () => void;
  readonly expanded?: boolean;
  readonly ref?: Ref<HTMLButtonElement>;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { place, picked } = props;
  return (
    <button
      ref={props.ref}
      type="button"
      aria-pressed={picked}
      aria-expanded={props.expanded}
      data-ask-choice={place}
      onClick={props.onPress}
      className={cn(choiceRowClass(picked), "max-w-full items-center")}
    >
      {place <= MAX_CHOICE_DIGIT || picked ? (
        <span className="shrink-0 whitespace-nowrap">
          {/* As wide with the modifier as without: a press takes the focus from the composer, and
              a row that reflowed then would put another choice under the pointer. */}
          <Kbd className="inline-grid *:col-start-1 *:row-start-1 *:justify-self-center">
            <span className="invisible">{`${props.digitModifier}${place}`}</span>
            {picked ? (
              <CheckIcon aria-label={gt`Picked`} />
            ) : (
              <span>{props.digitsModified ? `${props.digitModifier}${place}` : place}</span>
            )}
          </Kbd>
        </span>
      ) : null}
      {props.children}
    </button>
  );
}

const showsWhole = (button: HTMLElement | null) => button?.scrollIntoView({ block: "nearest" });

function OpenAsk(props: AskPanelViewProps & { readonly row: AskPanelRow }) {
  const gt = useGT();
  const { row, model } = props;
  const { ask, pick, writing } = row;
  // Only a field the user just opened takes the keyboard, not one in a thread they come back to.
  const [turned, setTurned] = useState(false);
  const goesOn = goesOnFrom(model.rows, row);
  const skipped = row.state === "skipped";
  const offersMessage = props.hasMoved || props.hasMessage;
  // The way back to the choices and the message's button take the room of the others' labels, so
  // typing a message never wraps the row and moves the choices.
  const labels = cn(
    "sr-only",
    offersMessage
      ? model.rows.length === 1 && "@2xl:not-sr-only"
      : writing
        ? "@lg:not-sr-only"
        : "@sm:not-sr-only",
  );
  const wordsButton = useRef<HTMLButtonElement>(null);
  const wordsField = useRef<HTMLTextAreaElement>(null);
  const closeWords = () => {
    props.onCloseWords(row);
    wordsButton.current?.focus();
  };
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
          {ask.choices.map((choice, index) => (
            <ChoiceButton
              // oxlint-disable-next-line react/no-array-index-key -- a choice is its place in the list; two can read alike
              key={index}
              place={index + 1}
              digitModifier={props.digitModifier}
              digitsModified={props.digitsModified}
              picked={pick?.choice === index}
              onPress={() => props.onChoose(row, index)}
            >
              <span className="min-w-0 font-medium" dir={textDirection(choice.label)}>
                {choice.label}
              </span>
              {choice.recommended ? (
                <span className="ms-auto shrink-0 ps-1 text-info-foreground text-xs">
                  {gt`Recommended`}
                </span>
              ) : null}
            </ChoiceButton>
          ))}
          <ChoiceButton
            ref={wordsButton}
            place={ask.choices.length + 1}
            digitModifier={props.digitModifier}
            digitsModified={props.digitsModified}
            picked={model.answers.some((answer) => answer.ask === ask && answer.inWords)}
            expanded={writing}
            onPress={() => {
              setTurned(true);
              props.onOpenWords(row);
              wordsField.current?.focus();
            }}
          >
            <span className="min-w-0 font-medium">{gt`Answer in words`}</span>
          </ChoiceButton>
        </div>
      )}
      {writing ? (
        <AskWordsField
          panelKey={props.panelKey}
          environmentId={props.environmentId}
          row={row}
          fieldRef={wordsField}
          autoFocus={turned}
          doneLabel={
            skipped
              ? gt`Use this answer`
              : goesOn
                ? gt({ context: "go on to the next question" })`Next`
                : null
          }
          onWords={(text) => props.onWords(row, text)}
          onAttach={() => props.onOpenWords(row, true)}
          onDone={() => props.onWordsDone(row)}
          onEnter={() => (goesOn || skipped ? props.onWordsDone(row) : props.onSend(false))}
          onSendKey={() => props.onSend(true)}
          onClose={ask.choices.length === 0 ? undefined : closeWords}
          onProblem={props.onProblem}
        />
      ) : null}
      <div className="-ms-2 flex flex-wrap items-center gap-x-1">
        {writing && ask.choices.length > 0 ? (
          <Button size="xs" variant="ghost-muted" onClick={closeWords}>
            <ArrowLeftIcon aria-hidden />
            <span className={cn(offersMessage && labels)}>{gt`Back to choices`}</span>
          </Button>
        ) : null}
        <Button size="xs" variant="ghost-muted" onClick={() => props.onShowInChat(row)}>
          <TextSearchIcon aria-hidden />
          <span className={labels}>
            {gt({ context: "scroll the chat to where the question was asked" })`Show in chat`}
          </span>
        </Button>
        {props.onExplain === undefined ? null : (
          <Button size="xs" variant="ghost-muted" onClick={() => props.onExplain?.(row)}>
            <MessageCircleQuestionIcon aria-hidden />
            <span className={labels}>
              {gt({ context: "ask the bot to explain its question in a side chat" })`Explain`}
            </span>
          </Button>
        )}
        <Button data-acts size="xs" variant="ghost-muted" onClick={() => props.onSkip(row)}>
          {gt({ context: "leave this question open and go on" })`Skip for now`}
        </Button>
        {props.hasMoved ? (
          <Button
            data-acts
            size="xs"
            variant="outline"
            // The moved message can push it out of the panel's view.
            ref={showsWhole}
            data-testid="ask-message-back"
            onClick={() => props.onMessageBack(row)}
          >
            <Undo2Icon aria-hidden />
            {gt`Put my message back`}
          </Button>
        ) : props.hasMessage ? (
          <Button
            data-acts
            size="xs"
            variant="outline"
            data-testid="ask-use-message"
            onClick={() => {
              setTurned(true);
              props.onUseMessage(row);
              wordsField.current?.focus();
            }}
          >
            <CornerLeftUpIcon aria-hidden />
            {gt`Answer with my message`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** The answers on their way out, until the conversation holds them. */
export function SendingAnswers({ count }: { readonly count: number }) {
  const gt = useGT();
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root data-testid="ask-sending">
        <ComposerBanner.Row>
          <ComposerBanner.Content>
            <Spinner className="size-3.5" />
            <span className="min-w-0 truncate text-muted-foreground">
              {gt`${plural({ count }, { one: part`Sending your answer…`, other: part`Sending ${{ count }} answers…` })}`}
            </span>
          </ComposerBanner.Content>
        </ComposerBanner.Row>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

/**
 * The message that went out with answers and isn't in the conversation: back, but with something
 * else in the box now, or not known yet to have arrived.
 */
export function WaitingMessages(props: {
  readonly notes: readonly WaitingNote[];
  readonly boxInUse: boolean;
  readonly onPutInBox: (note: WaitingNote) => void;
  readonly onDiscard: (note: WaitingNote) => void;
}) {
  const gt = useGT();
  const fileCount = useFileCountLabel();
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root data-testid="ask-message-waiting" variant="warning">
        {props.notes.map((note) => (
          <ComposerBanner.Row key={note.messageId}>
            <ComposerBanner.Content>
              <span className="min-w-0 flex-1 py-1 wrap-anywhere">
                <span className="block text-muted-foreground">
                  {!note.back
                    ? gt`Checking whether this message arrived`
                    : props.boxInUse
                      ? gt`This message wasn't sent. Empty the box to put it back.`
                      : gt`This message wasn't sent.`}
                </span>
                <span className="line-clamp-3 text-foreground" dir={textDirection(note.text)}>
                  {[note.text, note.files > 0 ? fileCount(note.files) : ""]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
            </ComposerBanner.Content>
            <ComposerBanner.Actions>
              {note.text === "" ? null : <MessageCopyButton text={note.text} />}
              {note.back ? (
                <>
                  <Button
                    data-acts
                    size="xs"
                    variant="outline"
                    disabled={props.boxInUse}
                    onClick={() => props.onPutInBox(note)}
                  >
                    {gt`Put it in the box`}
                  </Button>
                  <Button
                    data-acts
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Discard message`}
                    onClick={() => props.onDiscard(note)}
                  >
                    <XIcon />
                  </Button>
                </>
              ) : null}
            </ComposerBanner.Actions>
          </ComposerBanner.Row>
        ))}
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

/** Answers that never went out, because their question changed or closed first. */
export function UnsentAnswers(props: {
  readonly picks: readonly UnsentPick[];
  readonly onDismiss: (pick: UnsentPick) => void;
}) {
  const gt = useGT();
  const fileCount = useFileCountLabel();
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root data-testid="ask-unsent" variant="warning">
        {props.picks.map((pick) => {
          const { version, part, question, answer, files } = pick;
          return (
            <ComposerBanner.Row key={`${version}:${part}`}>
              <ComposerBanner.Content>
                <span className="min-w-0 flex-1 py-1 wrap-anywhere">
                  <span className="block text-muted-foreground" dir={textDirection(question)}>
                    {gt`Not sent, the question changed or closed: ${{ question }}`}
                  </span>
                  <span className="line-clamp-3 text-foreground" dir={textDirection(answer)}>
                    {[answer, files > 0 ? fileCount(files) : ""].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </ComposerBanner.Content>
              <ComposerBanner.Actions>
                {answer === "" ? null : <MessageCopyButton text={answer} />}
                <Button
                  data-acts
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Dismiss`}
                  onClick={() => props.onDismiss(pick)}
                >
                  <XIcon />
                </Button>
              </ComposerBanner.Actions>
            </ComposerBanner.Row>
          );
        })}
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}
