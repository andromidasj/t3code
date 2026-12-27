import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { useDictationShortcut } from "../../speech/useDictationShortcut";
import { askBeforeDiscardingVoice } from "../../speech/voiceDiscardConfirm";
import { VoiceDiscardDialogHost } from "./VoiceDiscardDialogHost";

function recording(ms: number) {
  let remaining = ms;
  let cancels = 0;
  const listeners = new Set<() => void>();
  return {
    state: { phase: "recording" as const, error: null, errorAction: null },
    discardableRecordingMs: () => remaining,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    cancel: () => void (cancels += 1),
    cancels: () => cancels,
    /** The transcript landed: there is nothing left to discard. */
    finish: () => {
      remaining = 0;
      for (const listener of listeners) listener();
    },
  };
}

function Editor({ voice }: { voice: ReturnType<typeof recording> }) {
  useDictationShortcut({
    keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
    speech: {
      available: true,
      state: voice.state,
      start: async () => {},
      stop: async () => {},
      bindRecording: () => ({ stop: async () => {}, cancel: voice.cancel }),
      cancel: voice.cancel,
      askBeforeDiscarding: (discard) => askBeforeDiscardingVoice(window, voice, discard),
    },
    disabled: false,
    terminalOpen: false,
    modelPickerOpen: false,
  });
  return (
    <>
      <textarea aria-label="Draft" autoFocus />
      <VoiceDiscardDialogHost />
    </>
  );
}

const escape = (repeat = false) =>
  act(() => {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        code: "Escape",
        repeat,
        bubbles: true,
        cancelable: true,
      }),
    );
  });

const question = () => page.getByRole("alertdialog", { name: "Discard this recording?" });

it("cancels a short recording at once", async () => {
  const voice = recording(9_999);
  await using _screen = await render(<Editor voice={voice} />);
  await escape();
  expect(voice.cancels()).toBeGreaterThan(0);
  await expect.element(question()).not.toBeInTheDocument();
});

it("never discards a long recording on a held or repeated Escape", async () => {
  const voice = recording(10_000);
  await using _screen = await render(<Editor voice={voice} />);
  await escape();
  await expect.element(question()).toBeVisible();
  // Held: the repeats neither answer nor close it.
  await escape(true);
  await escape(true);
  await expect.element(question()).toBeVisible();
  // Pressed again: it closes and the recording is kept.
  await userEvent.keyboard("{Escape}");
  await expect.element(question()).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect.element(question()).toBeVisible();
  expect(voice.cancels()).toBe(0);
});

it("discards on Enter, but not on an Enter still held from the button that asked", async () => {
  const voice = recording(30_000);
  await using _screen = await render(<Editor voice={voice} />);
  await escape();
  const discard = page.getByRole("button", { name: "Discard" });
  await expect.element(discard).toHaveFocus();
  const held = new KeyboardEvent("keydown", {
    key: "Enter",
    repeat: true,
    bubbles: true,
    cancelable: true,
  });
  await act(() => void discard.element().dispatchEvent(held));
  expect(held.defaultPrevented).toBe(true);
  await userEvent.keyboard("{Enter}");
  await expect.element(question()).not.toBeInTheDocument();
  expect(voice.cancels()).toBeGreaterThan(0);
});

it("closes by itself once there is nothing left to discard", async () => {
  const voice = recording(30_000);
  await using _screen = await render(<Editor voice={voice} />);
  await escape();
  await expect.element(question()).toBeVisible();
  await act(() => voice.finish());
  await expect.element(question()).not.toBeInTheDocument();
  expect(voice.cancels()).toBe(0);
});
