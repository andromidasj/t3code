import { useAtomValue } from "@effect/atom-react";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { use, useEffect, useRef, useSyncExternalStore } from "react";

import { BackgroundThreadContext } from "~/components/chat/backgroundThread";
import {
  isComposerEditorElement,
  pendingQuestionShortcutDigit,
  subscribeToDocumentFocus,
} from "~/components/chat/ComposerPendingUserInputPanel";
import { isSideChatShortcutTarget } from "~/components/chat/useChatShortcuts";
import { pendingDraftWork } from "~/components/chat/pendingDraftWork";
import { countPreparingComposerImages } from "~/components/chat/preparingComposerImages";
import {
  composerDraftHasUserContent,
  composerTargetKey,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import { shortcutLabelForCommand } from "~/keybindings";
import { planAdvanceToNextThread } from "~/advanceToNextThread";
import { openAssistantCitation } from "~/lib/assistantCitationNavigation";
import { isEditableFocused } from "~/lib/editableFocus";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { isMacPlatform } from "~/lib/utils";
import { hasActiveVoiceInput } from "~/speech/voiceInputSession";
import { primaryServerKeybindingsAtom } from "~/state/server";

import { askExplainPrompt } from "./askChat.logic";
import { useAskFileRevisions } from "./askFiles";
import { AskPanelView, SendingAnswers, UnsentAnswers } from "./AskPanelView";
import {
  askDrafts,
  askPanelModel,
  hasWritten,
  NEW_ASK_PANEL,
  unsentPicks,
  type AskPanelRow,
} from "./askPanel.logic";
import {
  askPanelKey,
  closeWords,
  dropUnsent,
  foldAsks,
  openAsk,
  openWords,
  pickAsk,
  setAskProblem,
  skipAsk,
  useAskPanelStore,
  writeAsk,
} from "./askPanelStore";
import { isAskSendKey, registerAskPanel } from "./askSendRegistry";
import { isChatsKey, MAX_CHOICE_DIGIT, numberPicks } from "./chatKeys";
import { useAskOutcomes, useOpenAsks, useSendingAsksStore } from "./threadAskStore";
import { askVersion, type ThreadAsk } from "./threadAsks.logic";
import { useSendAskPicks, type AskTurnSettings } from "./useSendAskPicks";

const NO_ASKS: readonly ThreadAsk[] = [];
const QUOTE_LENGTH = 500;

/** Whether the message box holds something, or something is on its way into it. */
function boxInUse(ref: ScopedThreadRef): boolean {
  const target = composerTargetKey(ref);
  return (
    composerDraftHasUserContent(useComposerDraftStore.getState().getComposerDraft(ref)) ||
    countPreparingComposerImages(target) > 0 ||
    pendingDraftWork.has(target) ||
    hasActiveVoiceInput(target)
  );
}

/**
 * The open asks of a thread whose Space's threads are the inbox, and the only place that answers
 * them. A lone ask sends as a choice is picked; several, or one while the message box is in use,
 * wait for a press that says Send. What the box holds stays there, a message of its own.
 */
export function ThreadAskPanel(props: {
  readonly threadRef: ScopedThreadRef;
  /**
   * The thread waits on an approval or a question of its provider, or the composer holds a queued
   * message's edit: they come first.
   */
  readonly blocked: boolean;
  readonly settings: AskTurnSettings;
  /** Asks the thread's bot in a side chat; absent where side chats aren't available. */
  readonly onExplain: ((prompt: string, title: string) => void) | undefined;
}) {
  const { threadRef, blocked } = props;
  const key = askPanelKey(threadRef);
  const open = useOpenAsks().get(key) ?? NO_ASKS;
  const sending = useSendingAsksStore((all) => all[key]);
  const asks = sending === undefined ? open : open.filter((ask) => !sending.has(askVersion(ask)));
  const state = useAskPanelStore((all) => all[key]) ?? NEW_ASK_PANEL;
  const hasMessage = useComposerDraftStore((store) =>
    composerDraftHasUserContent(store.getComposerDraft(threadRef)),
  );
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const backgroundThread = use(BackgroundThreadContext);
  const ownerDocument = useOwnerWindow().document;
  const navigate = useNavigate();
  const versions = [...new Set([...asks.map(askVersion), ...askDrafts(state)])];
  const filesOf = useAskFileRevisions(key, versions);
  const unsent = unsentPicks(asks, state, sending, useAskOutcomes(threadRef), filesOf);
  const model = askPanelModel(asks, state, filesOf);
  const folded = state.folded || blocked || model.allSkipped;
  const panelRef = useRef<HTMLDivElement>(null);
  const shownRef = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells a send that lands later whether its thread still shows
  useEffect(() => {
    shownRef.current = true;
    return () => {
      shownRef.current = false;
    };
  }, []);
  const send = useSendAskPicks(
    threadRef,
    props.settings,
    () => shownRef.current,
    () => boxInUse(threadRef),
  );
  /** The send-and-next key: sends what Send names, or goes on past asks all left for later. */
  const sendOrGoOn = useStableCallback(() => {
    if (model.answers.length > 0) {
      send();
      return true;
    }
    if (!model.allSkipped || boxInUse(threadRef)) return false;
    const advance = planAdvanceToNextThread(threadRef);
    advance?.();
    return advance !== null;
  });
  // Folded by hand, the panel names no answers, so no key sends any.
  const listens =
    asks.length > 0 && (!folded || (model.allSkipped && !blocked)) && !backgroundThread;
  const sendFromEmptyBox = useStableCallback(() => {
    if (boxInUse(threadRef)) return false;
    sendOrGoOn();
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lets the send-and-next key in an empty message box do what it does here
  useEffect(
    () => (listens ? registerAskPanel(key, sendFromEmptyBox) : undefined),
    [key, listens, sendFromEmptyBox],
  );

  const choose = useStableCallback((row: AskPanelRow, index: number) => {
    const choice = row.ask.choices[index];
    if (choice === undefined) return;
    setAskProblem(key, null);
    pickAsk(key, asks, row.ask, { answer: choice.label, choice: index });
    if (asks.length === 1 && !boxInUse(threadRef)) send();
  });
  const current = model.current === null ? undefined : model.rows[model.current];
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
    if (isAskSendKey(event, keybindings) && sendOrGoOn()) event.preventDefault();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the document's digit and send keys while an ask can be answered
  useEffect(() => {
    if (!listens) return;
    ownerDocument.addEventListener("keydown", onKeyDown);
    return () => ownerDocument.removeEventListener("keydown", onKeyDown);
  }, [listens, onKeyDown, ownerDocument]);

  const unsentAnswers =
    unsent.length === 0 ? null : (
      <UnsentAnswers picks={unsent} onDismiss={(pick) => dropUnsent(key, pick)} />
    );
  const notes = (
    <>
      {unsentAnswers}
      {open.length === asks.length ? null : <SendingAnswers count={open.length - asks.length} />}
    </>
  );
  if (asks.length === 0) return notes;
  const sendKeys =
    shortcutLabelForCommand(keybindings, "composer.sendAndNextThread", {
      context: { composerFocus: true },
    }) ?? "";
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
        digitPrefix={composerFocused ? (mac ? "⌥" : "Alt+") : ""}
        hasMessage={hasMessage}
        sendKeys={sendKeys}
        problem={state.problem}
        onFold={(next) => foldAsks(key, asks, next)}
        onOpen={(version) => openAsk(key, version)}
        onChoose={choose}
        onProblem={(problem) => setAskProblem(key, problem)}
        onOpenWords={(row) => openWords(key, row.ask)}
        onCloseWords={(row) => closeWords(key, row.version)}
        onWords={(row, text) => writeAsk(key, row.ask, text)}
        onWordsDone={(row, sends) => {
          if (!hasWritten(row)) return;
          if (sends) send();
          else pickAsk(key, asks, row.ask, { answer: row.words, choice: null });
        }}
        onSkip={(row) => {
          setAskProblem(key, null);
          skipAsk(key, asks, row.version);
        }}
        onSend={send}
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
