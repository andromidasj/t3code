import { HomeProfilePicker } from "./HomeProfile";
import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { boardSourceFor, useBoardFile, useHomeOnLaunch } from "./boardSource";
import { BoardHeaderMenu } from "./boardRows";
import { BoardEnvironmentSettings } from "./BoardFileSettings";
import { parseKeybindingShortcut } from "@t3tools/shared/keybindings";
import { T, useGT, part, plural } from "gt-react";
import { PlusIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { keybindingFromKeyboardEvent } from "~/components/settings/KeybindingsSettings.logic";
import { SettingsRow, SettingsSection } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Kbd } from "~/components/ui/kbd";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { formatShortcutLabel } from "~/keybindings";
import { useProjects } from "~/state/entities";
import { useEnvironmentIdentities } from "~/state/environments";

import {
  addForkSpace,
  normalizeBoardSource,
  updateForkSettings,
  useForkSettings,
  type SidebarFilterPreset,
} from "./forkSettings";
import {
  DEFAULT_PANEL_SIZE_SHORTCUTS,
  PANEL_SIZES,
  type PanelSizeId,
  type PanelSizeShortcuts,
} from "./panelSizeShortcuts.logic";
import { removeSidebarFilterPreset, renameSidebarFilterPreset } from "./sidebarHierarchy";
import { resolveSpaces } from "./spaces.logic";

