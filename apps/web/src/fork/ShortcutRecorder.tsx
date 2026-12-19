import { parseKeybindingShortcut } from "@t3tools/shared/keybindings";
import { useGT } from "gt-react";
import { useState } from "react";

import { keybindingFromKeyboardEvent } from "~/components/settings/KeybindingsSettings.logic";
import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";

import { shortcutGlyphLabel } from "./inboxShortcuts.logic";

const MODIFIER_KEYS = new Set(["Shift", "Meta", "Control", "Alt", "AltGraph", "OS"]);

/** A button that shows a shortcut and, once clicked, records the next key press as the new one. */
export function ShortcutRecorder(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Keeps recording past a key the shortcut can't take. */
  accepts?: (value: string) => boolean;
}) {
  const gt = useGT();
  const [recording, setRecording] = useState(false);
  const shortcut = parseKeybindingShortcut(props.value);
  return (
    <Button
      size="sm"
      variant="outline"
      className="min-w-28 justify-center"
      aria-label={gt`Key for ${{ size: props.label }}`}
      aria-pressed={recording}
      // App shortcuts that listen ahead of this button yield to a recording one.
      data-keybinding-capture={recording ? "" : undefined}
      onClick={() => setRecording(!recording)}
      onBlur={() => setRecording(false)}
      onKeyDown={(event) => {
        if (!recording) return;
        // Kept from the window, so the panel size keys and app shortcuts don't also run.
        event.preventDefault();
        event.stopPropagation();
        if (MODIFIER_KEYS.has(event.key)) return;
        const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
        if (plain && event.key === "Escape") return setRecording(false);
        if (plain && (event.key === "Backspace" || event.key === "Delete")) {
          props.onChange("");
          return setRecording(false);
        }
        const next = keybindingFromKeyboardEvent(event, navigator.platform);
        if (next === null || parseKeybindingShortcut(next) === null) return;
        if (props.accepts !== undefined && !props.accepts(next)) return;
        props.onChange(next);
        setRecording(false);
      }}
    >
      {recording ? (
        gt`Press keys…`
      ) : shortcut === null ? (
        <span className="text-muted-foreground">{gt`Not set`}</span>
      ) : (
        <Kbd>{shortcutGlyphLabel(shortcut, navigator.platform)}</Kbd>
      )}
    </Button>
  );
}
