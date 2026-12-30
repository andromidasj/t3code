import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T } from "gt-react";
import { useEffect, useState, type PointerEvent, type ReactNode } from "react";

import WorkflowThreadPane from "~/components/workflows/WorkflowThreadPane";
import { observeResize } from "~/lib/observeResize";

/** Going through runs or steps, only one rested on this long loads its chat. */
const REST_MS = 350;
/** The steps and a chat each keep a readable width from here up, and the chat some lines. */
const MIN_WIDTH = 672;
const MIN_HEIGHT = 520;

/** Marks a step's chat, whose keys are its own while it has the focus. */
export const STEP_CHAT = "[data-fork-step-chat]";

export const inStepChat = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest(STEP_CHAT) !== null;

/**
 * Moves the focus into the chat pane pressed on, for its buttons that leave the focus where it is:
 * a choice beside the pane would keep it, and take the next Space or Enter.
 */
export function focusPressedPane(event: PointerEvent<HTMLElement>) {
  const pane = event.currentTarget;
  if (event.target instanceof Node && pane.contains(event.target)) {
    if (!pane.contains(document.activeElement)) pane.focus({ preventScroll: true });
  }
}

/** Whether the region the run scrolls in has room for a step's chat; `attach` is the run's ref. */
export function useStepChatRoom() {
  const [room, setRoom] = useState(false);
  const attach = (run: HTMLElement | null) => {
    const region = run?.parentElement;
    if (region == null) return;
    return observeResize(region, () => {
      const fits = region.clientWidth >= MIN_WIDTH && region.clientHeight >= MIN_HEIGHT;
      // An on-screen keyboard lowers the region: the chat being typed in stays.
      if (fits || !inStepChat(document.activeElement)) setRoom(fits);
    });
  };
  return { room, attach };
}

/** What a run's detail gives the step it shows, where there is room for its chat. */
export interface StepChatHost {
  /** What the run links to for the step, which goes above the chat. */
  readonly above: ReactNode;
  /** The run paused at the step, which already says why it failed. */
  readonly saidWhy: boolean;
  /** The user clicked, scrolled or typed in the chat, so it is the one to stay. */
  readonly onUse: () => void;
  /** The pointer came over the chat, or left it. */
  readonly onOver: (over: boolean) => void;
}

/** An agent step's own chat in its run's detail; key it by the thread. */
export function WorkflowStepChat(props: {
  readonly viaEnvironmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly host: StepChatHost;
  /** What to show of the step when its thread is gone. */
  readonly instead: ReactNode;
}) {
  const { onUse, onOver } = props.host;
  const [rested, setRested] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer, so passing over a step loads nothing
  useEffect(() => {
    const timer = window.setTimeout(() => setRested(true), REST_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div
      data-fork-step-chat
      // Clicking its text puts the keys in the chat, not only its message box.
      tabIndex={-1}
      className="mt-3 flex min-h-80 min-w-0 flex-1 flex-col border-t border-border/60 outline-none"
      onFocus={onUse}
      onPointerDown={(event) => {
        onUse();
        focusPressedPane(event);
      }}
      onWheel={onUse}
      onTouchMove={onUse}
      onPointerEnter={(event) => event.pointerType === "mouse" && onOver(true)}
      onPointerLeave={() => onOver(false)}
    >
      {rested ? (
        <WorkflowThreadPane
          viaEnvironmentId={props.viaEnvironmentId}
          threadRef={props.threadRef}
          forkGone={props.instead}
        />
      ) : (
        <p className="p-3 text-xs text-muted-foreground" role="status">
          <T>Loading the thread…</T>
        </p>
      )}
    </div>
  );
}