function BoardFileSettings() {
  const gt = useGT();
  const settings = useForkSettings();
  const [file, setFile] = useBoardFile();
  const [showEnvironment, setShowEnvironment] = useState(false);
  const environmentSelected = !settings.boardFileProject && (showEnvironment || !!file);
  const environments = useEnvironmentIdentities();
  const projects = useProjects();
  const choices = projects.map((project) => {
    const machine = environments.find((entry) => entry.environmentId === project.environmentId);
    return {
      key: scopedProjectKey(scopeProjectRef(project.environmentId, project.id)),
      label: `${machine?.label ?? project.environmentId} · ${project.title}`,
    };
  });
  const selected = choices.find((choice) => choice.key === settings.boardFileProject);
  return (
    <>
      <SettingsRow
        devicePreference
        title={gt`Board data source`}
        description={gt`Read the Board from an address, a folder on a connected machine, or a project.`}
        control={
          <div className="grid min-w-0 gap-2 sm:w-80">
            <Select
              value={environmentSelected ? "environment" : settings.boardFileProject}
              onValueChange={(value) => {
                if (value === null) return;
                setShowEnvironment(value === "environment");
                if (value !== "environment") setFile("");
                updateForkSettings({ boardFileProject: value === "environment" ? "" : value });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Board data source`}>
                <SelectValue>
                  {environmentSelected
                    ? gt`Environment folder`
                    : settings.boardFileProject
                      ? (selected?.label ?? gt`Project unavailable`)
                      : gt`Board address`}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="">{gt`Board address`}</SelectItem>
                <SelectItem value="environment">{gt`Environment folder`}</SelectItem>
                {choices.map((choice) => (
                  <SelectItem key={choice.key} value={choice.key}>
                    {choice.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            {settings.boardFileProject && (
              <Input
                size="sm"
                aria-label={gt`Board file on selected machine`}
                placeholder={gt`Board folder or data.json`}
                value={settings.boardFilePath}
                aria-invalid={boardSourceFor(settings) === null}
                spellCheck={false}
                onChange={(event) => updateForkSettings({ boardFilePath: event.target.value })}
              />
            )}
          </div>
        }
      />
      {environmentSelected && (
        <BoardEnvironmentSettings onDisconnect={() => setShowEnvironment(false)} />
      )}
    </>
  );
}

/** Settings this fork adds, saved on this Mac only. Shown under Settings, Labs. */
export function ForkSettingsSection() {
  const gt = useGT();
  const settings = useForkSettings();
  const [homeOnLaunch, setHomeOnLaunch] = useHomeOnLaunch();
  const boardUrlInvalid =
    settings.boardUrl.trim() !== "" && normalizeBoardSource(settings.boardUrl) === null;
  const spaceCount = resolveSpaces({
    spaces: settings.spaces,
    defaultSpaceId: settings.defaultSpaceId,
    activeSpaceId: settings.activeSpaceId,
  }).spaces.length;
  return (
    <SettingsSection id="fork-customizations" title={gt`Customizations`}>
      <SettingsRow
        devicePreference
        title={gt`Board`}
        description={gt`Show the Board at the top of the sidebar and turn on its shortcut. Pull requests, Issues and Usage are under Settings, General, Navigation entries.`}
        control={
          <Switch
            checked={settings.boardEnabled}
            onCheckedChange={(checked) => updateForkSettings({ boardEnabled: Boolean(checked) })}
            aria-label={gt`Show the Board in the sidebar`}
          />
        }
      />
      <SettingsRow
        devicePreference
        title={gt`Home profile`}
        description={gt`Personal shows reader benchmarks. Work shows projects, pull requests and Linear tickets. This choice stays on this device and uses its existing connections.`}
        control={<HomeProfilePicker />}
      />
      <SettingsRow
        devicePreference
        title={gt`Bot board`}
        description={gt`The Board web address. With a project selected below, this address is only used for the Web view. Local files require the patched desktop app.`}
        status={
          boardUrlInvalid ? (
            <span className="text-destructive-foreground">
              <T>Use an http://, https:// or file:// address, or a path starting with / or ~/.</T>
            </span>
          ) : null
        }
        control={
          <div className="flex w-full items-center gap-1 sm:w-80">
            <Input
              size="sm"
              type="text"
              value={settings.boardUrl}
              placeholder="https://host:8447/ or ~/dev/bot/.board"
              spellCheck={false}
              aria-invalid={boardUrlInvalid || undefined}
              aria-label={gt`Bot board address or path`}
              onChange={(event) => updateForkSettings({ boardUrl: event.target.value })}
            />
            <Button
              size="sm"
              variant="ghost"
              disabled={settings.boardUrl === ""}
              onClick={() => updateForkSettings({ boardUrl: "" })}
            >
              <T>Clear</T>
            </Button>
          </div>
        }
      />
      <BoardFileSettings />
      <SettingsRow
        devicePreference
        title={gt`Open Board on launch`}
        description={gt`Start on the Board instead of a new thread when the app opens.`}
        control={
          <div className="flex items-center gap-3">
            {settings.openBoardOnLaunch && settings.boardEnabled && (
              <BoardHeaderMenu
                label={gt({ context: "board view menu" })`View`}
                value={homeOnLaunch ? "home" : "board"}
                options={[
                  { value: "board", label: gt`Board` },
                  { value: "home", label: gt`Home` },
                ]}
                onChange={(value) => setHomeOnLaunch(value === "home")}
              />
            )}
            <Switch
              checked={settings.openBoardOnLaunch}
              disabled={!settings.boardEnabled}
              onCheckedChange={(checked) =>
                updateForkSettings({ openBoardOnLaunch: Boolean(checked) })
              }
              aria-label={gt`Open Board on launch`}
            />
          </div>
        }
      />
      <SettingsRow
        devicePreference
        title={gt`Collapse routine bot updates`}
        description={gt`Fold consecutive agent-to-agent and automation turns in a thread into a single expandable strip, keeping approvals, errors, and 👉 Needs you messages expanded.`}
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
        title={gt`Nest background threads`}
        description={gt`Nest bots' background threads (that you never wrote in) under the thread they came from, fold finished ones behind a toggle, settle them along with that thread, list hidden ones waiting on you under Action needed, and show how many threads are running beside Settings.`}
        control={
          <Switch
            checked={settings.sidebarHierarchyEnabled}
            onCheckedChange={(checked) =>
              updateForkSettings({ sidebarHierarchyEnabled: Boolean(checked) })
            }
            aria-label={gt`Nest background threads`}
          />
        }
      />
      <SettingsRow
        devicePreference
        title={gt`Arc-style Spaces sidebar`}
        description={gt`Organize projects into swipeable Spaces with a per-Space pinned thread grid (Ctrl+1–9). Replaces saved views and the project menu while on.`}
        control={
          <Switch
            checked={settings.spacesEnabled}
            onCheckedChange={(checked) => updateForkSettings({ spacesEnabled: Boolean(checked) })}
            aria-label={gt`Arc-style Spaces sidebar`}
          />
        }
      />
      {settings.spacesEnabled ? (
        <SettingsRow
          devicePreference
          title={gt`Spaces`}
          description={gt`The strip above Settings shows once there are two. You can also add one from ••• beside the Space's name.`}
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
      ) : null}
      <SettingsRow
        devicePreference
        title={gt`Show projects & bots in @ mentions`}
        description={gt`List projects first in the composer's @ menu; picking one types @Name so the agent knows which bot you mean.`}
        control={
          <Switch
            checked={settings.composerProjectMentions}
            onCheckedChange={(checked) =>
              updateForkSettings({ composerProjectMentions: Boolean(checked) })
            }
            aria-label={gt`Show projects & bots in @ mentions`}
          />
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
        description={gt`Stops two-finger horizontal swipes from triggering browser-style back/forward navigation. Keyboard shortcuts and header arrows still work.`}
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
        title={gt`Open lanes and other machines' threads in the side panel`}
        description={gt`On: a plain click on a nested lane in the sidebar or Pinned Grid, or on a chat link to a thread on another connected machine, opens it in the side panel beside the current thread; ⌘-click (Ctrl-click off macOS) or a middle click opens it full screen. Off: a plain click opens it full screen, and ⌘/Ctrl-click, a middle click or the lane's panel button opens it in the side panel.`}
        control={
          <Switch
            checked={settings.openInSidePanelOnClick}
            onCheckedChange={(checked) =>
              updateForkSettings({ openInSidePanelOnClick: Boolean(checked) })
            }
            aria-label={gt`Open lanes and other machines' threads in the side panel`}
          />
        }
      />
      <SettingsRow
        devicePreference
        title={gt`Right panel size keys`}
        description={gt`Size the open right panel to 2/3, 1/2 or 1/3 of the space beside the sidebar. Click a key, then press the new one; Backspace clears it and Escape keeps it. Right Panel: Toggle Maximized (Settings, Keybindings) still makes it full screen.`}
      >
        <PanelSizeShortcutsControl shortcuts={settings.panelSizeShortcuts} />
      </SettingsRow>
      {settings.sidebarFilterPresets.length > 0 ? (
        <SettingsRow
          devicePreference
          title={gt`Saved sidebar views`}
          description={gt`Project selections saved from the sidebar. Rename or delete them here; save new ones from the sidebar with Save view.`}
        >
          <SidebarFilterPresetsControl presets={settings.sidebarFilterPresets} />
        </SettingsRow>
      ) : null}
    </SettingsSection>
  );
}

function SidebarFilterPresetsControl(props: { presets: ReadonlyArray<SidebarFilterPreset> }) {
  const gt = useGT();
  const { presets } = props;
  return (
    <ul className="mt-1 mb-2 flex flex-col gap-0.5" aria-label={gt`Saved sidebar views`}>
      {presets.map((preset) => (
        <li key={preset.id} className="flex items-center gap-2 rounded-md px-1 py-1">
          <Input
            size="sm"
            className="min-w-0 flex-1"
            defaultValue={preset.name}
            aria-label={gt`Name of view ${{ name: preset.name }}`}
            onBlur={(event) =>
              updateForkSettings({
                sidebarFilterPresets: renameSidebarFilterPreset(
                  presets,
                  preset.id,
                  event.target.value,
                ),
              })
            }
          />
          <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
            {gt`${plural({ count: preset.projectKeys.length }, { one: part`${{ count: preset.projectKeys.length }} project`, other: part`${{ count: preset.projectKeys.length }} projects` })}`}
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Delete view ${{ name: preset.name }}`}
            onClick={() =>
              updateForkSettings({
                sidebarFilterPresets: removeSidebarFilterPreset(presets, preset.id),
              })
            }
          >
            <XIcon />
          </Button>
        </li>
      ))}
    </ul>
  );
}

const MODIFIER_KEYS = new Set(["Shift", "Meta", "Control", "Alt", "AltGraph", "OS"]);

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
        <li key={id} className="flex items-center gap-2 rounded-md px-1 py-1">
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

/** A button that shows a shortcut and, once clicked, records the next key press as the new one. */
function ShortcutRecorder(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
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
        props.onChange(next);
        setRecording(false);
      }}
    >
      {recording ? (
        gt`Press keys…`
      ) : shortcut === null ? (
        <span className="text-muted-foreground">{gt`Not set`}</span>
      ) : (
        <Kbd>{formatShortcutLabel(shortcut)}</Kbd>
      )}
    </Button>
  );
}
