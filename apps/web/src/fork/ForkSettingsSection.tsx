import { useGT, part, plural } from "gt-react";
import { PlusIcon, RotateCcwIcon } from "lucide-react";

import { SettingsRow, SettingsSection } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import { Switch } from "~/components/ui/switch";
import { isMacPlatform } from "~/lib/utils";

import { addForkSpace, updateForkSettings, useForkSettings } from "./forkSettings";
import {
  DEFAULT_PANEL_SIZE_SHORTCUTS,
  PANEL_SIZES,
  type PanelSizeId,
  type PanelSizeShortcuts,
} from "./panelSizeShortcuts.logic";
import { ShortcutRecorder } from "./ShortcutRecorder";
import { resolveSpaces } from "./spaces.logic";

/** Settings this fork adds, saved on this Mac only. Shown under Settings, Labs. */
export function ForkSettingsSection() {
  const gt = useGT();
  const settings = useForkSettings();
  const alternateKey = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl";
  const spaceCount = resolveSpaces(settings).spaces.length;
  return (
    <SettingsSection id="fork-customizations" title={gt`Customizations`}>
      <SettingsRow
        devicePreference
        title={gt`Collapse routine bot updates`}
        description={gt`Fold messages between agents and from schedules into one line; approvals, errors and anything that needs you stay open.`}
        control={
          <Switch
            checked={settings.collapseAgentTurns}
            onCheckedChange={(checked) =>
              updateForkSettings({ collapseAgentTurns: Boolean(checked) })
            }
            aria-label={gt`Collapse routine bot updates`}
          />
        }
      />
      <SettingsRow
        devicePreference
        title={gt`Your Spaces`}
        description={gt`Add one here or from the ••• menu beside a Space's name in the sidebar.`}
        control={
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground text-xs" data-testid="fork-space-count">
              {gt`${plural({ count: spaceCount }, { one: part`${{ count: spaceCount }} space`, other: part`${{ count: spaceCount }} spaces` })}`}
            </span>
            <Button
              size="xs"
              variant="outline"
              data-testid="fork-settings-add-space"
              onClick={() => addForkSpace(gt`New Space`)}
            >
              <PlusIcon />
              {gt`New Space`}
            </Button>
          </div>
        }
      />
      <SettingsRow
        devicePreference
        title={gt`Hide workspace files from @ mentions`}
        description={gt`Leave files and folders out of the composer's @ menu; threads, machines and models stay.`}
        control={
          <Switch
            checked={settings.hideComposerWorkspaceFiles}
            onCheckedChange={(checked) =>
              updateForkSettings({ hideComposerWorkspaceFiles: Boolean(checked) })
            }
            aria-label={gt`Hide workspace files from @ mentions`}
          />
        }
      />
      <SettingsRow
        devicePreference
        title={gt`Disable swipe-to-navigate back/forward`}
        description={gt`Stop two-finger sideways swipes from going back or forward; shortcuts and the header arrows still work.`}
        control={
          <Switch
            checked={settings.disableHistorySwipeNavigation}
            onCheckedChange={(checked) =>
              updateForkSettings({ disableHistorySwipeNavigation: Boolean(checked) })
            }
            aria-label={gt`Disable swipe-to-navigate back/forward`}
          />
        }
      />
      <SettingsRow
        devicePreference
        title={gt`Open other machines' threads in the side panel`}
        description={
          settings.openInSidePanelOnClick
            ? gt`A click on a link to one opens it beside the current thread; ${{ key: alternateKey }}-click opens it full screen.`
            : gt`A click on a link to one opens it full screen; ${{ key: alternateKey }}-click opens it beside the current thread.`
        }
        control={
          <Switch
            checked={settings.openInSidePanelOnClick}
            onCheckedChange={(checked) =>
              updateForkSettings({ openInSidePanelOnClick: Boolean(checked) })
            }
            aria-label={gt`Open other machines' threads in the side panel`}
          />
        }
      />
      <SettingsRow
        devicePreference
        title={gt`Dotted usage charts`}
        description={gt`Draw Usage charts and limit bars in fine dots; off draws them smooth.`}
        control={
          <Switch
            checked={settings.usageDither}
            onCheckedChange={(checked) => updateForkSettings({ usageDither: Boolean(checked) })}
            aria-label={gt`Dotted usage charts`}
          />
        }
      />
      <SettingsRow
        devicePreference
        title={gt`Right panel size keys`}
        description={gt`Shortcuts that resize the open right panel; click one and press new keys, or Backspace to clear it.`}
      >
        <PanelSizeShortcutsControl shortcuts={settings.panelSizeShortcuts} />
      </SettingsRow>
    </SettingsSection>
  );
}

function PanelSizeShortcutsControl(props: { shortcuts: PanelSizeShortcuts }) {
  const gt = useGT();
  const labels: Record<PanelSizeId, string> = {
    twoThirds: gt`Two thirds`,
    half: gt`Half`,
    third: gt`One third`,
  };
  const save = (id: PanelSizeId, value: string) =>
    updateForkSettings({ panelSizeShortcuts: { ...props.shortcuts, [id]: value } });
  return (
    <ul className="mt-1 mb-2 flex flex-col gap-0.5" aria-label={gt`Right panel size keys`}>
      {PANEL_SIZES.map(({ id }) => (
        <li key={id} className="flex items-center gap-2 py-1">
          <span className="min-w-0 flex-1 text-sm">{labels[id]}</span>
          <ShortcutRecorder
            label={labels[id]}
            value={props.shortcuts[id]}
            onChange={(value) => save(id, value)}
          />
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Reset ${{ size: labels[id] }} to its default`}
            disabled={props.shortcuts[id] === DEFAULT_PANEL_SIZE_SHORTCUTS[id]}
            onClick={() => save(id, DEFAULT_PANEL_SIZE_SHORTCUTS[id])}
          >
            <RotateCcwIcon />
          </Button>
        </li>
      ))}
    </ul>
  );
}
