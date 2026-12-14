import { useEffect, useEffectEvent } from "react";

import { useOwnerWindow } from "~/lib/ownerWindow";

import { useForkSettings } from "./forkSettings";
import { panelSizeFromEvent } from "./panelSizeShortcuts.logic";

/**
 * Resizes a right panel to 2/3, 1/2 or 1/3 of its row from this Mac's shortcuts
 * (Settings, Labs). Listens only while the panel shows inline and not maximized.
 */
export function usePanelSizeShortcuts(input: {
  readonly active: boolean;
  readonly setFraction: (fraction: number) => void;
}) {
  const { panelSizeShortcuts } = useForkSettings();
  const view = useOwnerWindow();
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    const fraction = panelSizeFromEvent(event, panelSizeShortcuts, navigator.platform);
    if (fraction === null) return;
    event.preventDefault();
    input.setFraction(fraction);
  });
  const { active } = input;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for this Mac's panel size keys on the window while the panel shows
  useEffect(() => {
    if (!active) return;
    view.addEventListener("keydown", onKeyDown);
    return () => view.removeEventListener("keydown", onKeyDown);
  }, [active, view]);
}
