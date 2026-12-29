import type { WorkflowQuestion, WorkflowStep } from "@t3tools/contracts/workflow";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useEffect, useState, type RefObject } from "react";

import { ESCAPE_LAYER_SELECTOR } from "~/components/chat/composerFocusRedirect";
import { useWorkflowThreadOpen } from "~/components/workflows/useWorkflowThreadOpen";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { observeResize } from "~/lib/observeResize";

export interface AskAboutThread {
  readonly threadId: string;
  /** The linked environment it is on; null for the run's own. */
  readonly environmentId: string | null;
}

/**
 * The thread to ask about a question in: the run's latest finished agent step's, else its latest
 * agent's. Null while the steps, read apart from the question, end before it was asked.
 */
export function askAboutThread(
  question: Pick<WorkflowQuestion, "thread" | "name">,
  steps: readonly Pick<WorkflowStep, "kind" | "name" | "threadId" | "environmentId" | "endedAt">[],
): AskAboutThread | null {
  const asked = steps.some(
    ({ kind, name, endedAt }) => kind === "ask" && name === question.name && endedAt === null,
  );
  if (!asked) return null;
  let latest: { readonly at: number; readonly thread: AskAboutThread } | null = null;
  for (const { kind, threadId, environmentId, endedAt } of steps) {
    if (kind !== "agent" || threadId === null || endedAt === null) continue;
    const at = Date.parse(endedAt);
    if (latest === null || at >= latest.at) latest = { at, thread: { threadId, environmentId } };
  }
  return latest?.thread ?? question.thread;
}

/** `askAboutThread`, or null while this client has no way to open it. */
export function useAskAboutThread(
  viaEnvironmentId: EnvironmentId,
  thread: AskAboutThread | null,
): AskAboutThread | null {
  const { open } = useWorkflowThreadOpen(
    viaEnvironmentId,
    thread?.environmentId == null ? viaEnvironmentId : EnvironmentId.make(thread.environmentId),
  );
  return open === "unavailable" ? null : thread;
}

/** The list, the question and a chat each keep a readable width from here up. */
const BESIDE_MIN_WIDTH = 1000;

/** Whether the page is wide enough for the thread to sit beside the question; `attach` is its ref. */
export function useRoomBeside(pageRef: RefObject<HTMLDivElement | null>) {
  const [room, setRoom] = useState(false);
  const attach = (element: HTMLDivElement | null) => {
    pageRef.current = element;
    if (element === null) return;
    const stop = observeResize(element, () => setRoom(element.clientWidth >= BESIDE_MIN_WIDTH));
    return () => {
      stop();
      pageRef.current = null;
    };
  };
  return { room, attach };
}

/** Escape in the thread's pane, when no menu, call or composition of the chat's own takes it. */
export const leavesAskAbout = (event: KeyboardEvent): boolean =>
  event.key === "Escape" &&
  !event.isComposing &&
  event.keyCode !== 229 &&
  document.querySelector(ESCAPE_LAYER_SELECTOR) === null;

const MESSAGE_BOX = '[data-workspace-area="composer"] [contenteditable="true"]';

/**
 * Moves focus from the pane that was just opened to its message box, which a remote thread mounts
 * late. Focus the person has put elsewhere stays there.
 */
export function useMessageBoxFocus(pane: RefObject<HTMLElement | null>, enabled: boolean) {
  const coarse = useMediaQuery({ pointer: "coarse" });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits for the chat's editor, which mounts once the thread has loaded
  useEffect(() => {
    const region = pane.current;
    if (!enabled || coarse || region === null || document.activeElement !== region) return;
    const settle = () => {
      if (document.activeElement !== region) return true;
      const box = region.querySelector<HTMLElement>(MESSAGE_BOX);
      box?.focus({ preventScroll: true });
      return box !== null;
    };
    if (settle()) return;
    const observer = new MutationObserver(() => {
      if (settle()) observer.disconnect();
    });
    observer.observe(region, {
      attributeFilter: ["contenteditable"],
      childList: true,
      subtree: true,
    });
    return () => observer.disconnect();
  }, [coarse, enabled, pane]);
}
