import type { KeybindingShortcut } from "@t3tools/contracts/keybindings";
import { matchesKeybindingShortcut } from "@t3tools/shared/keybindingMatching";
import { parseKeybindingShortcut } from "@t3tools/shared/keybindings";
import { useRouter, type AnyRouter } from "@tanstack/react-router";
import {
  useEffect,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
  type UIEvent,
} from "react";
import { create } from "zustand";

import { isAppModalPage } from "~/components/sidebar/mainAppLocation";
import { isContextMenuOpen } from "~/contextMenuFallback";
import { useStableCallback } from "~/hooks/useStableCallback";
import { isEditableFocused } from "~/lib/editableFocus";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { isWorkspaceElementVisible } from "~/lib/workspaceFocus";

import { MENUS, overlayHasKeyboard } from "./overlays";
import { ariaKeyShortcut, shortcutGlyphLabel } from "./shortcutLabel";
import { readActiveSpaceId, useShownSpace } from "./shownSpace";

const shortcut = (value: string) => parseKeybindingShortcut(value)!;

/** The page's keys. */
const KEYS = {
  up: shortcut("arrowup"),
  down: shortcut("arrowdown"),
  top: shortcut("mod+arrowup"),
  bottom: shortcut("mod+arrowdown"),
  open: shortcut("enter"),
  previous: shortcut("mod+shift+["),
  next: shortcut("mod+shift+]"),
  back: shortcut("escape"),
  search: shortcut("mod+f"),
} satisfies Record<string, KeybindingShortcut>;
export type ArtifactKey = keyof typeof KEYS;

export const artifactKeyLabel = (key: ArtifactKey) =>
  shortcutGlyphLabel(KEYS[key], navigator.platform);
export const artifactAriaKey = (key: ArtifactKey) => ariaKeyShortcut(KEYS[key], navigator.platform);

const LIST = "[data-artifact-list]";
const ROW = "[data-artifact-row]";
export const ARTIFACT_SEARCH_INPUT = "[data-artifact-search-input]";
/** The page's own column, beside its right panel, whose arrows and Escape are its own. */
const MAIN_COLUMN = "[data-artifact-main]";
const HOLDS_KEYBOARD = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

const isBare = (event: Pick<globalThis.KeyboardEvent, "metaKey" | "ctrlKey" | "altKey">) =>
  !event.metaKey && !event.ctrlKey && !event.altKey;

/**
 * Which of `keys` goes down and may act: none under a dialog, menu or another page, and in a field
 * or menu only one held with ⌘, Ctrl or Option.
 */
function pressed<K extends ArtifactKey>(
  event: globalThis.KeyboardEvent,
  keys: ReadonlyArray<K>,
  router: Pick<AnyRouter, "state">,
  surface: HTMLElement | null,
): K | null {
  const key = keys.find((id) => matchesKeybindingShortcut(event, KEYS[id], navigator.platform));
  if (key === undefined || surface === null || !isWorkspaceElementVisible(surface)) return null;
  // The Cite toolbar over a selection closes on Escape first.
  if (key === "back" && document.querySelector("[data-assistant-cite-action]")) return null;
  if (router.state.matches.some((match) => isAppModalPage(match.pathname))) return null;
  if (overlayHasKeyboard(event) || isTerminalFocused()) return null;
  const inField =
    isEditableFocused(event.target) ||
    (event.target instanceof Element && event.target.closest(MENUS) !== null);
  return inField && isBare(event) ? null : key;
}

const rowsOf = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>(ROW)];

// The row the keys left each Space's list on, and how far down it was scrolled, for the session.
const rowsLeft = new Map<string, { readonly key: string; readonly index: number }>();
const scrollsLeft = new Map<string, number>();

function selectedRow(list: HTMLElement): HTMLElement | undefined {
  const rows = rowsOf(list);
  const left = rowsLeft.get(readActiveSpaceId());
  if (left === undefined) return rows[0];
  return (
    rows.find((row) => row.dataset.artifactRow === left.key) ??
    rows[Math.min(left.index, rows.length - 1)]
  );
}

