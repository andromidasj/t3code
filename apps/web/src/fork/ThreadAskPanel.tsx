import { useAtomValue } from "@effect/atom-react";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { use, useEffect, useRef, useSyncExternalStore } from "react";

import { planAdvanceToNextThread } from "~/advanceToNextThread";
import { BackgroundThreadContext } from "~/components/chat/backgroundThread";
import {
  isComposerEditorElement,
  pendingQuestionShortcutDigit,
  subscribeToDocumentFocus,
} from "~/components/chat/ComposerPendingUserInputPanel";
import { isSideChatShortcutTarget } from "~/components/chat/useChatShortcuts";
import { composerDraftHasUserContent, useComposerDraftStore } from "~/composerDraftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import { resolveShortcutCommand, shortcutLabelForCommand } from "~/keybindings";
import { openAssistantCitation } from "~/lib/assistantCitationNavigation";
import { isEditableFocused } from "~/lib/editableFocus";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { isMacPlatform } from "~/lib/utils";
import { primaryServerKeybindingsAtom } from "~/state/server";

import { askExplainPrompt } from "./askChat.logic";
import { AskPanelView, UnsentAnswers } from "./AskPanelView";
import {
  askPanelModel,
  NEW_ASK_PANEL,
  unsentPicks,
  type AskPanelModel,
  type AskPanelRow,
} from "./askPanel.logic";
import {
  askPanelKey,
  dropPick,
  foldAsks,
  openAsk,
  pickAsk,
  setAskProblem,
  skipAsk,
  useAskPanelStore,
  writeAsk,
} from "./askPanelStore";
import { registerAskSend } from "./askSendRegistry";
import { useAskOutcomes, useOpenAsks, useSendingAsksStore } from "./threadAskStore";
import type { ThreadAsk } from "./threadAsks.logic";
import { useSendAskPicks, type AskTurnSettings } from "./useSendAskPicks";

const NO_ASKS: readonly ThreadAsk[] = [];
const QUOTE_LENGTH = 500;

/**
 * The open asks of a thread whose Space's threads are the inbox. A lone ask sends as it is
 * picked, several once the last is; while the composer holds a message they wait to go with it.
 */
