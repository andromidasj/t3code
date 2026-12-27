/**
 * Fork: asks before a long recording is thrown away. Ported from Better T3
 * (github.com/paolo-auletta/better-t3, MIT).
 */

/** Recordings at least this long ask first. */
export const CONFIRM_VOICE_DISCARD_AFTER_MS = 10_000;

export type DiscardableRecording = {
  /** How much recorded audio cancelling would lose now; 0 when nothing would be. */
  discardableRecordingMs(): number;
  readonly state: { readonly phase: string };
  subscribe(listener: () => void): () => void;
  cancel(): void;
};

export type VoiceDiscardQuestion = {
  readonly open: boolean;
  /** How long the recording had run when you asked to cancel it. */
  readonly elapsedMs: number;
  /** False once the recording stopped and only its transcript is left to lose. */
  readonly recording: boolean;
};

function createVoiceDiscardQuestion() {
  let question: VoiceDiscardQuestion = { open: false, elapsedMs: 0, recording: false };
  let pending: {
    readonly recording: DiscardableRecording;
    readonly discard: () => void;
    readonly unsubscribe: () => void;
  } | null = null;
  // Stays set through the close animation: the click that answers must not also reach a
  // popover underneath.
  let active = false;
  const listeners = new Set<() => void>();

  function publish(next: VoiceDiscardQuestion) {
    question = next;
    for (const listener of listeners) listener();
  }

  /** `true` throws the recording away; `false` keeps it. */
  function answer(discard: boolean) {
    const asked = pending;
    if (!asked) return;
    pending = null;
    asked.unsubscribe();
    publish({ ...question, open: false });
    if (!discard) return;
    asked.recording.cancel();
    asked.discard();
  }

  return {
    read: () => question,
    answer,
    isActive: () => active,
    completeClose() {
      if (!pending) active = false;
    },
    /** The host subscribes while mounted; without one, cancelling never waits on a dialog. */
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        answer(false);
        active = false;
      };
    },
    ask(recording: DiscardableRecording, discard: () => void) {
      const elapsedMs = recording.discardableRecordingMs();
      if (listeners.size === 0 || elapsedMs < CONFIRM_VOICE_DISCARD_AFTER_MS) {
        discard();
        return;
      }
      if (pending) return;
      // Closes by itself once the transcript lands or the recording ends some other way.
      const unsubscribe = recording.subscribe(() => {
        if (recording.discardableRecordingMs() === 0) return answer(false);
        const stillRecording = recording.state.phase === "recording";
        if (stillRecording !== question.recording) {
          publish({ ...question, recording: stillRecording });
        }
      });
      pending = { recording, discard, unsubscribe };
      active = true;
      publish({ open: true, elapsedMs, recording: recording.state.phase === "recording" });
    },
  };
}

const questions = new WeakMap<Window, ReturnType<typeof createVoiceDiscardQuestion>>();

/** One question per window, so a popped-out thread asks in its own window. */
export function voiceDiscardQuestionFor(view: Window) {
  let question = questions.get(view);
  if (!question) {
    question = createVoiceDiscardQuestion();
    questions.set(view, question);
  }
  return question;
}

/** Runs `discard`, first asking when it would throw away a long recording. */
export function askBeforeDiscardingVoice(
  view: Window,
  recording: DiscardableRecording | null,
  discard: () => void,
): void {
  if (recording) voiceDiscardQuestionFor(view).ask(recording, discard);
  else discard();
}

/** True from the moment the question is asked until its dialog has finished closing. */
export function isAskingToDiscardVoice(view: Window): boolean {
  return voiceDiscardQuestionFor(view).isActive();
}

/** True while the dialog is up and owns the keyboard. */
export function isVoiceDiscardDialogOpen(view: Window): boolean {
  return voiceDiscardQuestionFor(view).read().open;
}
