import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { T, useGT } from "gt-react";
import { AlarmClockIcon, ArrowRightIcon, CheckIcon, ReplyIcon, SquarePenIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { ComposerSurface } from "~/components/chat/ComposerSurface";
import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { Menu, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { useThreadShell } from "~/state/entities";
import { useEnvironments } from "~/state/environments";

import type { BoardItemRow } from "./board.logic";
import { boardAnswerPreview, boardDestinationKey, boardItemAnswers } from "./boardAnswer.logic";
import { AnswerRouteMenu } from "./BoardItemAnswer";
import { BoardNewThreadControls } from "./BoardNewThreadControls";
import { useBoardSentAnswers } from "./boardSentAnswers";
import { heldEntry, useFocusOutbox } from "./focusOutbox";
import { focusPageActions, noteFocusPress, useFocusStore } from "./focusView";
import { useForkSettings } from "./forkSettings";
import type { InboxModel, InboxMovePlace } from "./inbox.logic";
import { InboxMoveMenuItems } from "./InboxMoveMenu";
import { useHasInboxReply } from "./inboxReply";
import {
  inboxAnswerLabel,
  inboxAriaKeyShortcut,
  inboxShortcutLabel,
  type InboxShortcutId,
} from "./inboxShortcuts.logic";
import { inboxThreadTitle } from "./InboxSidebar";
import { useActiveSpaceViewKey } from "./inboxView";
import { ASK_LINK_CLASS, SentAnswerLink } from "./SentAnswerLink";
import type { useAskDestination, useFocusAnswer } from "./useFocusAnswer";
import { useMoveInboxAsk } from "./useInbox";

/**
 * The one place decisions are made: where the answer goes and what else can be done on the first
 * line, the answers under it, and a line for what just happened. Every part has a fixed height, so
 * nothing moves from one decision to the next. It sits, and looks, like the chat's composer.
 */
export function FocusTray(props: {
  readonly destination: ReactNode;
  readonly actions: ReactNode;
  /** What stands in the way now; null for what just happened. */
  readonly status: ReactNode;
  /** What the status line says while nothing just happened. */
  readonly idle?: string | null;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  return (
    <div data-focus-tray className="chat-composer-lane relative shrink-0">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-full h-4 bg-linear-to-t from-background to-transparent"
      />
      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <section
            aria-label={gt`Answer`}
            className="@container/focus-tray relative z-10 flex flex-col gap-1.5 rounded-2xl p-2.5 pb-1.5"
          >
            {/* Too narrow for both, the actions take a line of their own. */}
            <div className="flex min-w-0 items-center gap-2 ps-1 text-muted-foreground text-xs *:h-8 sm:*:h-7 @max-xl/focus-tray:flex-col @max-xl/focus-tray:items-stretch @max-xl/focus-tray:gap-0.5">
              <div
                data-focus-route
                className="@container/answer-route flex min-w-0 flex-1 items-center gap-1 @max-xl/focus-tray:flex-none"
              >
                {props.destination}
              </div>
              <div
                data-focus-actions
                className="flex shrink-0 items-center gap-1 @max-xl/focus-tray:-ms-2.5"
              >
                {props.actions}
              </div>
            </div>
            <div className="flex h-21 min-w-0 flex-col justify-center sm:h-19">
              {props.children}
            </div>
            <div className="flex h-5 min-w-0 items-center gap-1.5 ps-1 text-muted-foreground text-xs">
              <div role="status" className="peer flex min-w-0 items-center gap-1.5 empty:hidden">
                {props.status ?? <FocusSentLine />}
              </div>
              <p className="hidden min-w-0 truncate peer-empty:block">{props.idle}</p>
              <FocusUndoButton named={props.status !== null} />
            </div>
          </section>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
      {/* The chat composer's bottom inset. */}
      <div
        aria-hidden
        className="h-[calc(env(safe-area-inset-bottom)+1rem)] sm:h-[calc(env(safe-area-inset-bottom)+1.25rem)]"
      />
    </div>
  );
}

/** One of the tray's actions, with its key beside it. */
export function FocusTrayButton({
  shortcut,
  children,
  ...props
}: { readonly shortcut: InboxShortcutId } & Omit<
  ComponentProps<typeof Button>,
  "size" | "variant" | "aria-keyshortcuts"
>) {
  const { inboxShortcuts } = useForkSettings();
  const keyLabel = inboxShortcutLabel(inboxShortcuts, shortcut, navigator.platform);
  return (
    <Button
      {...props}
      size="sm"
      variant="ghost"
      aria-keyshortcuts={inboxAriaKeyShortcut(inboxShortcuts, shortcut, navigator.platform)}
    >
      {children}
      {keyLabel === null ? null : <Kbd aria-hidden>{keyLabel}</Kbd>}
    </Button>
  );
}

/** Four or more answers take two rows, their labels cut to a line each. */
const ONE_ROW = 3;
/** About what fits a tile in one row (two lines of it) and in two. */
const TILE_CHARS = [0, 80, 80, 48] as const;
const CELL_CHARS = 24;

/** Whether the tray cuts any of these answers, so the card lists them in full. */
export const focusAnswersCut = (labels: ReadonlyArray<string>): boolean =>
  labels.length > 9 ||
  labels.some(
    (label) => label.length > (labels.length <= ONE_ROW ? TILE_CHARS[labels.length]! : CELL_CHARS),
  );

/** The answers, each on its digit. The recommended one is filled. */
export function FocusOptions(props: {
  readonly options: ReadonlyArray<{ readonly label: string; readonly recommended?: boolean }>;
  /** The place of the one going out. Two may read alike, so a place names one, not its words. */
  readonly pending: number | null;
  readonly locked: boolean;
  readonly onPick: (index: number) => void;
}) {
  const gt = useGT();
  const { inboxShortcuts } = useForkSettings();
  const { options } = props;
  const oneRow = options.length <= ONE_ROW;
  const columns = oneRow ? Math.max(2, options.length) : Math.ceil(options.length / 2);
  return (
    <div
      role="group"
      aria-label={gt`Answers`}
      className={cn("grid min-w-0 gap-1.5", oneRow && "h-14")}
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {options.map((option, index) => {
        const digit = index < 9 ? index + 1 : null;
        const keyLabel =
          digit === null ? null : inboxAnswerLabel(inboxShortcuts, digit, navigator.platform);
        const button = (
          <Button
            // oxlint-disable-next-line react/no-array-index-key -- a decision's answers never reorder, and two may read alike
            key={index}
            size={oneRow ? "multiline" : "default"}
            variant={option.recommended ? "default" : "outline"}
            className="min-w-0 justify-start text-start"
            data-board-option={digit ?? undefined}
            aria-keyshortcuts={
              digit === null
                ? undefined
                : inboxAriaKeyShortcut(inboxShortcuts, "answer", navigator.platform, digit)
            }
            // Not `disabled`: focus stays on the button that sent.
            aria-disabled={props.locked || undefined}
            onClick={(event) => {
              // A double-click's second click was meant for the decision before.
              if (event.detail > 1 || props.locked) return;
              noteFocusPress(event.currentTarget, option.label);
              props.onPick(index);
            }}
          >
            {keyLabel === null ? null : (
              <span
                aria-hidden
                className={cn(
                  "shrink-0 font-medium text-xs tabular-nums",
                  option.recommended ? "text-primary-foreground/80" : "text-muted-foreground",
                )}
              >
                {keyLabel}
              </span>
            )}
            <span
              className={cn("min-w-0 flex-1", oneRow ? "line-clamp-2 wrap-anywhere" : "truncate")}
            >
              {option.label}
            </span>
            {option.recommended ? <span className="sr-only">{gt`(recommended)`}</span> : null}
            {props.pending === index ? <Spinner size="sm" aria-hidden /> : null}
          </Button>
        );
        return oneRow || option.label.length <= CELL_CHARS ? (
          button
        ) : (
          // oxlint-disable-next-line react/no-array-index-key -- as its button
          <SharedTooltipTrigger key={index} render={button} label={option.label} />
        );
      })}
    </div>
  );
}

/** The tray's words where answers would be, with the one thing left to do. */
export function FocusTrayNote(props: {
  readonly children: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3 px-1">
      <p className="line-clamp-3 min-w-0 flex-1 text-sm">{props.children}</p>
      {props.action}
    </div>
  );
}

export function FocusNextButton(props: { readonly onNext: () => void }) {
  return (
    <Button size="default" onClick={props.onNext}>
      <T context="goes to the next decision">Next</T>
      <ArrowRightIcon />
    </Button>
  );
}

/** An ask's tray. */
export function FocusAskTray(props: {
  readonly row: BoardItemRow;
  readonly destination: ReturnType<typeof useAskDestination>;
  readonly answer: ReturnType<typeof useFocusAnswer>;
  readonly model: InboxModel;
  /** Where it is listed, for the times it can move to; null while it can't move. */
  readonly place: InboxMovePlace | null;
  readonly idle: string | null;
  readonly onReply: () => void;
  readonly onRouted: () => void;
  readonly onNext: () => void;
}) {
  const gt = useGT();
  const { row, destination, answer } = props;
  const { item, desk } = row;
  const { placed, connected } = destination;
  const { environments } = useEnvironments();
  const draft = useHasInboxReply(row.key);
  const moveAsk = useMoveInboxAsk(props.model, { threadRef: null });
  const options = boardItemAnswers(item);
  const machine = environments.find(
    (entry) => entry.environmentId === placed?.environmentId,
  )?.label;
  const goTo = (picked: Parameters<typeof destination.pick>[0]) => {
    destination.pick(picked);
    props.onRouted();
  };
  const routeMenu = (
    <AnswerRouteMenu
      desk={desk}
      readChoices={destination.readChoices}
      currentKey={placed === null ? null : boardDestinationKey(placed)}
      overridden={destination.overridden}
      onPick={goTo}
    />
  );
  return (
    <FocusTray
      idle={props.idle}
      destination={
        placed === null ? (
          <>
            <span className="truncate">{gt`Nowhere to send answers yet`}</span>
            {destination.gone && answer.open ? routeMenu : null}
          </>
        ) : (
          <>
            <FocusDestination target={placed} desk={destination.inDesk ? desk.name : undefined} />
            {answer.open ? routeMenu : null}
            {placed.kind === "new" && connected && answer.open ? (
              <BoardNewThreadControls
                itemKey={row.key}
                environmentId={EnvironmentId.make(placed.environmentId)}
                projectId={ProjectId.make(placed.projectId)}
              />
            ) : null}
          </>
        )
      }
      actions={
        <>
          {destination.gone || answer.given !== null ? null : (
            <FocusTrayButton shortcut="reply" data-focus-reply onClick={props.onReply}>
              {draft && answer.open ? <SquarePenIcon /> : <ReplyIcon />}
              {draft && answer.open
                ? gt({ context: "opens an unsent reply" })`Draft`
                : gt({ context: "verb, opens the field to write an answer" })`Reply`}
            </FocusTrayButton>
          )}
          {props.place === null || !answer.open || destination.gone ? null : (
            <Menu>
              <MenuTrigger
                render={<FocusTrayButton shortcut="later" data-focus-later />}
                disabled={answer.pending}
              >
                <AlarmClockIcon />
                {gt({ context: "verb, opens a menu of times to bring an ask back" })`Later`}
              </MenuTrigger>
              <MenuPopup align="end" side="top">
                <InboxMoveMenuItems
                  place={props.place}
                  submenu={false}
                  onMove={(move) => void moveAsk(row, move)}
                />
              </MenuPopup>
            </Menu>
          )}
        </>
      }
      status={
        answer.error !== null ? (
          <span role="alert" className="min-w-0 truncate text-destructive-foreground">
            {answer.error}
          </span>
        ) : placed !== null && !connected && answer.open ? (
          <span className="min-w-0 truncate text-warning-foreground">
            {machine === undefined
              ? gt`Its machine is offline. Your answer can go once it is back.`
              : gt`${{ machine }} is offline. Your answer can go once it is back.`}
          </span>
        ) : answer.pending ? (
          <span>{gt`Sending…`}</span>
        ) : null
      }
    >
      {answer.given !== null ? (
        <FocusTrayNote action={<FocusNextButton onNext={props.onNext} />}>
          {gt`You answered: ${{ answer: boardAnswerPreview(answer.given) }}`}
        </FocusTrayNote>
      ) : answer.sent !== null ? (
        <FocusTrayNote action={<FocusNextButton onNext={props.onNext} />}>
          {gt`You answered: ${{ answer: boardAnswerPreview(answer.sent.answer) }}`}
        </FocusTrayNote>
      ) : !answer.open ? (
        <FocusTrayNote action={<FocusNextButton onNext={props.onNext} />}>
          {gt`The bot is working on your answer.`}
        </FocusTrayNote>
      ) : destination.gone ? (
        <FocusGonePlace
          instead={destination.instead}
          draft={draft}
          onPick={() => goTo(destination.instead)}
        />
      ) : options.length === 0 ? (
        <div className="grid h-14">
          <Button
            size="multiline"
            variant="outline"
            className="justify-start"
            onClick={props.onReply}
          >
            <span className="text-muted-foreground">{gt`Write an answer…`}</span>
          </Button>
        </div>
      ) : (
        <FocusOptions
          options={options}
          pending={null}
          locked={answer.locked}
          onPick={(index) => answer.send(options[index]!.label)}
        />
      )}
    </FocusTray>
  );
}

/** An ask whose thread is gone: its answer goes elsewhere only once the user says so. */
function FocusGonePlace(props: {
  readonly instead: ReturnType<typeof useAskDestination>["instead"];
  /** Something was typed for it, which goes along. */
  readonly draft: boolean;
  readonly onPick: () => void;
}) {
  const gt = useGT();
  const name = useDestinationName(props.instead);
  return (
    <FocusTrayNote
      action={
        props.instead === null ? null : (
          <Button size="default" className="max-w-56" onClick={props.onPick}>
            <span className="min-w-0 truncate">{gt`Use ${{ thread: name }}`}</span>
          </Button>
        )
      }
    >
      {props.draft
        ? gt`The thread this answer was for is gone. Pick where it should go. Your draft is kept.`
        : gt`The thread this answer was for is gone. Pick where it should go.`}
    </FocusTrayNote>
  );
}

type FocusTarget =
  | { readonly kind: "thread"; readonly environmentId: string; readonly threadId: string }
  | { readonly kind: "new"; readonly projectTitle: string };

/** Where answers go, by name; empty for nowhere. */
export function useDestinationName(target: FocusTarget | null): string {
  const gt = useGT();
  const thread = useThreadShell(
    target?.kind === "thread"
      ? scopeThreadRef(EnvironmentId.make(target.environmentId), ThreadId.make(target.threadId))
      : null,
  );
  if (target === null) return "";
  if (target.kind === "new") return gt`a new thread in ${{ project: target.projectTitle }}`;
  return thread === null ? gt`its thread` : inboxThreadTitle(thread.title, gt);
}

/** "To Reader survey": where the tray's answers go. */
export function FocusDestination(props: {
  readonly target: FocusTarget;
  /** The desk a new thread starts in, in its own project. */
  readonly desk?: string | undefined;
}) {
  const gt = useGT();
  const { target, desk } = props;
  const name = useDestinationName(target);
  if (target.kind === "new") {
    return (
      <span data-focus-destination className="min-w-0 truncate text-foreground">
        {gt`New thread in ${{ project: desk ?? target.projectTitle }}`}
      </span>
    );
  }
  return (
    <span data-focus-destination className="min-w-0 truncate">
      <T context="before the thread an answer goes to">To</T>{" "}
      <span className="text-foreground">{name}</span>
    </span>
  );
}

/** "Answered "Harbor photo"": the answer before this decision, while it can be taken back. */
function FocusHeldLine(props: { readonly answer: string }) {
  const gt = useGT();
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <CheckIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">
        {gt`Answered “${{ answer: boardAnswerPreview(props.answer) }}”`}
      </span>
    </span>
  );
}

/**
 * Takes the held answer back, and opens its ask again; nothing while none is held. `named` says
 * which answer, where no line beside it does.
 */
export function FocusUndoButton(props: { readonly named?: boolean }) {
  const gt = useGT();
  const held = useFocusOutbox(heldEntry);
  const { inboxShortcuts } = useForkSettings();
  const keyLabel = inboxShortcutLabel(inboxShortcuts, "undo", navigator.platform);
  if (held === null) return null;
  return (
    <button
      type="button"
      className={cn(
        "flex shrink-0 cursor-pointer items-center text-xs",
        props.named && "ms-auto max-w-48",
        ASK_LINK_CLASS,
      )}
      aria-keyshortcuts={inboxAriaKeyShortcut(inboxShortcuts, "undo", navigator.platform)}
      onClick={() => focusPageActions()?.undo()}
    >
      {props.named ? (
        <span className="min-w-0 truncate">
          {gt({
            context: "takes back the answer just given",
          })`Undo “${{ answer: boardAnswerPreview(held.answer) }}”`}
        </span>
      ) : (
        <T context="takes back the answer just given">Undo</T>
      )}
      {keyLabel === null ? null : (
        <Kbd aria-hidden className="ms-1.5">
          {keyLabel}
        </Kbd>
      )}
    </button>
  );
}

/** "Sent "Harbor photo" to Reader survey": the answer before this decision, for a moment. */
export function FocusSentLine() {
  const gt = useGT();
  const held = useFocusOutbox(heldEntry);
  const notice = useFocusStore((state) => state.sent);
  const [sentAnswers] = useBoardSentAnswers();
  const space = useActiveSpaceViewKey();
  // Another Space's line would name an answer that isn't its own.
  const entry = notice === null || notice.space !== space ? undefined : sentAnswers[notice.key];
  if (held !== null) return <FocusHeldLine answer={held.answer} />;
  if (entry === undefined) return null;
  return (
    <span data-focus-sent className="flex min-w-0 items-center gap-1.5">
      <CheckIcon aria-hidden className="size-3.5 shrink-0 text-success" />
      <span className="min-w-0 truncate">
        {gt`Sent “${{ answer: boardAnswerPreview(entry.answer) }}”`}
      </span>
      <SentAnswerLink sent={entry} className={cn("shrink-0", ASK_LINK_CLASS)}>
        {gt({ context: "opens the thread at the answer just sent" })`Show`}
      </SentAnswerLink>
    </span>
  );
}