/**
 * Moves focus to the row its list was left on, else its first. Leaves it where it is in a text
 * field, a dialog or a menu.
 */
export function focusArtifactList(
  list: HTMLElement | null = document.querySelector<HTMLElement>(LIST),
): void {
  const active = document.activeElement;
  if (list === null || list.contains(active) || isEditableFocused(active)) return;
  if (active?.closest(HOLDS_KEYBOARD) || isContextMenuOpen()) return;
  const row = selectedRow(list);
  // Marked as selected even after a click, which focus-visible alone would skip.
  row?.focus({ preventScroll: true, focusVisible: true });
  row?.scrollIntoView({ block: "nearest" });
}

/** focusArtifactList as a list opens, from where it was last scrolled. */
export function returnToArtifactList(list: HTMLElement | null): void {
  if (list === null) return;
  list.scrollTop = scrollsLeft.get(readActiveSpaceId()) ?? 0;
  focusArtifactList(list);
}

const useSearches = create<Readonly<Record<string, string>>>(() => ({}));

/** The shown Space's search of its artifacts, for the session; empty while none. */
export const useArtifactSearch = (): string => {
  const { id } = useShownSpace();
  return useSearches((searches) => searches[id] ?? "");
};
export const setArtifactSearch = (query: string): void =>
  useSearches.setState({ [readActiveSpaceId()]: query });

let focusOnMount = false;
/** Focuses the list's search field in place, or as the list the caller opens next mounts it. */
function focusArtifactSearch(): void {
  const input = document.querySelector<HTMLInputElement>(ARTIFACT_SEARCH_INPUT);
  focusOnMount = input === null;
  input?.focus();
  input?.select();
}
export const focusSearchWhenAsked = (input: HTMLInputElement | null): void => {
  if (input === null || !focusOnMount) return;
  focusOnMount = false;
  input.focus();
};

/** The page's search key, over the app's own find; `leave` closes what is open over the list. */
export function useArtifactSearchKey(
  mainRef: RefObject<HTMLElement | null>,
  leave: (() => void) | null,
): void {
  const router = useRouter();
  const onKeyDown = useStableCallback((event: globalThis.KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if (pressed(event, ["search"], router, mainRef.current) === null) return;
    event.preventDefault();
    event.stopPropagation();
    focusArtifactSearch();
    leave?.();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the page's search key on the window, ahead of the app's own find
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [onKeyDown]);
}

/** What the list's scrolling element takes: its keys, and where it was left. */
export function useArtifactListProps(props: {
  readonly ref: RefObject<HTMLDivElement | null>;
  readonly searching: boolean;
  readonly clearSearch: () => void;
}) {
  const router = useRouter();
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const { currentTarget: list, nativeEvent, target } = event;
    // Not from the Filter menu, whose keys React bubbles here from its portal.
    if (!(target instanceof HTMLElement) || !list.contains(target)) return;
    if (nativeEvent.isComposing) return;
    const row = target.closest<HTMLElement>(ROW);
    const rows = rowsOf(list);
    if (props.searching && isBare(event) && !event.shiftKey) {
      // Up from the first result goes back to the search field.
      const toField = event.key === "ArrowUp" && row !== null && row === rows[0];
      if (event.key === "Escape" || toField) {
        event.preventDefault();
        if (toField) list.querySelector<HTMLElement>(ARTIFACT_SEARCH_INPUT)?.focus();
        else props.clearSearch();
        return;
      }
    }
    const key = pressed(nativeEvent, ["up", "down", "top", "bottom", "open"], router, list);
    if (key === null) return;
    if (key === "open") {
      if (row === null) return;
      event.preventDefault();
      row.click();
      return;
    }
    if (key === "top" || key === "bottom") {
      // Over the search field's results too, but no other field's.
      if (isEditableFocused(target) && !target.matches(ARTIFACT_SEARCH_INPUT)) return;
      const edge = key === "top" ? rows[0] : rows.at(-1);
      if (edge === undefined) return;
      event.preventDefault();
      edge.focus({ preventScroll: true, focusVisible: true });
      if (key === "top") list.scrollTop = 0;
      else edge.scrollIntoView({ block: "nearest" });
      return;
    }
    if (rows.length === 0) return;
    event.preventDefault();
    const at = row === null ? -1 : rows.indexOf(row);
    const to = at < 0 ? (key === "down" ? 0 : rows.length - 1) : at + (key === "down" ? 1 : -1);
    const next = rows[Math.min(rows.length - 1, Math.max(0, to))];
    next?.focus({ preventScroll: true, focusVisible: true });
    next?.scrollIntoView({ block: "nearest" });
  };
  return {
    ref: props.ref,
    onKeyDown,
    onFocus: (event: FocusEvent<HTMLDivElement>) => {
      const key = event.target instanceof HTMLElement ? event.target.dataset.artifactRow : null;
      if (key == null) return;
      rowsLeft.set(readActiveSpaceId(), {
        key,
        index: rowsOf(event.currentTarget).indexOf(event.target),
      });
    },
    onScroll: (event: UIEvent<HTMLDivElement>) => {
      scrollsLeft.set(readActiveSpaceId(), event.currentTarget.scrollTop);
    },
  };
}

