import type { KeybindingShortcut } from "@t3tools/contracts/keybindings";
import { parseKeybindingShortcut } from "@t3tools/shared/keybindings";
import { useGT, useMessages } from "gt-react";
import { RotateCcwIcon } from "lucide-react";

import { commandLabel, type KeybindingRow } from "~/components/settings/KeybindingsSettings.logic";
import { SettingsRow, SettingsSection } from "~/components/settings/settingsLayout";
import { useSearchableSetting } from "~/components/settings/settingsSearch";
import { Button } from "~/components/ui/button";
import { isElectron } from "~/env";
import { isMacPlatform } from "~/lib/utils";

import { BOARD_SHORTCUT, HOME_SHORTCUT } from "./boardShortcut";
import { updateForkSettings, useForkSettings } from "./forkSettings";
import {
  acceptsInboxShortcut,
  DEFAULT_INBOX_SHORTCUTS,
  desktopDevToolsShortcut,
  INBOX_SHORTCUT_IDS,
  inboxShortcutConflicts,
  type ForkShortcut,
  type InboxShortcutId,
} from "./inboxShortcuts.logic";
import { PANEL_SIZES, type PanelSizeId } from "./panelSizeShortcuts.logic";
import { ShortcutRecorder } from "./ShortcutRecorder";

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

/**
 * The Inbox's keys, beside the app's keybindings. Saved on this device, like the fork's other
 * settings: the server's keybindings take only the app's own commands.
 */
export function ForkInboxShortcutsSection(props: {
  /** The app's keybindings, as the Keybindings page lists them. */
  readonly keybindingRows: ReadonlyArray<KeybindingRow>;
  readonly query: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const settings = useForkSettings();
  const shortcuts = settings.inboxShortcuts;
  const platform = navigator.platform;
  const labels: Record<InboxShortcutId, string> = {
    openInbox: gt`Inbox: Open Needs you`,
    conversation: gt`Inbox: Show or Hide the Full Conversation`,
    previous: gt`Inbox: Previous Ask`,
    next: gt`Inbox: Next Ask`,
    answer: gt`Inbox: Answer 1–9`,
    jumpToAsk: gt`Inbox: Open Ask 1–9`,
    back: gt`Inbox: Back to the List`,
    listDown: gt`Inbox: Move Down the List`,
    listUp: gt`Inbox: Move Up the List`,
    listTop: gt`Inbox: Top of List`,
    listBottom: gt`Inbox: Bottom of List`,
    listOpen: gt`Inbox: Open the Selected Ask`,
    openLastAnswer: gt`Inbox: Open the Last Answer's Thread`,
    searchList: gt`Inbox: Search the List`,
    reply: gt`Focus: Reply`,
    later: gt`Focus: Later`,
    unfold: gt`Focus: Show or Hide the Evidence`,
    undo: gt`Focus: Undo the Last Answer`,
  };
  const sizeLabels: Record<PanelSizeId, string> = {
    twoThirds: gt`Right panel size: Two thirds`,
    half: gt`Right panel size: Half`,
    third: gt`Right panel size: One third`,
  };
  const forkShortcuts: ForkShortcut[] = [
    { label: gt`Toggle the Board`, shortcuts: [BOARD_SHORTCUT] },
    { label: gt`Open Home`, shortcuts: [HOME_SHORTCUT] },
    ...(isElectron
      ? [{ label: gt`Toggle Developer Tools`, shortcuts: [desktopDevToolsShortcut(platform)] }]
      : []),
    ...PANEL_SIZES.flatMap(({ id }) => {
      const shortcut = parseKeybindingShortcut(settings.panelSizeShortcuts[id]);
      return shortcut === null ? [] : [{ label: sizeLabels[id], shortcuts: [shortcut] }];
    }),
    // SpaceFrame binds these on a Mac only.
    ...(settings.spacesEnabled && isMacPlatform(platform)
      ? [
          {
            label: gt`Switch to Space 1–9`,
            shortcuts: DIGITS.map((key): KeybindingShortcut => ({
              key,
              ctrlKey: true,
              metaKey: false,
              shiftKey: false,
              altKey: false,
              modKey: false,
            })),
          },
        ]
      : []),
  ];
  const appKeybindings = props.keybindingRows.map((row) => ({
    command: row.command,
    labels: row.previewLabels,
    when: row.when,
  }));
  const query = props.query.trim().toLowerCase();
  const shown = INBOX_SHORTCUT_IDS.filter(
    (id) => query === "" || labels[id].toLowerCase().includes(query),
  );
  if (shown.length === 0) return null;
  const save = (id: InboxShortcutId, value: string) =>
    updateForkSettings({ inboxShortcuts: { ...shortcuts, [id]: value } });
  return (
    <SettingsSection
      {...searchableSetting("keybinding-fork-inbox")}
      description={gt`Saved on this device. While the Inbox is shown, its keys come first.`}
    >
      {shown.map((id) => {
        const { clashes, takesOver } = inboxShortcutConflicts({
          id,
          shortcuts,
          appKeybindings,
          forkShortcuts,
          platform,
          commandLabel: (command) => commandLabel(command, m),
          inboxLabel: (other) => labels[other],
        });
        return (
          <SettingsRow
            key={id}
            devicePreference
            title={labels[id]}
            description={
              id === "openInbox"
                ? gt`From a thread, opens the Inbox where you left it; from Running, Snoozed or Recently closed, opens Needs you; from Needs you, goes back to your last thread.`
                : id === "answer"
                  ? gt`Record any digit; its modifiers apply to all nine.`
                  : id === "jumpToAsk"
                    ? gt`Record any digit; its modifiers apply to all nine. Unbound by default, so the sidebar's thread jumps work from the Inbox too.`
                    : undefined
            }
            status={
              clashes.length === 0 && takesOver.length === 0 ? null : (
                <span className="flex flex-col gap-0.5">
                  {clashes.length === 0 ? null : (
                    <span className="text-warning-foreground">
                      {gt`Also bound to ${{ commands: clashes.join(", ") }}.`}
                    </span>
                  )}
                  {takesOver.length === 0 ? null : (
                    <span>
                      {gt`Takes over ${{ commands: takesOver.join(", ") }} while the Inbox is shown.`}
                    </span>
                  )}
                </span>
              )
            }
            control={
              <div className="flex items-center gap-1">
                <ShortcutRecorder
                  label={labels[id]}
                  value={shortcuts[id]}
                  accepts={(value) => acceptsInboxShortcut(id, value)}
                  onChange={(value) => save(id, value)}
                />
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Reset ${{ size: labels[id] }} to its default`}
                  disabled={shortcuts[id] === DEFAULT_INBOX_SHORTCUTS[id]}
                  onClick={() => save(id, DEFAULT_INBOX_SHORTCUTS[id])}
                >
                  <RotateCcwIcon />
                </Button>
              </div>
            }
          />
        );
      })}
    </SettingsSection>
  );
}
