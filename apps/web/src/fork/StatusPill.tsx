import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon, CircleAlertIcon } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";

import { ComposerBanner, type ComposerBannerVariant } from "~/components/chat/ComposerBanner";
import {
  ComposerBannerStack,
  isUrgentNotice,
  type ComposerBannerStackItem,
} from "~/components/chat/ComposerBannerStack";
import {
  ComposerDictationLevel,
  ComposerDictationLevelPill,
} from "~/components/chat/ComposerSpeechButton";
import { formatWorkingTimerNow } from "~/components/chat/TimelineWorkGroupRows.logic";
import { Button } from "~/components/ui/button";
import { useLiveRegion } from "~/hooks/useLiveRegion";
import { isEditableFocused } from "~/lib/editableFocus";
import { tickTextContent } from "~/lib/tickTextContent";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { dropSecondPress } from "./inboxSecondPress";
import { KeptFieldsContext } from "./keptFields";
import {
  pillKeptFields,
  pillOpenKey,
  setPillOpen,
  showPillItem,
  useStatusPillStore,
} from "./statusPill";

interface StatusPillItemBase {
  readonly id: string;
  /** Waits on the user, so it comes before everything else. */
  readonly waits: boolean;
}

/** A state that folds to one line: its icon, name and time. */
export interface StatusPillFoldingItem extends StatusPillItemBase {
  readonly kind: "folding";
  readonly variant?: ComposerBannerVariant;
  readonly icon: ReactNode;
  readonly label: string;
  /** Its first line, beside the label while folded. */
  readonly detail: string | null;
  readonly since: string | null;
  readonly startsOpen: boolean;
  /** The provider's question: Space and Inbox keys leave its digits alone, folded too. */
  readonly question?: boolean;
  /** The user's answer to it failed, which it says when shown. */
  readonly failed?: boolean;
  readonly body: ReactNode;
}

/** A notice, one line already, with its buttons on it. */
interface StatusPillNoticeItem extends StatusPillItemBase {
  readonly kind: "notice";
  readonly notice: ComposerBannerStackItem;
}

export type StatusPillItem = StatusPillFoldingItem | StatusPillNoticeItem;

export interface PillAnnouncement {
  readonly id: string;
  readonly text: string;
}

interface PillFocus {
  readonly itemId: string | null;
  readonly step: string | undefined;
  readonly field: boolean;
  /** The keyboard put it there. After a click, what's typed next is for the message box. */
  keyboard: boolean;
  /** Around the pill and the message box, whose banner may hold the folded pill. */
  readonly place: HTMLElement | null;
}

const PLACE = "[data-chat-composer-overlay]";

const PILL_FIELD = "input:not([type=hidden]), textarea";

const FADE_IN =
  "transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none";

const SETTLE_MS = 300;

/** Lets a press already on its way when this appeared fall on nothing instead of a new button. */
function letPressesPass(node: HTMLElement | null) {
  if (node === null) return;
  node.style.pointerEvents = "none";
  const timer = window.setTimeout(() => (node.style.pointerEvents = ""), SETTLE_MS);
  return () => window.clearTimeout(timer);
}