export function ThreadAskPanel(props: {
  readonly threadRef: ScopedThreadRef;
  /**
   * The thread waits on an approval or a question of its provider, or the composer holds a queued
   * message's edit, which its send would save: they come first.
   */
  readonly blocked: boolean;
  readonly settings: AskTurnSettings;
  /** Sends the composer's message with the picks, and goes on. */
  readonly onSendWithMessage: () => void;
  /** Asks the thread's bot in a side chat; absent where side chats aren't available. */
  readonly onExplain: ((prompt: string, title: string) => void) | undefined;
}) {
  const { threadRef, blocked } = props;
  const key = askPanelKey(threadRef);
  const asks = useOpenAsks().get(key) ?? NO_ASKS;
  const state = useAskPanelStore((all) => all[key]) ?? NEW_ASK_PANEL;
  const withMessage = useComposerDraftStore((store) =>
    composerDraftHasUserContent(store.getComposerDraft(threadRef)),
  );
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const backgroundThread = use(BackgroundThreadContext);
  const ownerDocument = useOwnerWindow().document;
  const navigate = useNavigate();
  const sending = useSendingAsksStore((all) => all[key]);
  const unsent = unsentPicks(asks, state, sending, useAskOutcomes(threadRef));
  const model = askPanelModel(asks, state);
  const folded = state.folded || blocked;
  const shownRef = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells a send that lands later whether its thread still shows
  useEffect(() => {
    shownRef.current = true;
    return () => {
      shownRef.current = false;
    };
  }, []);
  const sendAlone = useSendAskPicks(threadRef, props.settings, () => shownRef.current);
  const send = useStableCallback(() => {
    if (withMessage) props.onSendWithMessage();
    else sendAlone();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lets the composer's send-and-next key send the picks when it holds no message
  useEffect(
    () => (blocked ? undefined : registerAskSend(key, sendAlone)),
    [blocked, key, sendAlone],
  );

  /** After a pick or a skip: sends once nothing is left, or goes on when all were skipped. */
  const settle = (next: AskPanelModel) => {
    if (next.left > 0 || withMessage) return;
    if (next.answers.length > 0) sendAlone();
    else planAdvanceToNextThread(threadRef)?.();
  };
  const choose = useStableCallback((row: AskPanelRow, index: number) => {
    const choice = row.ask.choices[index];
    if (choice === undefined) return;
    setAskProblem(key, null);
    settle(pickAsk(key, asks, row.ask, { answer: choice.label, choice: index }));
  });
  const current = model.current === null ? undefined : model.rows[model.current];
  const digits =
    folded || backgroundThread || current === undefined
      ? 0
      : Math.min(current.ask.choices.length, 9);
  const composerFocused = useSyncExternalStore(
    (onChange) => subscribeToDocumentFocus(ownerDocument, onChange),
    () => isComposerEditorElement(ownerDocument.activeElement),
  );
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || isSideChatShortcutTarget(event.target)) {
      return;
    }
    // Ctrl with a digit is a Space's shortcut, which a provider's question takes and this doesn't.
    const digit = digits === 0 || event.ctrlKey ? null : pendingQuestionShortcutDigit(event);
    if (digit !== null && digit <= digits && current !== undefined) {
      event.preventDefault();
      if (!event.repeat) choose(current, digit - 1);
      return;
    }
    // The composer handles its own send-and-next key; elsewhere on the page it sends the picks.
    if (
      event.repeat ||
      model.answers.length === 0 ||
      isEditableFocused(event.target) ||
      (event.target instanceof Element && event.target.closest('[role="dialog"]') !== null)
    ) {
      return;
    }
    const command = resolveShortcutCommand(event, keybindings, {
      context: { composerFocus: true },
    });
    if (command !== "composer.sendAndNextThread") return;
    event.preventDefault();
    send();
  });
  const listens = asks.length > 0 && !folded && !backgroundThread;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the document's digit and send keys while an ask can be answered
  useEffect(() => {
    if (!listens) return;
    ownerDocument.addEventListener("keydown", onKeyDown);
    return () => ownerDocument.removeEventListener("keydown", onKeyDown);
  }, [listens, onKeyDown, ownerDocument]);

  const unsentAnswers =
    unsent.length === 0 ? null : (
      <UnsentAnswers picks={unsent} onDismiss={(version) => dropPick(key, version)} />
    );
  if (asks.length === 0) return unsentAnswers;
  const sendKeys =
    shortcutLabelForCommand(keybindings, "composer.sendAndNextThread", {
      context: { composerFocus: true },
    }) ?? "";
  const mac = isMacPlatform(navigator.platform);
  return (
    <div
      data-fork-ask-panel={folded ? "folded" : "open"}
      data-pending-user-input-options={digits > 0 ? digits : undefined}
    >
      {unsentAnswers}
      <AskPanelView
        model={model}
        folded={folded}
        sending={false}
        digitPrefix={composerFocused ? (mac ? "⌥" : "Alt+") : ""}
        withMessage={withMessage}
        sendKeys={sendKeys}
        problem={state.problem}
        onFold={(next) => foldAsks(key, next)}
        onOpen={(version) => openAsk(key, version)}
        onChoose={choose}
        onWords={(row, text) => writeAsk(key, row.ask, text)}
        onWordsDone={(row, now) => {
          const wrote = row.pick?.choice === null && row.pick.answer.trim() !== "";
          if (wrote) {
            const next = pickAsk(key, asks, row.ask, { answer: row.pick.answer, choice: null });
            if (!now) settle(next);
          }
          if (now) send();
        }}
        onSkip={(row) => settle(skipAsk(key, asks, row.version))}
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
