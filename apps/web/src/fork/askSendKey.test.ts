import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { askSendKey } from "./askSendKey";

beforeEach(() => void vi.stubGlobal("navigator", { platform: "MacIntel" }));
afterEach(() => void vi.unstubAllGlobals());

const enter = (held: { readonly metaKey?: boolean; readonly shiftKey?: boolean } = {}) => ({
  type: "keydown",
  key: "Enter",
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...held,
});

it("leaves a key that is set to another way to send to that", () => {
  const next = DEFAULT_RESOLVED_KEYBINDINGS.find(
    ({ command }) => command === "composer.sendAndNextThread",
  )!;
  const keybindings = [
    ...DEFAULT_RESOLVED_KEYBINDINGS.filter((binding) => binding !== next),
    { ...next, command: "composer.sendAndNewThread" as const },
  ];
  const keys = (setting: Parameters<typeof askSendKey>[2], prompt: string) =>
    [enter(), enter({ metaKey: true })].map((event) =>
      askSendKey(event, keybindings, setting, prompt),
    );
  expect(keys("mod-enter-multiline", "Hold\noff")).toEqual([null, null]);
  expect(keys("mod-enter-multiline", "Hold off")).toEqual(["send", null]);
  expect(keys("mod-enter", "Hold off")).toEqual([null, null]);
});

it("reads Send's keys as the setting for sending has them", () => {
  const keys = (setting: Parameters<typeof askSendKey>[2], prompt: string) =>
    [enter(), enter({ metaKey: true }), enter({ metaKey: true, shiftKey: true })].map((event) =>
      askSendKey(event, DEFAULT_RESOLVED_KEYBINDINGS, setting, prompt),
    );
  expect(keys("enter", "Hold off")).toEqual(["send", "next", null]);
  expect(keys("mod-enter", "Hold off")).toEqual([null, "send", "next"]);
  expect(keys("mod-enter-multiline", "Hold off")).toEqual(["send", "next", null]);
  expect(keys("mod-enter-multiline", "Hold\noff")).toEqual([null, "send", "next"]);
});
