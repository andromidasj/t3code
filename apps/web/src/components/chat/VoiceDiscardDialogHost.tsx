// Fork: ported from Better T3 (github.com/paolo-auletta/better-t3, MIT).
import { T, useGT } from "gt-react";
import { useSyncExternalStore } from "react";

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

function formatElapsed(ms: number) {
  const seconds = Math.floor(ms / 1_000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Enter discards and Escape keeps the recording; holding either key answers nothing more. */
export function VoiceDiscardDialogHost() {
  const gt = useGT();
  const question = voiceDiscardQuestionFor(useOwnerWindow());
  const state = useSyncExternalStore(question.subscribe, question.read, question.read);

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
        if (!open) question.completeClose();
      }}
    >
      {/* Recordings often run inside popovers (z-130), which would otherwise cover the dialog. */}
      <AlertDialogPopup portalClassName="relative z-140">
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
            data-acts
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
