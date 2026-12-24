import { useEffect } from "react";

import { pendingQuestionShortcutDigit } from "~/components/chat/ComposerPendingUserInputPanel";
import { useStableCallback } from "~/hooks/useStableCallback";
import { isMacPlatform } from "~/lib/utils";

import { overlayOwnsKey } from "./inboxKeys";
import { spaceShortcutIndex } from "./spaces.logic";
import { SPACE_FRAME_ATTRIBUTE, type ForkSidebarSpaces } from "./useSidebarSpaces";

/** A provider question shows, and its answer box takes the chord (Ctrl+digit on macOS). */
const questionTakesKey = (event: KeyboardEvent) =>
  document.querySelector("[data-pending-user-input-toggle]") !== null &&
  pendingQuestionShortcutDigit(event) !== null;

/**
 * The Space sidebar's Ctrl+1 to Ctrl+9 shortcuts, and the frame its page slides in.
 * Keeps the sidebar background native to the active T3 theme so selected rows stay legible;
 * the Space's color shows on its header badge.
 */
export function SpaceFrame(props: { readonly spaces: ForkSidebarSpaces }) {
  const { spaces } = props;
  const view = spaces.view;
  const onShortcut = useStableCallback((event: KeyboardEvent) => {
    const index = spaceShortcutIndex(event);
    const space = index === null ? undefined : view?.resolved.spaces[index];
    if (space === undefined) return;
    // Last, since these search the page and every key typed lands here.
    if (event.defaultPrevented || questionTakesKey(event) || overlayOwnsKey(event)) return;
    event.preventDefault();
    spaces.switchTo(space.id);
  });
  const shortcutsOn = view !== null && isMacPlatform(navigator.platform);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the window's Ctrl+1 to Ctrl+9 Space shortcuts registered while Spaces are on; elsewhere Ctrl+digit is the thread jump
  useEffect(() => {
    if (!shortcutsOn) return;
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [onShortcut, shortcutsOn]);
  if (view === null) return null;
  return (
    <span
      aria-hidden
      data-testid="space-tint"
      {...{ [SPACE_FRAME_ATTRIBUTE]: "" }}
      data-tint={view.shownSpace.tint}
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
    />
  );
}
