import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import {
  useId,
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { ComposerBanner, type ComposerBannerVariant } from "~/components/chat/ComposerBanner";
import {
  ComposerBannerStack,
  type ComposerBannerStackItem,
} from "~/components/chat/ComposerBannerStack";
import {
  ComposerDictationLevel,
  ComposerDictationLevelPill,
} from "~/components/chat/ComposerSpeechButton";
import { formatWorkingTimerNow } from "~/components/chat/TimelineWorkGroupRows.logic";
import { Button } from "~/components/ui/button";
import { isEditableFocused } from "~/lib/editableFocus";
import { tickTextContent } from "~/lib/tickTextContent";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { dropSecondPress } from "./inboxSecondPress";
import { KeptFieldsContext } from "./keptFields";
import {
  dropAnsweredFields,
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
  /** What screen readers hear when it comes, for a request the chat's announcer doesn't cover. */
  readonly announced?: string;
  readonly body: ReactNode;
}

/** A notice, one line already, with its buttons on it. */
interface StatusPillNoticeItem extends StatusPillItemBase {
  readonly kind: "notice";
  readonly notice: ComposerBannerStackItem;
}

export type StatusPillItem = StatusPillFoldingItem | StatusPillNoticeItem;

interface PillFocus {
  readonly itemId: string | null;
  readonly step: string | undefined;
  readonly field: boolean;
}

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
  /** The answered requests, by line. */
  readonly answered: string;
  /** Folded, it is a StatusPillChip on another banner. */
  readonly foldsAway: boolean;
}) {
  const { threadKey, items, answered } = props;
  const voice = useStatusPillStore((state) => state.voice[threadKey] ?? null);
  const open = usePillOpen(threadKey, props.shown);
  const shown = open || !props.foldsAway ? props.shown : null;

  const waiting = items.flatMap((item) => (item.waits ? [item.id] : []));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears what was typed into answered requests' cards from the memory kept outside React
  useLayoutEffect(() => {
    if (answered !== "") dropAnsweredFields(threadKey, answered.split("\n"));
  }, [threadKey, answered]);

  const frameRef = useRef<HTMLDivElement>(null);
  // What of the pill had the keyboard.
  const focused = useRef<PillFocus | null>(null);
  const shownRequest = shown?.waits ? shown.id : null;
  const lastRequest = useRef(shownRequest);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- after a commit that swaps the shown item or folds it, drops the press that answered the last one and returns focus the swap took from the page
  useLayoutEffect(() => {
    if (lastRequest.current !== null && shownRequest !== null) {
      if (lastRequest.current !== shownRequest) dropSecondPress();
    }
    lastRequest.current = shownRequest;
    const frame = frameRef.current;
    const page = frame?.ownerDocument;
    const last = focused.current;
    if (frame === null || page === undefined || last === null) return;
    if (page.activeElement !== null && page.activeElement !== page.body) {
      if (!frame.contains(page.activeElement)) focused.current = null;
      return;
    }
    // A reload can take the request off the page for a moment: its field gets the keyboard back.
    const sameField = last.field && last.itemId === shown?.id;
    const next =
      (last.step === undefined
        ? null
        : frame.querySelector<HTMLElement>(`[data-pill-step="${last.step}"]`)) ??
      (sameField ? frame.querySelector<HTMLElement>(PILL_FIELD) : null) ??
      frame.querySelector<HTMLElement>("[data-pill-toggle]");
    if (next === null) focused.current = null;
    else next.focus({ preventScroll: true });
  });

  const step = (delta: number) => {
    const index = items.findIndex((item) => item.id === shown?.id);
    const next = items[(index + delta + items.length) % items.length];
    if (next !== undefined) showPillItem(threadKey, next.id, waiting);
  };
  const steps =
    items.length > 1 && shown !== null ? (
      <PillSteps position={items.indexOf(shown) + 1} count={items.length} onStep={step} />
    ) : null;

  const announced = items.find((item) => item.kind === "folding" && item.announced !== undefined);
  const announcer = (
    <span role="status" className="sr-only">
      {announced?.kind === "folding" ? announced.announced : null}
    </span>
  );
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
        onKeyDownCapture={dropHeldKey}
        onFocusCapture={(event: FocusEvent<HTMLElement>) => {
          focused.current = {
            itemId: shown?.id ?? null,
            step: event.target.closest<HTMLElement>("[data-pill-step]")?.dataset.pillStep,
            field: event.target.matches(PILL_FIELD),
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
              items={[
                steps === null && meter === null
                  ? shown.notice
                  : {
                      ...shown.notice,
                      actions: (
                        <>
                          {shown.notice.actions}
                          {meter}
                          {steps}
                        </>
                      ),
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

/** The folded pill as a button on another banner, so an Inbox ask's own layers stay the only ones. */
export function StatusPillChip(props: {
  readonly threadKey: string;
  readonly item: StatusPillItem | null;
  readonly count: number;
}) {
  const { threadKey, item, count } = props;
  const open = usePillOpen(threadKey, item);
  if (item?.kind !== "folding" || open) return null;
  return (
    <Button
      ref={letPressesPass}
      size="xs"
      variant="outline"
      data-pill-toggle
      aria-expanded={false}
      onClick={() => setPillOpen(threadKey, item.id, true)}
    >
      <span aria-hidden className={cn(item.waits && "text-warning")}>
        {item.icon}
      </span>
      <span className="max-w-48 truncate">
        {/* A folded error says what went wrong; a request's banner has no room for what it asks. */}
        {item.waits ? item.label : (item.detail ?? item.label)}
      </span>
      {count > 1 ? <span className="tabular-nums">{`1/${count}`}</span> : null}
    </Button>
  );
}

function PillSteps(props: {
  readonly position: number;
  readonly count: number;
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
  const m = useMessages();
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
              <PillTime environmentId={props.environmentId} since={item.since} m={m} />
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
function PillTime(props: {
  readonly environmentId: EnvironmentId;
  readonly since: string;
  readonly m: ReturnType<typeof useMessages>;
}) {
  const { environmentId, since, m } = props;
  return (
    <span
      ref={tickTextContent(() => formatWorkingTimerNow(since, environmentId, m), true)}
      className="shrink-0 text-muted-foreground tabular-nums"
    />
  );
}
