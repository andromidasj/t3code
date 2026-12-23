import { T, useGT } from "gt-react";
import { PlusIcon, XIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { cn, isMacPlatform } from "~/lib/utils";

import {
  readForkSettings,
  updateForkSettings,
  useForkSettings,
  type SidebarFilterPreset,
} from "./forkSettings";
import {
  addSidebarFilterPreset,
  findSidebarFilterPreset,
  removeSidebarFilterPreset,
  restoreSidebarFilterPreset,
  sameProjectKeys,
  toggledPresetScope,
} from "./sidebarHierarchy";
import { toastDeleted } from "./toastDeleted";

// One person saves views by hand on one Mac, so the time is unique enough.
const newPresetId = () => `view-${Date.now().toString(36)}`;

/**
 * This Mac's saved project views under the sidebar's pages. Renders nothing (no height) while
 * searching, when the hierarchy is off, with Spaces on, or with nothing to show.
 */
export function SidebarFilterBar(props: {
  readonly hidden: boolean;
  readonly projectScopeKeys: ReadonlyArray<string>;
  readonly onProjectScopeChange: (keys: readonly string[]) => void;
}) {
  const { sidebarHierarchyEnabled, sidebarFilterPresets, spacesEnabled } = useForkSettings();
  if (!sidebarHierarchyEnabled || props.hidden || spacesEnabled) return null;
  const { projectScopeKeys } = props;
  const canSave =
    projectScopeKeys.length > 0 &&
    findSidebarFilterPreset(sidebarFilterPresets, projectScopeKeys) === null;
  if (sidebarFilterPresets.length === 0 && !canSave) return null;
  return (
    <div className="mt-1.5 px-2" data-testid="sidebar-filter-bar">
      <SidebarProjectViews
        presets={sidebarFilterPresets}
        projectScopeKeys={projectScopeKeys}
        canSave={canSave}
        onProjectScopeChange={props.onProjectScopeChange}
      />
    </div>
  );
}

const CHIP_CLASS =
  "inline-flex h-6 max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function SidebarProjectViews(props: {
  readonly presets: ReadonlyArray<SidebarFilterPreset>;
  readonly projectScopeKeys: ReadonlyArray<string>;
  readonly canSave: boolean;
  readonly onProjectScopeChange: (keys: readonly string[]) => void;
}) {
  const gt = useGT();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const { presets, projectScopeKeys } = props;
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() === "") return;
    updateForkSettings({
      sidebarFilterPresets: addSidebarFilterPreset(
        presets,
        { name, projectKeys: projectScopeKeys },
        newPresetId,
      ),
    });
    setName("");
    setNaming(false);
  };
  const remove = ({ id, name: view }: SidebarFilterPreset) => {
    updateForkSettings({ sidebarFilterPresets: removeSidebarFilterPreset(presets, id) });
    toastDeleted({
      title: gt`Deleted the ${{ view }} view`,
      undoLabel: gt`Undo`,
      undo: () =>
        updateForkSettings({
          sidebarFilterPresets: restoreSidebarFilterPreset(
            readForkSettings().sidebarFilterPresets,
            presets,
            id,
          ),
        }),
    });
  };
  return (
    // A chip's delete button overhangs its corner by 8px. The touch gap and padding keep it off
    // what sits above, and each control is positioned, so the next one covers the overhang.
    <div
      className="flex flex-wrap items-center gap-1 pointer-coarse:gap-y-2 pointer-coarse:pt-0.5"
      aria-label={gt`Saved views`}
      role="group"
    >
      {presets.map((preset) => {
        const active = sameProjectKeys(preset.projectKeys, projectScopeKeys);
        return (
          <span key={preset.id} className="group/chip relative inline-flex max-w-full min-w-0">
            <button
              type="button"
              aria-pressed={active}
              className={cn(
                CHIP_CLASS,
                active
                  ? "border-primary/40 bg-primary/10 text-sidebar-foreground"
                  : "border-sidebar-border text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
              )}
              onClick={() =>
                props.onProjectScopeChange([...toggledPresetScope(preset, projectScopeKeys)])
              }
            >
              <span className="truncate">{preset.name}</span>
            </button>
            {/* Floats over the chip's corner, so the label stays centered and nothing shifts. */}
            <button
              type="button"
              aria-label={gt`Delete view ${{ name: preset.name }}`}
              className="pointer-events-none absolute -end-2 -top-2 flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground opacity-0 hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring group-focus-within/chip:pointer-events-auto group-focus-within/chip:opacity-100 group-hover/chip:pointer-events-auto group-hover/chip:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100"
              onClick={() => remove(preset)}
            >
              <span className="flex size-4 items-center justify-center rounded-full border border-sidebar-border bg-popover shadow-xs">
                <XIcon aria-hidden className="size-2.5" />
              </span>
            </button>
          </span>
        );
      })}
      {props.canSave && !naming ? (
        <button
          type="button"
          className={cn(
            CHIP_CLASS,
            "relative border-dashed border-sidebar-border text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
          )}
          onClick={() => setNaming(true)}
        >
          <PlusIcon aria-hidden className="size-3" />
          <T>Save view</T>
        </button>
      ) : null}
      {props.canSave && naming ? (
        <form className="flex w-full items-center gap-1" onSubmit={save}>
          <Input
            size="sm"
            autoFocus
            value={name}
            placeholder={gt`View name`}
            aria-label={gt`View name`}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setNaming(false);
                setName("");
              }
            }}
          />
          <Button type="submit" size="sm" variant="outline" disabled={name.trim() === ""}>
            <T>Save</T>
          </Button>
        </form>
      ) : null}
    </div>
  );
}

/** The project menu's footer: how to pick more than one project. */
export function ProjectScopeMultiSelectHint() {
  return (
    <div
      className="border-t border-border px-3 py-1.5 text-muted-foreground text-xs"
      data-testid="project-scope-multi-select-hint"
    >
      {isMacPlatform(navigator.platform) ? (
        <T context="project menu hint">Shift or ⌘-click to select multiple</T>
      ) : (
        <T context="project menu hint">Shift or Ctrl-click to select multiple</T>
      )}
    </div>
  );
}