let takesStep: ((event: globalThis.KeyboardEvent) => boolean) | null = null;
/** An open artifact steps through its list with this key, which goes through threads elsewhere. */
export const openArtifactTakes = (event: globalThis.KeyboardEvent): boolean =>
  takesStep?.(event) ?? false;

/**
 * An open artifact's place in its list (`sequence`) and its keys: ↑ ↓ and Previous/Next step
 * through the list, Escape goes back to it, on the open one's row.
 */
export function useArtifactSequence<T extends { readonly key: string }>(props: {
  readonly openKey: string | null;
  readonly sequence: ReadonlyArray<T>;
  readonly open: (entry: T) => void;
  readonly back: () => void;
  readonly ref: RefObject<HTMLElement | null>;
}) {
  const { openKey, sequence, ref } = props;
  const router = useRouter();
  const index = openKey === null ? -1 : sequence.findIndex((entry) => entry.key === openKey);
  const step = (by: 1 | -1): T | null => sequence[index + by] ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the open artifact as the row its list returns to
  useEffect(() => {
    if (openKey !== null && index >= 0) rowsLeft.set(readActiveSpaceId(), { key: openKey, index });
  }, [openKey, index]);
  const onKeyDown = useStableCallback((event: globalThis.KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    // The bare keys belong to what has focus: the right panel's arrows scroll it.
    const target = event.target instanceof Node ? event.target : null;
    const inMain =
      target === null ||
      target === document.body ||
      (ref.current?.closest(MAIN_COLUMN)?.contains(target) ?? false);
    const keys = [
      "previous",
      "next",
      ...(inMain ? (["up", "down", "back"] as const) : []),
    ] as const;
    const key = pressed(event, keys, router, ref.current);
    if (key === null) return;
    event.preventDefault();
    if (key === "back") {
      props.back();
      return;
    }
    event.stopPropagation();
    const next = step(key === "up" || key === "previous" ? -1 : 1);
    if (next !== null) props.open(next);
  });
  const steps = useStableCallback(
    (event: globalThis.KeyboardEvent) =>
      openKey !== null && pressed(event, ["previous", "next"], router, ref.current) !== null,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the open artifact's document keys, and has the sidebar leave them to it
  useEffect(() => {
    takesStep = steps;
    document.addEventListener("keydown", onKeyDown);
    return () => {
      if (takesStep === steps) takesStep = null;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onKeyDown, steps]);
  return { index, step };
}
