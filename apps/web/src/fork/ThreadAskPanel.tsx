import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { use, useEffect, useRef, useSyncExternalStore } from "react";

import { planAdvanceToNextThread } from "~/advanceToNextThread";
import { BackgroundThreadContext } from "~/components/chat/backgroundThread";
import {
  isComposerEditorElement,
  pendingQuestionShortcutDigit,
  subscribeToDocumentFocus,
} from "~/components/chat/ComposerPendingUserInputPanel";
import { composerDraftHasUserContent, useComposerDraftStore } from "~/composerDraftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import { resolveShortcutCommand, shortcutLabelForCommand } from "~/keybindings";
import { isEditableFocused } from "~/lib/editableFocus";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { isMacPlatform } from "~/lib/utils";
import { primaryServerKeybindingsAtom } from "~/state/server";

import { AskPanelView } from "./AskPanelView";
import {
  askPanelModel,
  NEW_ASK_PANEL,
  type AskPanelModel,
  type AskPanelRow,
} from "./askPanel.logic";
import {
  askPanelKey,
  foldAsks,
  openAsk,
  pickAsk,
  setAskProblem,
  skipAsk,
  useAskPanelStore,
  writeAsk,
} from "./askPanelStore";
import { registerAskSend } from "./askSendRegistry";
import { useOpenAsks } from "./threadAskStore";
import type { ThreadAsk } from "./threadAsks.logic";
import { useSendAskPicks, type AskTurnSettings } from "./useSendAskPicks";

const NO_ASKS: readonly ThreadAsk[] = [];

/**
 * The open asks of a thread whose Space's threads are the inbox. A lone ask sends as it is
 * picked, several once the last is; while the composer holds a message they wait to go with it.
 */
export function ThreadAskPanel(props: {
  readonly threadRef: ScopedThreadRef;
  /** The thread waits on an approval or a question of its provider, which come first. */
  readonly blocked: boolean;
  readonly settings: AskTurnSettings;
  /** Sends the composer's message with the picks, and goes on. */
  readonly onSendWithMessage: () => void;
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
  useEffect(() => registerAskSend(key, sendAlone), [key, sendAlone]);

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
    settle(pickAsk(key, asks, row.version, { answer: choice.label, choice: index }));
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
    if (event.defaultPrevented || event.isComposing) return;
    const digit = digits === 0 ? null : pendingQuestionShortcutDigit(event);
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

  if (asks.length === 0) return null;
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
        onWords={(row, text) => writeAsk(key, row.version, text)}
        onWordsDone={(row) => {
          if (row.pick?.choice !== null || row.pick === null || row.pick.answer.trim() === "") {
            return;
          }
          settle(pickAsk(key, asks, row.version, row.pick));
        }}
        onSkip={(row) => settle(skipAsk(key, asks, row.version))}
        onSend={send}
      />
    </div>
  );
}