/** A key still held from before never presses what the pill now shows. */
function dropHeldKey(event: KeyboardEvent) {
  if (!event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
  if (isEditableFocused(event.target)) return;
  event.preventDefault();
  event.stopPropagation();
}

/**
 * The chat's one status, centered above its message box: what waits on the user, else an error, a
 * notice, or the work under way. Several show one at a time, with a count and a step between them.
 */
export function StatusPill(props: {
  readonly threadKey: string;
  readonly environmentId: EnvironmentId;
  readonly items: ReadonlyArray<StatusPillItem>;
  readonly shown: StatusPillItem | null;
  readonly announcements: ReadonlyArray<PillAnnouncement>;
  /** Folded, it is a StatusPillChip on another banner. */
  readonly foldsAway: boolean;
}) {
  const { threadKey, items, announcements } = props;
  const voice = useStatusPillStore((state) => state.voice[threadKey] ?? null);
  const open = usePillOpen(threadKey, props.shown);
  const shown = open || !props.foldsAway ? props.shown : null;

  const frameRef = useRef<HTMLDivElement>(null);
  const { regionRef, announce } = useLiveRegion();
  const announced = useRef<ReadonlySet<string>>(new Set());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes each new state once to the live region: the pill mounts and unmounts what it shows, so a role on that would repeat it
  useEffect(() => {
    const before = announced.current;
    const texts = announcements.flatMap(({ id, text }) => (before.has(id) ? [] : [text]));
    const now = new Set(announcements.map(({ id }) => id));
    for (const item of items) {
      if (before.has(item.id)) now.add(item.id);
      else if (item === shown && item.kind === "notice" && isUrgentNotice(item.notice)) {
        now.add(item.id);
        texts.push(
          frameRef.current?.querySelector("[data-composer-banner-stack]")?.textContent ?? "",
        );
      }
    }
    announced.current = now;
    if (texts.length > 0) announce(texts.join(". "));
  });

  // What of the pill had focus.
  const focused = useRef<PillFocus | null>(null);
  const stepped = useRef(false);
  const shownRequest = shown?.waits ? shown.id : null;
  const lastRequest = useRef(shownRequest);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- after a commit that swaps the shown item or folds it, drops the press that answered the last one and returns focus the swap took from the page
  useLayoutEffect(() => {
    if (
      lastRequest.current !== null &&
      shownRequest !== null &&
      lastRequest.current !== shownRequest &&
      !stepped.current
    ) {
      dropSecondPress();
    }
    lastRequest.current = shownRequest;
    stepped.current = false;
    const last = focused.current;
    if (last === null || last.place === null || props.shown === null) return;
    const page = last.place.ownerDocument;
    if (page.activeElement !== null && page.activeElement !== page.body) {
      if (!frameRef.current?.contains(page.activeElement)) focused.current = null;
      return;
    }
    const same = last.itemId === props.shown.id;
    const find = (selector: string) => last.place?.querySelector<HTMLElement>(selector);
    // A reload can take the request off the page for a moment: its field gets the keyboard back.
    const next =
      last.field && same
        ? (find(`[data-status-pill] :is(${PILL_FIELD})`) ?? find("[data-pill-toggle]"))
        : last.keyboard && (last.step !== undefined || same || props.shown.waits)
          ? ((last.step === undefined ? null : find(`[data-pill-step="${last.step}"]`)) ??
            find("[data-pill-toggle]"))
          : null;
    if (next) next.focus({ preventScroll: true });
    else focused.current = null;
  });

  const step = (delta: number) => {
    const index = items.findIndex((item) => item.id === shown?.id);
    const next = items[(index + delta + items.length) % items.length];
    if (next === undefined) return;
    stepped.current = true;
    showPillItem(
      threadKey,
      next.id,
      items.map(({ id }) => id),
    );
  };
  const steps =
    items.length > 1 && shown !== null ? (
      <PillSteps
        position={items.indexOf(shown) + 1}
        count={items.length}
        errorWaits={errorWaitsBehind(items, shown)}
        onStep={step}
      />
    ) : null;

  // No role="status", which some readers drop in Chromium; see ThreadActivityAnnouncer.
  const announcer = <div ref={regionRef} aria-live="polite" className="sr-only" />;
  const meter =
    voice === null ? null : (
      <span className="flex w-20 shrink-0 items-center" data-pill-voice>
        <ComposerDictationLevel size="compact" ownerKey={voice.ownerKey} live={voice.live} />
      </span>
    );
  if (shown === null && voice === null) return <>{announcer}</>;
  return (
    <>
      {announcer}
      <div
        ref={frameRef}
        data-status-pill
        className="mb-2 flex min-w-0 justify-center"
        onKeyDownCapture={(event) => {
          if (focused.current !== null) focused.current.keyboard = true;
          dropHeldKey(event);
        }}
        onPointerDownCapture={() => {
          if (focused.current !== null) focused.current.keyboard = false;
        }}
        onFocusCapture={(event: FocusEvent<HTMLElement>) => {
          focused.current = {
            itemId: shown?.id ?? null,
            step: event.target.closest<HTMLElement>("[data-pill-step]")?.dataset.pillStep,
            field: event.target.matches(PILL_FIELD),
            keyboard: event.target.matches(":focus-visible"),
            place: event.currentTarget.closest<HTMLElement>(PLACE),
          };
        }}
        onBlurCapture={() => (focused.current = null)}
      >
        {shown?.kind === "folding" ? (
          <FoldingPill
            key={shown.id}
            threadKey={threadKey}
            environmentId={props.environmentId}
            item={shown}
            open={open}
            steps={steps}
            meter={meter}
          />
        ) : shown?.kind === "notice" ? (
          <div key={shown.id} ref={letPressesPass} className="w-full max-w-xl">
            <ComposerBannerStack
              detached
              quiet
              items={[
                {
                  ...shown.notice,
                  // Always one fragment, so its buttons stay the same elements as the rest comes.
                  actions:
                    shown.notice.actions || meter || steps ? (
                      <>
                        {shown.notice.actions}
                        {meter}
                        {steps}
                      </>
                    ) : undefined,
                },
              ]}
            />
          </div>
        ) : voice !== null ? (
          <ComposerDictationLevelPill ownerKey={voice.ownerKey} live={voice.live} />
        ) : null}
      </div>
    </>
  );
}

function usePillOpen(threadKey: string, item: StatusPillItem | null): boolean {
  const chosen = useStatusPillStore((state) =>
    item === null ? undefined : state.open[pillOpenKey(threadKey, item.id)],
  );
  return item?.kind === "folding" && (chosen ?? item.startsOpen);
}

/** An error the pill doesn't show now, such as an answer that failed to send. */
const errorWaitsBehind = (items: ReadonlyArray<StatusPillItem>, shown: StatusPillItem) =>
  items.some(
    (item) =>
      item !== shown && item.kind === "folding" && (item.variant === "error" || item.failed),
  );

/** The folded pill as a button on another banner, so an Inbox ask's own layers stay the only ones. */
export function StatusPillChip(props: {
  readonly threadKey: string;
  readonly items: ReadonlyArray<StatusPillItem>;
  readonly shown: StatusPillItem | null;
}) {
  const { threadKey, items, shown } = props;
  const open = usePillOpen(threadKey, shown);
  if (shown?.kind !== "folding" || open) return null;
  return (
    <Button
      ref={letPressesPass}
      size="xs"
      variant="outline"
      data-pill-toggle
      aria-expanded={false}
      onKeyDown={dropHeldKey}
      onClick={(event) => {
        const place = event.currentTarget.closest(PLACE);
        // Chosen too, so a request that comes later doesn't take its place.
        flushSync(() => {
          showPillItem(
            threadKey,
            shown.id,
            items.map(({ id }) => id),
          );
          setPillOpen(threadKey, shown.id, true);
        });
        // The pill takes this button's place: a keyboard's focus goes to it, never to an answer.
        if (event.detail === 0) {
          place?.querySelector<HTMLElement>("[data-pill-toggle]")?.focus({ preventScroll: true });
        }
      }}
    >
      <span aria-hidden className={cn(shown.waits && "text-warning")}>
        {shown.icon}
      </span>
      <span className="max-w-48 truncate">
        {/* A folded error says what went wrong; a request's banner has no room for what it asks. */}
        {shown.waits ? shown.label : (shown.detail ?? shown.label)}
      </span>
      {errorWaitsBehind(items, shown) ? <ErrorWaitsIcon /> : null}
      {items.length > 1 ? (
        <span className="tabular-nums">{`${items.indexOf(shown) + 1}/${items.length}`}</span>
      ) : null}
    </Button>
  );
}

function ErrorWaitsIcon() {
  const gt = useGT();
  return (
    <CircleAlertIcon
      role="img"
      aria-label={gt({ context: "noun, the thread's last error" })`Error`}
      className="size-3.5 shrink-0 text-error"
      data-pill-error-waits
    />
  );
}

function PillSteps(props: {
  readonly position: number;
  readonly count: number;
  readonly errorWaits: boolean;
  readonly onStep: (delta: number) => void;
}) {
  const gt = useGT();
  const { position, count } = props;
  return (
    <span
      role="group"
      aria-label={gt({
        context: "position among the states a chat shows one at a time",
      })`${{ position }} of ${{ count }}`}
      className="flex shrink-0 items-center"
    >
      <Button
        size="icon-xs"
        variant="ghost-muted"
        data-pill-step="previous"
        aria-label={gt({ context: "the state shown before this one" })`Previous`}
        onClick={() => props.onStep(-1)}
      >
        <ChevronLeftIcon />
      </Button>
      {props.errorWaits ? <ErrorWaitsIcon /> : null}
      <ComposerBanner.Count data-pill-count>{`${position}/${count}`}</ComposerBanner.Count>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        data-pill-step="next"
        aria-label={gt({ context: "the state shown after this one" })`Next`}
        onClick={() => props.onStep(1)}
      >
        <ChevronRightIcon />
      </Button>
    </span>
  );
}

function FoldingPill(props: {
  readonly threadKey: string;
  readonly environmentId: EnvironmentId;
  readonly item: StatusPillFoldingItem;
  readonly open: boolean;
  readonly steps: ReactNode;
  readonly meter: ReactNode;
}) {
  const { item, open } = props;
  const bodyId = useId();
  return (
    <ComposerBanner.Root
      detached
      variant={item.variant ?? "default"}
      width="content"
      className={cn(FADE_IN, open && "w-full max-w-xl")}
    >
      {open ? (
        <div
          id={bodyId}
          ref={letPressesPass}
          // The cards bring the chat's frame, which the pill's own takes the place of.
          className="max-h-[min(30rem,60dvh)] overflow-y-auto overscroll-contain *:data-v2-item-type:my-0 *:data-v2-item-type:border-transparent *:data-v2-item-type:bg-transparent"
        >
          <KeptFieldsContext value={pillKeptFields(props.threadKey)}>{item.body}</KeptFieldsContext>
        </div>
      ) : null}
      <div className="flex min-w-0 items-center">
        <ComposerBanner.Row
          render={<button type="button" />}
          data-pill-toggle
          data-pending-user-input-toggle={item.question && !open ? "collapsed" : undefined}
          aria-expanded={open}
          aria-controls={open ? bodyId : undefined}
          onClick={() => setPillOpen(props.threadKey, item.id, !open)}
        >
          <ComposerBanner.Icon className={cn(item.waits && "text-warning")}>
            {item.icon}
          </ComposerBanner.Icon>
          <ComposerBanner.Content>
            <span className="shrink-0 font-medium">{item.label}</span>
            {open || item.detail === null ? null : (
              <span
                className="min-w-0 truncate text-muted-foreground"
                dir={textDirection(item.detail)}
              >
                {item.detail}
              </span>
            )}
            {item.since === null ? null : (
              <PillTime environmentId={props.environmentId} since={item.since} />
            )}
          </ComposerBanner.Content>
          <ComposerBanner.Actions>
            <ComposerBanner.ToggleIcon expanded={open} />
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
        {props.meter}
        {props.steps}
      </div>
    </ComposerBanner.Root>
  );
}

/** Rewrites its own text each second; nothing around it renders for the time. */
function PillTime(props: { readonly environmentId: EnvironmentId; readonly since: string }) {
  const { environmentId, since } = props;
  const m = useMessages();
  return (
    <span
      ref={tickTextContent(() => formatWorkingTimerNow(since, environmentId, m), true)}
      className="shrink-0 text-muted-foreground tabular-nums"
    />
  );
}
