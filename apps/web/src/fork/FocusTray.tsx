import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { T, useGT } from "gt-react";
import { AlarmClockIcon, ArrowRightIcon, CheckIcon, ReplyIcon, SquarePenIcon } from "lucide-react";
import { useEffect, type ComponentProps, type ReactNode } from "react";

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
import { useFocusHold } from "./focusHold";
import { focusPageActions, useFocusStore } from "./focusView";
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
            className="relative z-10 flex flex-col gap-1.5 rounded-2xl p-2.5 pb-1.5"
          >
            <div className="flex h-8 min-w-0 items-center gap-2 ps-1 text-muted-foreground text-xs sm:h-7">
              <div className="flex min-w-0 flex-1 items-center gap-1">{props.destination}</div>
              <div className="flex shrink-0 items-center gap-1">{props.actions}</div>
            </div>
            <div className="flex h-21 min-w-0 flex-col justify-center sm:h-19">
              {props.children}
            </div>
            <div
              role="status"
              className="peer flex h-5 min-w-0 items-center gap-1.5 ps-1 text-muted-foreground text-xs empty:hidden"
            >
              {props.status}
            </div>
            <p className="hidden h-5 min-w-0 items-center ps-1 text-muted-foreground text-xs peer-empty:flex">
              <span className="truncate">{props.idle}</span>
            </p>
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
  readonly pending: string | null;
  readonly locked: boolean;
  readonly onPick: (label: string) => void;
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
            key={option.label}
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
              props.onPick(option.label);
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
            {props.pending === option.label ? <Spinner size="sm" aria-hidden /> : null}
          </Button>
        );
        return oneRow || option.label.length <= CELL_CHARS ? (
          button
        ) : (
          <SharedTooltipTrigger key={option.label} render={button} label={option.label} />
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
  return (
    <FocusTray
      idle={props.idle}
      destination={
        placed === null ? (
          <span className="truncate">{gt`Nowhere to send answers yet`}</span>
        ) : (
          <>
            <FocusDestination target={placed} />
            {answer.open ? (
              <AnswerRouteMenu
                desk={desk}
                readChoices={destination.readChoices}
                currentKey={boardDestinationKey(placed)}
                overridden={destination.overridden}
                onPick={(picked) => {
                  destination.pick(picked);
                  props.onRouted();
                }}
              />
            ) : null}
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
          <FocusTrayButton shortcut="reply" data-focus-reply onClick={props.onReply}>
            {draft && answer.open ? <SquarePenIcon /> : <ReplyIcon />}
            {draft && answer.open
              ? gt({ context: "opens an unsent reply" })`Draft`
              : gt({ context: "verb, opens the field to write an answer" })`Reply`}
          </FocusTrayButton>
          {props.place === null || !answer.open ? null : (
            <Menu>
              <MenuTrigger
                render={<FocusTrayButton shortcut="later" data-focus-later />}
                disabled={answer.pending !== null}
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
        ) : answer.pending !== null ? (
          <span>{gt`Sending…`}</span>
        ) : (
          <FocusSentLine />
        )
      }
    >
      {answer.held !== null ? (
        <FocusTrayNote action={<FocusNextButton onNext={props.onNext} />}>
          {gt`You answered: ${{ answer: boardAnswerPreview(answer.held) }}`}
        </FocusTrayNote>
      ) : answer.sent !== null ? (
        <FocusTrayNote action={<FocusNextButton onNext={props.onNext} />}>
          {gt`You answered: ${{ answer: boardAnswerPreview(answer.sent.answer) }}`}
        </FocusTrayNote>
      ) : !answer.open ? (
        <FocusTrayNote action={<FocusNextButton onNext={props.onNext} />}>
          {gt`The bot is working on your answer.`}
        </FocusTrayNote>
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
          pending={answer.pending}
          locked={answer.locked}
          onPick={(label) => void answer.send(label)}
        />
      )}
    </FocusTray>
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
export function FocusDestination(props: { readonly target: FocusTarget }) {
  const name = useDestinationName(props.target);
  return (
    <span data-focus-destination className="min-w-0 truncate">
      <T context="before the thread an answer goes to">To</T>{" "}
      <span className="text-foreground">{name}</span>
    </span>
  );
}

/** "Answered "Harbor photo"  Undo": the answer before this decision, while it can be taken back. */
function FocusHeldLine(props: { readonly answer: string }) {
  const gt = useGT();
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <CheckIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">
        {gt`Answered “${{ answer: boardAnswerPreview(props.answer) }}”`}
      </span>
      <FocusUndoButton />
    </span>
  );
}

/** Takes the held answer back, and opens its ask again. */
export function FocusUndoButton() {
  const { inboxShortcuts } = useForkSettings();
  const keyLabel = inboxShortcutLabel(inboxShortcuts, "undo", navigator.platform);
  return (
    <button
      type="button"
      data-focus-undo
      className={cn("shrink-0 cursor-pointer", ASK_LINK_CLASS)}
      aria-keyshortcuts={inboxAriaKeyShortcut(inboxShortcuts, "undo", navigator.platform)}
      onClick={() => focusPageActions()?.undo()}
    >
      <T context="takes back the answer just given">Undo</T>
      {keyLabel === null ? null : (
        <Kbd aria-hidden className="ms-1.5">
          {keyLabel}
        </Kbd>
      )}
    </button>
  );
}

/** How long the line for an answer that went out stays. */
const SENT_LINE_MS = 8_000;

/** "Sent "Harbor photo" to Reader survey": the answer before this decision, for a moment. */
export function FocusSentLine() {
  const gt = useGT();
  const held = useFocusHold((state) => state.held);
  const notice = useFocusStore((state) => state.sent);
  const [sentAnswers] = useBoardSentAnswers();
  const at = notice?.at ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one timer for how long the line shows
  useEffect(() => {
    if (at === null) return;
    const timer = setTimeout(
      () => useFocusStore.setState((state) => (state.sent?.at === at ? { sent: null } : state)),
      SENT_LINE_MS,
    );
    return () => clearTimeout(timer);
  }, [at]);
  const entry = notice === null ? undefined : sentAnswers[notice.key];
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
