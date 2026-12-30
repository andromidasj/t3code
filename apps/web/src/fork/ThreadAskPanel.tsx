import { useAtomValue } from "@effect/atom-react";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { use, useEffect, useRef, useSyncExternalStore } from "react";

import { BackgroundThreadContext } from "~/components/chat/backgroundThread";
import {
  isComposerEditorElement,
  pendingQuestionShortcutDigit,
  subscribeToDocumentFocus,
} from "~/components/chat/ComposerPendingUserInputPanel";
import { isSideChatShortcutTarget } from "~/components/chat/useChatShortcuts";
import { composerDraftHasUserContent, useComposerDraftStore } from "~/composerDraftStore";
import { useClientSettings } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { openAssistantCitation } from "~/lib/assistantCitationNavigation";
import { isEditableFocused } from "~/lib/editableFocus";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { isMacPlatform } from "~/lib/utils";
import { primaryServerKeybindingsAtom } from "~/state/server";

import { askExplainPrompt } from "./askChat.logic";
import {
  boxInUse,
  moveMessageBack,
  moveMessageToAsk,
  moveUnsentToBox,
  useMovedMessage,
} from "./askFromMessage";
import { AskPanelView, SendingAnswers, UnsentAnswers } from "./AskPanelView";
import { hasWritten, unsentPicks, type AskPanelRow } from "./askPanel.logic";
import {
  closeWords,
  dropUnsent,
  foldAsks,
  openAsk,
  openWords,
  pickAsk,
  setAskProblem,
  skipAsk,
  writeAsk,
} from "./askPanelStore";
import { askSendKey } from "./askSendKey";
import { isChatsKey, MAX_CHOICE_DIGIT, numberPicks } from "./chatKeys";
import { useAskOutcomes } from "./threadAskStore";
import { useAskPanel } from "./useAskPanel";

const QUOTE_LENGTH = 500;

/** Whether the focus is on nothing that has an Enter of its own, or on a choice already picked. */
const sendsOnEnter = (target: EventTarget | null) =>
  target instanceof Element &&
  (target === target.ownerDocument.body ||
    target.closest('[data-ask-choice][aria-pressed="true"]:not([aria-expanded])') !== null);

/**
 * The open asks of a thread whose Space's threads are the inbox, and the only place that answers
 * them. A lone ask sends as a choice is picked; several, or one while the message box is in use,
 * wait for the box's Send, which takes the answers first, and with its next press the message.
 */
