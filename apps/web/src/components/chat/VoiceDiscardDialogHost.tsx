// Fork: ported from Better T3 (github.com/paolo-auletta/better-t3, MIT).
import { T, useGT } from "gt-react";
import { useLayoutEffect, useState, useSyncExternalStore } from "react";

import { useOwnerWindow } from "../../lib/ownerWindow";
import { voiceDiscardQuestionFor } from "../../speech/voiceDiscardConfirm";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { usePortalContainer } from "../ui/portal-container";

function formatElapsed(ms: number) {
  const seconds = Math.floor(ms / 1_000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Enter discards and Escape keeps the recording; holding either key answers nothing more. */
export function VoiceDiscardDialogHost() {
  const gt = useGT();
  const view = useOwnerWindow();
  const question = voiceDiscardQuestionFor(view);
  const state = useSyncExternalStore(question.subscribe, question.read, question.read);
  const popoutContainer = usePortalContainer();
  // Recordings often run inside popovers (z-130), which would otherwise cover the dialog.
  const [layer] = useState(() => {
    const element = view.document.createElement("div");
    element.className = "relative z-140";
    return element;
  });
  // An open sheet or route modal makes everything already on the page inert, so the layer
  // joins the page only when the question opens.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- puts the layer's DOM node on the page for the question
  useLayoutEffect(() => {
    if (state.open) (popoutContainer ?? view.document.body).append(layer);
  }, [state.open, popoutContainer, view, layer]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- takes that node off the page on unmount
  useLayoutEffect(() => () => layer.remove(), [layer]);

  return (
    <AlertDialog
      open={state.open}
      onOpenChange={(open, eventDetails) => {
        if (open) return;
        // A held Escape repeats; only its first press counts.
        if (eventDetails.reason === "escape-key" && "repeat" in eventDetails.event) {
          if (eventDetails.event.repeat) return eventDetails.cancel();
        }
        question.answer(false);
      }}
      onOpenChangeComplete={(open) => {
        if (open) return;
        layer.remove();
        question.completeClose();
      }}
    >
      <AlertDialogPopup portalContainer={layer}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>Discard this recording?</T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {gt`You've recorded ${{ elapsed: formatElapsed(state.elapsedMs) }}. Discarding it can't be undone.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            {state.recording ? <T>Keep recording</T> : <T>Keep it</T>}
          </AlertDialogClose>
          <AlertDialogAction
            // An Enter still held from the button that opened this must not discard.
            onKeyDown={(event) => {
              if (event.repeat) event.preventDefault();
            }}
            onClick={() => question.answer(true)}
          >
            <T>Discard</T>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
