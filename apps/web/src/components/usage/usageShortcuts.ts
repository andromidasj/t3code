import { msg } from "gt-react";
import type { KeybindingCommand, ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import type { UsageChartMetric } from "./UsageProviderChart";
import { isMacPlatform } from "../../lib/utils";
import { resolveShortcutCommand, type ShortcutEventLike } from "../../keybindings";

export type UsageMetric = UsageChartMetric | "limits";
export const METRIC_OPTIONS = [
  { value: "cost", label: msg("Cost"), command: "usage.cost" },
  { value: "tokens", label: msg("Tokens"), command: "usage.tokens" },
  { value: "limits", label: msg("Limits"), command: "usage.limits" },
] as const satisfies readonly { value: UsageMetric; label: string; command: KeybindingCommand }[];

export const WINDOW_OPTIONS = [
  { days: 1, label: msg("Past 24h"), command: "usage.period.day", digit: "1" },
  { days: 7, label: msg("7 days"), command: "usage.period.week", digit: "2" },
  { days: 30, label: msg("30 days"), command: "usage.period.month", digit: "3" },
  { days: 90, label: msg("90 days"), command: "usage.period.quarter", digit: "4" },
] as const;

/** Dialogs, menus and popovers that sit over the page and take their own keys. */
const OVERLAY_SELECTOR =
  '[role="dialog"]:not([data-app-modal]), [aria-modal="true"]:not([data-app-modal]), [data-slot$="popup"]:not([data-app-modal])';

/** Whether a key pressed in this element belongs to it (typing, or a menu or dialog of its own). */
export function usageShortcutBlocked(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable ||
      target.closest(OVERLAY_SELECTOR) !== null)
  );
}

type KeyPress = Pick<
  KeyboardEvent,
  "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "target"
>;

const hasModifier = (event: Omit<KeyPress, "target">) =>
  event.metaKey || event.ctrlKey || event.altKey || event.shiftKey;

/** Whether an Escape is the page's own: an open menu, popover or dialog takes it first. */
export function isPageEscape(event: KeyPress) {
  return (
    event.key === "Escape" &&
    !hasModifier(event) &&
    !usageShortcutBlocked(event.target) &&
    document.querySelector(OVERLAY_SELECTOR) === null
  );
}

/**
 * The period for a bare 1-4, like the single-letter metric keys. The keybinding defaults pair the
 * periods with ⌘⇧1-4, but macOS keeps ⌘⇧3 and ⌘⇧4 for screenshots, so those never arrive. The key's
 * position counts, so layouts that type a symbol on the number row (AZERTY) work too.
 */
export function windowOptionForDigit(event: Omit<KeyPress, "target">) {
  if (hasModifier(event)) return undefined;
  return WINDOW_OPTIONS.find(
    ({ digit }) =>
      event.code === `Digit${digit}` || event.code === `Numpad${digit}` || event.key === digit,
  );
}

/** The tab beside the current one for ⌘⇧← and ⌘⇧→ (Ctrl+Shift elsewhere), wrapping around. */
export function steppedMetric(
  event: Omit<KeyPress, "target">,
  metric: UsageMetric,
): UsageMetric | undefined {
  const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
  const isMac = isMacPlatform(navigator.platform);
  if (step === 0 || !event.shiftKey || event.altKey) return undefined;
  if (event.metaKey !== isMac || event.ctrlKey === isMac) return undefined;
  const index = METRIC_OPTIONS.findIndex((option) => option.value === metric);
  return METRIC_OPTIONS.at((index + step) % METRIC_OPTIONS.length)?.value;
}

export function resolveUsageShortcut(
  event: ShortcutEventLike & { target: EventTarget | null },
  keybindings: ResolvedKeybindingsConfig,
) {
  if (usageShortcutBlocked(event.target)) return null;

  return resolveShortcutCommand(event, keybindings, {
    context: { usagePageOpen: true },
  });
}