export function ThreadAskPanel(props: {
  readonly threadRef: ScopedThreadRef;
  /**
   * The thread waits on an approval or a question of its provider, or the composer holds a queued
   * message's edit: they come first.
   */
  readonly blocked: boolean;
  /**
   * Does what the message box's Send does; `next` goes on to the next thread after. False when
   * there was nothing to do.
   */
  readonly onSend: (next: boolean, event?: KeyboardEvent) => boolean;
  /** Asks the thread's bot in a side chat; absent where side chats aren't available. */
  readonly onExplain: ((prompt: string, title: string) => void) | undefined;
}) {
  const { threadRef, blocked } = props;
  const messages = useMessages();
  const { key, open, asks, sending, state, filesOf, model } = useAskPanel(threadRef);
  const hasMessage = useComposerDraftStore((store) =>
    composerDraftHasUserContent(store.getComposerDraft(threadRef)),
  );
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const sendShortcut = useClientSettings((settings) => settings.sendShortcut);
  const backgroundThread = use(BackgroundThreadContext);
  const ownerDocument = useOwnerWindow().document;
  const navigate = useNavigate();
  const unsent = unsentPicks(asks, state, sending, useAskOutcomes(threadRef), filesOf);
  const folded = state.folded || blocked || model.rests;
  const panelRef = useRef<HTMLDivElement>(null);
  const listens = asks.length > 0 && !blocked && !backgroundThread;

  const choose = useStableCallback((row: AskPanelRow, index: number) => {
    const choice = row.ask.choices[index];
    if (choice === undefined) return;
    setAskProblem(key, null);
    pickAsk(key, asks, row.ask, { answer: choice.label, choice: index });
    if (asks.length === 1 && !boxInUse(threadRef)) props.onSend(true);
  });
  const current = model.rows[model.current];
  const hasMoved = useMovedMessage(key, current, state, filesOf);
  const choices = current?.ask.choices.length ?? 0;
  // The one after the choices answers in words.
  const digits =
    folded || backgroundThread || choices === 0 ? 0 : Math.min(choices + 1, MAX_CHOICE_DIGIT);
  const composerFocused = useSyncExternalStore(
    (onChange) => subscribeToDocumentFocus(ownerDocument, onChange),
    () => isComposerEditorElement(ownerDocument.activeElement),
  );
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      isSideChatShortcutTarget(event.target) ||
      !isChatsKey(panelRef.current, event.target)
    ) {
      return;
    }
    // Ctrl with a digit is a Space's shortcut, which a provider's question takes and this doesn't.
    const digit = digits === 0 || event.ctrlKey ? null : pendingQuestionShortcutDigit(event);
    if (digit !== null && digit <= digits && current !== undefined) {
      event.preventDefault();
      if (event.repeat) return;
      const choice = panelRef.current?.querySelector<HTMLElement>(`[data-ask-choice="${digit}"]`);
      if (!numberPicks(choice)) return;
      if (digit <= choices) choose(current, digit - 1);
      else choice?.click();
      return;
    }
    // The composer handles its own send-and-next key.
    if (
      event.repeat ||
      isEditableFocused(event.target) ||
      (event.target instanceof Element && event.target.closest('[role="dialog"]') !== null)
    ) {
      return;
    }
    const prompt = useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt ?? "";
    const sends = askSendKey(event, keybindings, sendShortcut, prompt);
    // A button has an Enter of its own.
    const plain = !(event.metaKey || event.ctrlKey);
    if (sends === null || (sends === "send" && plain && !sendsOnEnter(event.target))) return;
    if (props.onSend(sends === "next", event)) event.preventDefault();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the document's digit and send keys while an ask can be answered
  useEffect(() => {
    if (!listens) return;
    ownerDocument.addEventListener("keydown", onKeyDown);
    return () => ownerDocument.removeEventListener("keydown", onKeyDown);
  }, [listens, onKeyDown, ownerDocument]);

  const unsentAnswers =
    unsent.length === 0 ? null : (
      <UnsentAnswers
        picks={unsent}
        onPutInBox={(pick) => {
          const refused = moveUnsentToBox(threadRef, pick);
          return refused === null ? null : messages(refused);
        }}
        onDismiss={(pick) => dropUnsent(key, pick)}
      />
    );
  const notes = (
    <>
      {unsentAnswers}
      {open.length === asks.length ? null : <SendingAnswers count={open.length - asks.length} />}
    </>
  );
  if (asks.length === 0) return notes;
  const mac = isMacPlatform(navigator.platform);
  return (
    <div
      ref={panelRef}
      data-acts
      data-fork-ask-panel={folded ? "folded" : "open"}
      data-pending-user-input-options={digits > 0 ? digits : undefined}
    >
      {notes}
      <AskPanelView
        panelKey={key}
        environmentId={threadRef.environmentId}
        model={model}
        folded={folded}
        digitModifier={mac ? "⌥" : "Alt+"}
        digitsModified={composerFocused}
        hasMessage={hasMessage}
        hasMoved={hasMoved}
        problem={state.problem}
        onFold={(next) => foldAsks(key, asks, next)}
        onOpen={(version) => openAsk(key, version)}
        onChoose={choose}
        onProblem={(problem) => setAskProblem(key, problem)}
        onOpenWords={(row) => openWords(key, row.ask)}
        onCloseWords={(row) => closeWords(key, row.version)}
        onWords={(row, text) => writeAsk(key, row.ask, text)}
        onWordsDone={(row) => {
          if (hasWritten(row)) pickAsk(key, asks, row.ask, { answer: row.words, choice: null });
        }}
        onUseMessage={(row) => {
          const refused = moveMessageToAsk(threadRef, row.ask, row.version);
          setAskProblem(key, refused === null ? null : messages(refused));
        }}
        onMessageBack={(row) => {
          const refused = moveMessageBack(threadRef, row.version);
          setAskProblem(key, refused === null ? null : messages(refused));
        }}
        onSkip={(row) => {
          setAskProblem(key, null);
          skipAsk(key, asks, row.version);
        }}
        onSend={(next, event) => props.onSend(next, event)}
        onShowInChat={({ ask }) => {
          const text = ask.question.slice(0, QUOTE_LENGTH);
          openAssistantCitation(
            navigate,
            {
              version: 1,
              environmentId: threadRef.environmentId,
              threadId: threadRef.threadId,
              messageId: MessageId.make(ask.messageId),
              text,
              start: 0,
              end: text.length,
              prefix: "",
              suffix: "",
            },
            null,
          );
        }}
        onExplain={
          props.onExplain && (({ ask }) => props.onExplain?.(askExplainPrompt(ask), ask.question))
        }
      />
    </div>
  );
}
