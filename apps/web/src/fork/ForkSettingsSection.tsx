import { useHomeProfile } from "./HomeProfile";
import { useHomeOnLaunch } from "./boardSource";
import { BoardSourcesStatus } from "./BoardFileSettings";
import { T, useGT, part, plural } from "gt-react";
import { PlusIcon, RotateCcwIcon, XIcon } from "lucide-react";

import { SettingsRow, SettingsSection } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { isMacPlatform } from "~/lib/utils";

import {
  addForkSpace,
  normalizeBoardUrl,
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
import { useFrontDeskLanding } from "./frontDeskStore";
import { ShortcutRecorder } from "./ShortcutRecorder";
import { renameSidebarFilterPreset } from "./sidebarHierarchy";
import { resolveSpaces } from "./spaces.logic";
import { isBoardPagesMode, isInboxMode } from "./inboxView";
import { useDeleteSavedView } from "./useDeleteSavedView";

/** Settings this fork adds, saved on this Mac only. Shown under Settings, Labs. */
export function ForkSettingsSection() {
  const gt = useGT();
  const settings = useForkSettings();
  const [homeProfile, setHomeProfile] = useHomeProfile();
  const alternateKey = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl";
  const [homeOnLaunch, setHomeOnLaunch] = useHomeOnLaunch();
  const inboxMode = isInboxMode(settings);
  const [landing, setLanding] = useFrontDeskLanding();
  const boardPages = isBoardPagesMode(settings);
  const boardUrlInvalid =
    settings.boardUrl.trim() !== "" && normalizeBoardUrl(settings.boardUrl) === null;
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
        description={
          settings.spacesEnabled
            ? gt`Give each Space an Inbox in place of Home and the Board.`
            : gt`Show Home and the Board at the top of the sidebar and turn on their shortcuts.`
        }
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
        description={gt`Personal shows reader benchmarks; Work shows projects, pull requests and Linear tickets.`}
        control={
          <SettingsSelect
            label={gt`Home profile`}
            value={homeProfile}
            options={[
              { value: "personal", label: gt`Personal` },
              { value: "work", label: gt`Work` },
            ]}
            onChange={setHomeProfile}
          />
        }
      />
      <SettingsRow
        devicePreference
        title={gt`Board web page`}
        description={gt`An optional address to show in the Board's Web view.`}
        status={
          boardUrlInvalid ? (
            <span className="text-destructive-foreground">
              <T>Use an http:// or https:// address.</T>
            </span>
          ) : null
        }
        control={
          <div className="flex w-full items-center gap-1 sm:w-80">
            <Input
              size="sm"
              type="text"
              value={settings.boardUrl}
              placeholder="https://host:8447/"
              spellCheck={false}
              aria-invalid={boardUrlInvalid || undefined}
              aria-label={gt`Board web address`}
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
      <BoardSourcesStatus />
      <SettingsRow
        devicePreference
        title={gt`Open Board on launch`}
        description={
          inboxMode
            ? gt`Not used while each Space's Inbox takes the place of Home and the Board.`
            : gt`Start on the Board or Home instead of a new thread when the app opens.`
        }
        control={
          <div className="flex items-center gap-3">
            {settings.openBoardOnLaunch && boardPages && (
              <SettingsSelect
                label={gt`Page to open on launch`}
                value={homeOnLaunch ? "home" : "board"}
                options={[
                  { value: "board", label: gt`Board` },
                  { value: "home", label: gt`Home` },
                ]}
                onChange={(value) => setHomeOnLaunch(value === "home")}
              />
            )}
            <Switch
              checked={settings.openBoardOnLaunch && !inboxMode}
              disabled={!boardPages}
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
        title={gt`Nest background threads`}
        description={gt`List threads your agents start under the thread they came from; settling that thread settles them too.`}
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
        title={gt`Spaces`}
        description={gt`Show one set of projects at a time and swipe between them; this replaces saved views and the project menu.`}
        control={
          <Switch
            checked={settings.spacesEnabled}
            onCheckedChange={(checked) => updateForkSettings({ spacesEnabled: Boolean(checked) })}
            aria-label={gt`Spaces`}
          />
        }
      />
      {settings.spacesEnabled ? (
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
      ) : null}
      {inboxMode ? (
        <SettingsRow
          devicePreference
          title={gt`Needs you opens as`}
          description={gt`Front desk keeps what needs you, what came back and a message box on one page. List is the Inbox's own list.`}
          control={
            <SettingsSelect
              label={gt`Needs you opens as`}
              value={landing}
              options={[
                {
                  value: "desk",
                  label: gt({ context: "the page Needs you opens as" })`Front desk`,
                },
                { value: "inbox", label: gt({ context: "the page Needs you opens as" })`List` },
              ]}
              onChange={setLanding}
            />
          }
        />
      ) : null}
      {inboxMode && landing === "inbox" ? (
        <SettingsRow
          devicePreference
          title={gt`Inbox layout`}
          description={gt`Full opens an item in place of the list; Split opens it beside the list.`}
          control={
            <SettingsSelect
              label={gt`Inbox layout`}
              value={settings.inboxLayout}
              options={[
                { value: "full", label: gt({ context: "Inbox layout" })`Full` },
                { value: "split", label: gt({ context: "Inbox layout" })`Split` },
              ]}
              onChange={(inboxLayout) => updateForkSettings({ inboxLayout })}
            />
          }
        />
      ) : null}
      <SettingsRow
        devicePreference
        title={gt`Show projects & bots in @ mentions`}
        description={gt`List projects first in the composer's @ menu, so you can tell the agent which bot you mean.`}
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
        title={gt`Open background and other machines' threads in the side panel`}
        description={
          settings.openInSidePanelOnClick
            ? gt`A click opens them beside the current thread; ${{ key: alternateKey }}-click opens them full screen.`
            : gt`A click opens them full screen; ${{ key: alternateKey }}-click opens them beside the current thread.`
        }
        control={
          <Switch
            checked={settings.openInSidePanelOnClick}
            onCheckedChange={(checked) =>
              updateForkSettings({ openInSidePanelOnClick: Boolean(checked) })
            }
            aria-label={gt`Open background and other machines' threads in the side panel`}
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
      {settings.sidebarFilterPresets.length > 0 ? (
        <SettingsRow
          devicePreference
          title={gt`Saved sidebar views`}
          description={gt`Rename or delete the project views you saved from the sidebar.`}
        >
          <SidebarFilterPresetsControl presets={settings.sidebarFilterPresets} />
        </SettingsRow>
      ) : null}
    </SettingsSection>
  );
}

function SettingsSelect<Value extends string>(props: {
  readonly label: string;
  readonly value: Value;
  readonly options: ReadonlyArray<{ readonly value: Value; readonly label: string }>;
  readonly onChange: (value: Value) => void;
}) {
  return (
    <div className="w-full min-w-0 sm:w-40">
      <Select
        items={props.options}
        value={props.value}
        onValueChange={(value) => {
          if (value !== null) props.onChange(value);
        }}
      >
        <SelectTrigger size="sm" className="w-full min-w-0" aria-label={props.label}>
          <SelectValue />
        </SelectTrigger>
        <SelectPopup align="end" alignItemWithTrigger={false}>
          {props.options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

function SidebarFilterPresetsControl(props: { presets: ReadonlyArray<SidebarFilterPreset> }) {
  const gt = useGT();
  const { presets } = props;
  const remove = useDeleteSavedView();
  return (
    <ul className="mt-1 mb-2 flex flex-col gap-0.5" aria-label={gt`Saved sidebar views`}>
      {presets.map((preset) => (
        <li key={preset.id} className="flex items-center gap-2 py-1">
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
            onClick={() => remove(preset)}
          >
            <XIcon />
          </Button>
        </li>
      ))}
    </ul>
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
