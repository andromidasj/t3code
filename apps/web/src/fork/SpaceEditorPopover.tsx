import { useGT } from "gt-react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  EllipsisIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { memo, useRef, useState, type RefObject } from "react";

import { ProjectEnvironmentBadge } from "~/components/ProjectEnvironmentBadge";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Switch } from "~/components/ui/switch";
import { cn } from "~/lib/utils";
import { useEnvironmentMachines, usePrimaryEnvironmentId } from "~/state/environments";

import { SpaceBadge, SpaceGlyph, SpaceTag, spaceTintColor, tintedStyle } from "./spaceLook";
import {
  moveProjectToSpace,
  moveSpace,
  removeProjectFromSpace,
  setDefaultSpace,
  SPACE_ICON_IDS,
  SPACE_TINT_IDS,
  updateSpace,
  type SidebarSpace,
  type SpaceIconId,
  type SpaceTintId,
} from "./spaces.logic";
import { spaceWorkflowSlug } from "./spaceWorkflows.logic";
import type { ForkSidebarSpaces, SpacesGroup } from "./useSidebarSpaces";

interface SpaceEditorPopoverProps {
  readonly spaces: ForkSidebarSpaces;
  readonly space: SidebarSpace;
  /** Projects span several environments, so rows name theirs. */
  readonly showEnvironments: boolean;
}

/**
 * The Space header's ••• button and the editor it opens: name, look, projects and order.
 * Closed, it shows only the name, while `spaces` is new on every thread change.
 */
export const SpaceEditorPopover = memo(
  function SpaceEditorPopover(props: SpaceEditorPopoverProps) {
    const gt = useGT();
    const triggerRef = useRef<HTMLButtonElement>(null);
    const nameRef = useRef<HTMLInputElement>(null);
    const { spaces, space } = props;
    return (
      <Popover open={spaces.editorOpen} onOpenChange={spaces.setEditorOpen}>
        <PopoverTrigger
          render={
            <Button
              ref={triggerRef}
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Edit ${{ space: space.name }} Space`}
              data-testid="space-editor-trigger"
            />
          }
        >
          <EllipsisIcon />
        </PopoverTrigger>
        <PopoverPopup
          anchor={triggerRef}
          side="bottom"
          align="end"
          width="sm"
          padding="compact"
          initialFocus={nameRef}
          collisionAvoidance={{ side: "flip", align: "shift" }}
          aria-label={gt`${{ space: space.name }} Space settings`}
        >
          {/* Keyed by Space, so the name field starts from the Space it edits. */}
          <SpaceEditor
            key={space.id}
            spaces={spaces}
            space={space}
            nameRef={nameRef}
            showEnvironments={props.showEnvironments}
          />
        </PopoverPopup>
      </Popover>
    );
  },
  (prev, next) =>
    !prev.spaces.editorOpen && !next.spaces.editorOpen && prev.space.name === next.space.name,
);

function SpaceEditor({
  spaces,
  space,
  nameRef,
  showEnvironments,
}: {
  readonly spaces: ForkSidebarSpaces;
  readonly space: SidebarSpace;
  readonly nameRef: RefObject<HTMLInputElement | null>;
  readonly showEnvironments: boolean;
}) {
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const machineByEnvironmentId = useEnvironmentMachines();
  const [name, setName] = useState(space.name);
  const [workflowTag, setWorkflowTag] = useState(space.workflowTag ?? "");
  const view = spaces.view;
  if (view === null) return null;
  const { resolved, projects } = view;
  const isDefault = resolved.defaultSpace.id === space.id;
  const index = resolved.spaces.findIndex((candidate) => candidate.id === space.id);
  const mine = projects.groupsBySpace.get(space.id) ?? [];
  const others = resolved.spaces
    .filter((candidate) => candidate.id !== space.id)
    .flatMap((candidate) =>
      (projects.groupsBySpace.get(candidate.id) ?? []).map((group) => ({
        group,
        space: candidate,
      })),
    );
  const allProjectKeys = [...projects.groupsBySpace.values()]
    .flat()
    .map((group) => group.projectKey);
  const save = spaces.save;
  const state = spaces.state;
  const iconLabels: Readonly<Record<SpaceIconId, string>> = {
    home: gt({ context: "space icon" })`Home`,
    eye: gt({ context: "space icon" })`Eye`,
    briefcase: gt({ context: "space icon" })`Briefcase`,
    star: gt({ context: "space icon" })`Star`,
    terminal: gt({ context: "space icon" })`Terminal`,
    layers: gt({ context: "space icon" })`Layers`,
    folder: gt({ context: "space icon" })`Folder`,
    globe: gt({ context: "space icon" })`Globe`,
  };
  const tintLabels: Readonly<Record<SpaceTintId, string>> = {
    none: gt({ context: "space tint" })`No tint`,
    indigo: gt({ context: "space tint" })`Indigo`,
    sky: gt({ context: "space tint" })`Sky`,
    emerald: gt({ context: "space tint" })`Emerald`,
    amber: gt({ context: "space tint" })`Amber`,
    rose: gt({ context: "space tint" })`Rose`,
  };
  const environmentBadge = (group: SpacesGroup) =>
    showEnvironments ? (
      <ProjectEnvironmentBadge
        group={group}
        primaryEnvironmentId={primaryEnvironmentId}
        machineByEnvironmentId={machineByEnvironmentId}
      />
    ) : null;

  return (
    <div className="flex flex-col gap-1 text-sm" data-testid="space-editor">
      <div className="mb-1 flex items-center gap-2">
        <SpaceBadge icon={space.icon} tint={space.tint} />
        <Input
          size="sm"
          ref={nameRef}
          // A Space added from the editor remounts it, and its name is the next thing to set.
          autoFocus
          value={name}
          maxLength={24}
          spellCheck={false}
          aria-label={gt`Space name`}
          placeholder={gt`Space name`}
          className="min-w-0 flex-1"
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            const next = event.currentTarget.value;
            setName(next);
            if (next.trim() !== "") save(updateSpace(state, space.id, { name: next.trim() }));
          }}
          onBlur={() => setName(space.name)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              spaces.setEditorOpen(false);
            }
          }}
        />
      </div>
      <div className="flex h-7.5 items-center gap-1.5">
        <span className="w-7 shrink-0 text-muted-foreground text-xs">{gt`Icon`}</span>
        <div className="flex" role="group" aria-label={gt`Space icon`}>
          {SPACE_ICON_IDS.map((icon) => (
            <button
              key={icon}
              type="button"
              aria-label={iconLabels[icon]}
              aria-pressed={space.icon === icon}
              style={
                space.icon === icon
                  ? tintedStyle(space.tint, { fill: 20, edge: 34, text: 68 })
                  : undefined
              }
              className={cn(
                // An outline, since the chosen look's own shadow would replace a ring.
                "flex size-6 cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                space.icon !== icon &&
                  "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
              onClick={() => save(updateSpace(state, space.id, { icon }))}
            >
              <SpaceGlyph icon={icon} className="size-3.75" />
            </button>
          ))}
        </div>
      </div>
      <div className="flex h-7.5 items-center gap-1.5">
        <span className="w-7 shrink-0 text-muted-foreground text-xs">{gt`Tint`}</span>
        <div className="flex gap-0.5 pl-0.5" role="group" aria-label={gt`Space tint`}>
          {SPACE_TINT_IDS.map((tint) => (
            <button
              key={tint}
              type="button"
              aria-label={tintLabels[tint]}
              aria-pressed={space.tint === tint}
              className="group/tint flex size-6 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => save(updateSpace(state, space.id, { tint }))}
            >
              <span
                aria-hidden
                style={{
                  background: tint === "none" ? undefined : spaceTintColor(tint),
                  // The chosen swatch gets a ring with a gap, drawn as shadows so it needs no offset.
                  boxShadow:
                    space.tint === tint
                      ? `0 0 0 2px var(--popover), 0 0 0 3.5px ${spaceTintColor(tint)}`
                      : undefined,
                }}
                className={cn(
                  "size-4 rounded-full transition-[box-shadow,scale] group-hover/tint:scale-112 motion-reduce:transition-none",
                  tint === "none"
                    ? "border border-dashed border-foreground/40"
                    : "ring-1 ring-black/15 ring-inset",
                )}
              />
            </button>
          ))}
        </div>
      </div>

      <div className="-mx-3 my-1.5 h-px bg-border" />
      <div className="flex items-center justify-between gap-2 px-0.5 pb-0.5 font-medium text-muted-foreground text-xs">
        <span className="truncate">{gt`Projects in ${{ space: space.name }}`}</span>
        <span className="font-normal tabular-nums">{mine.length}</span>
      </div>
      {mine.length === 0 ? (
        <div className="px-1.5 py-1 text-muted-foreground text-xs">
          {gt`No projects yet. Move some in below.`}
        </div>
      ) : (
        mine.map((group) => (
          <label
            key={group.projectKey}
            data-testid={`space-editor-project-${group.projectKey}`}
            className={cn(
              "flex h-7 items-center gap-2 rounded-md px-1.5 text-sm",
              isDefault ? "cursor-default" : "cursor-pointer hover:bg-accent",
            )}
          >
            <Checkbox
              checked
              disabled={isDefault}
              aria-label={gt`${{ project: group.displayName }} in ${{ space: space.name }}`}
              onCheckedChange={(checked) => {
                if (!checked) save(removeProjectFromSpace(state, group.projectKey, space.id));
              }}
            />
            <ProjectFavicon project={group} className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{group.displayName}</span>
            {environmentBadge(group)}
          </label>
        ))
      )}
      {isDefault && mine.length > 0 ? (
        <div className="px-1.5 text-muted-foreground text-xs">
          {gt`New and unassigned projects land here. Move one out from another Space.`}
        </div>
      ) : null}
      {others.length > 0 ? (
        <>
          <div className="mt-1.5 flex items-center justify-between gap-2 px-0.5 pb-0.5 font-medium text-muted-foreground text-xs">
            <span>{gt`Move from another Space`}</span>
          </div>
          <div className="flex max-h-40 flex-col overflow-y-auto">
            {others.map(({ group, space: from }) => (
              <button
                key={group.projectKey}
                type="button"
                data-testid={`space-editor-move-${group.projectKey}`}
                aria-label={gt`Move ${{ project: group.displayName }} from ${{ from: from.name }} to ${{ space: space.name }}`}
                className="group/move flex h-7 shrink-0 cursor-pointer items-center gap-2 rounded-md px-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => save(moveProjectToSpace(state, group.projectKey, space.id))}
              >
                <PlusIcon className="size-3.5 shrink-0 text-muted-foreground group-hover/move:text-foreground" />
                <ProjectFavicon project={group} className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{group.displayName}</span>
                {environmentBadge(group)}
                <SpaceTag space={from} />
              </button>
            ))}
          </div>
        </>
      ) : null}

      <div className="-mx-3 my-1.5 h-px bg-border" />
      <label className="flex h-7 cursor-pointer items-center justify-between gap-2 px-0.5 text-sm">
        <span>{gt`Default for new projects`}</span>
        <Switch
          checked={isDefault}
          disabled={isDefault}
          aria-label={gt`Default for new projects`}
          onCheckedChange={(checked) => {
            if (checked) save(setDefaultSpace(state, space.id, allProjectKeys));
          }}
        />
      </label>
      <label className="flex min-h-7 cursor-pointer items-center justify-between gap-2 px-0.5 text-sm">
        <span className="flex flex-col">
          <span>{gt`Threads are the inbox`}</span>
          <span className="text-muted-foreground text-xs">
            {gt`What needs you leads the thread list, and you answer in the thread.`}
          </span>
        </span>
        <Switch
          checked={space.threadsInbox === true}
          aria-label={gt`Threads are the inbox`}
          data-testid="space-editor-threads-inbox"
          onCheckedChange={(checked) =>
            save(updateSpace(state, space.id, { threadsInbox: checked }))
          }
        />
      </label>
      {space.threadsInbox === true ? (
        <label className="flex h-7.5 items-center justify-between gap-2 px-0.5 text-sm">
          <span className="shrink-0">{gt`Workflow tag`}</span>
          <Input
            size="sm"
            value={workflowTag}
            maxLength={40}
            spellCheck={false}
            aria-label={gt`Tag of this Space's workflow runs`}
            placeholder={`space:${spaceWorkflowSlug({ name: space.name })}`}
            className="w-40"
            onChange={(event) => {
              const next = event.currentTarget.value;
              setWorkflowTag(next);
              save(updateSpace(state, space.id, { workflowTag: next.trim() }));
            }}
          />
        </label>
      ) : null}
      <div className="mt-1 flex items-center gap-1">
        <SharedTooltipTrigger
          label={gt`Move left`}
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled={index <= 0}
              aria-label={gt`Move left`}
              onClick={() => save(moveSpace(state, space.id, -1))}
            />
          }
        >
          <ChevronLeftIcon />
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          label={gt`Move right`}
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled={index >= resolved.spaces.length - 1}
              aria-label={gt`Move right`}
              onClick={() => save(moveSpace(state, space.id, 1))}
            />
          }
        >
          <ChevronRightIcon />
        </SharedTooltipTrigger>
        <Button
          data-acts
          size="xs"
          variant="ghost-destructive"
          className="ml-auto"
          disabled={resolved.spaces.length <= 1}
          onClick={() => {
            spaces.setEditorOpen(false);
            spaces.deleteSpace(space);
          }}
        >
          <Trash2Icon />
          {gt`Delete Space`}
        </Button>
      </div>
      <Button size="xs" variant="ghost" className="self-start" onClick={spaces.addSpace}>
        <PlusIcon />
        {gt`New Space`}
      </Button>
    </div>
  );
}
