import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ChevronDownIcon, PlusIcon, RotateCcwIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Group, GroupSeparator } from "~/components/ui/group";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useProjects } from "~/state/entities";
import { useEnvironments } from "~/state/environments";

import type { BoardData, BoardDesk } from "./boardData";
import { useActiveSpaceViewKey } from "./inboxView";
import type { SpaceScope } from "./spacesView.logic";
import { hubKey, isTitleOnOtherMachine, resolveHub } from "./workstreamHub.logic";

/** The project the user picked for each Space, while no single desk names one. */
const HUBS_KEY = "t3code:fork:r2:hub";
const HubsSchema = Schema.Record(Schema.String, Schema.String);
const withoutHub = (hubs: Readonly<Record<string, string>>, spaceKey: string) =>
  Object.fromEntries(Object.entries(hubs).filter(([key]) => key !== spaceKey));
const NO_HUBS: Readonly<Record<string, string>> = {};
const NO_DESKS: ReadonlyArray<BoardDesk> = [];

/**
 * Starts new work in the Space's hub (resolveHub), named with its machine; the menu beside it
 * starts it in another project. With no known hub it asks once which project that is.
 */
export function NewWorkButton(props: {
  readonly space: SpaceScope | null;
  readonly board: BoardData | null;
}) {
  const gt = useGT();
  const { space } = props;
  const { environments } = useEnvironments();
  const startThread = useNewThreadHandler();
  const spaceKey = useActiveSpaceViewKey() ?? "";
  const [hubs, setHubs] = useLocalStorage(HUBS_KEY, NO_HUBS, HubsSchema);
  const projects = useProjects().filter(
    (project) =>
      !project.archivedAt &&
      (space === null || space.projectKeys.has(`${project.environmentId}:${project.id}`)),
  );
  const hub = resolveHub(projects, props.board?.desks ?? NO_DESKS, hubs[spaceKey]);
  const machineOf = (project: EnvironmentProject) =>
    environments.length < 2
      ? null
      : (environments.find((entry) => entry.environmentId === project.environmentId)?.label ??
        null);
  const start = (project: EnvironmentProject) =>
    void startThread(scopeProjectRef(project.environmentId, project.id));
  if (projects.length === 0) return null;
  const options = (onPick: (project: EnvironmentProject) => void) =>
    projects.map((project) => (
      <MenuItem key={hubKey(project)} onClick={() => onPick(project)}>
        <span className="min-w-0 flex-1 truncate">{project.title}</span>
        {machineOf(project) === null ? null : <MenuItemDetail>{machineOf(project)}</MenuItemDetail>}
      </MenuItem>
    ));
  if (hub === null) {
    return (
      <Menu>
        <MenuTrigger render={<Button size="sm" />}>
          <PlusIcon />
          {gt({ context: "button that starts new work" })`New`}
          <ChevronDownIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuGroup>
            <MenuGroupLabel>
              {space === null
                ? gt`Where does new work start?`
                : gt`Where does new work in ${{ space: space.space.name }} start?`}
            </MenuGroupLabel>
            {options((project) => {
              setHubs((current) => ({ ...current, [spaceKey]: hubKey(project) }));
              start(project);
            })}
          </MenuGroup>
        </MenuPopup>
      </Menu>
    );
  }
  const { project } = hub;
  const machine = machineOf(project);
  return (
    <Group>
      <Tooltip>
        <TooltipTrigger
          render={<Button size="sm" data-workstreams-new onClick={() => start(project)} />}
        >
          <PlusIcon />
          <span className="max-w-48 truncate">
            {gt({
              context: "button that starts new work in the project named",
            })`New in ${{ project: project.title }}`}
            {isTitleOnOtherMachine(project, projects) ? ` · ${machine}` : null}
          </span>
        </TooltipTrigger>
        <TooltipPopup side="bottom">
          {machine === null
            ? gt`Starts a thread in ${{ project: project.title }}`
            : gt`Starts a thread in ${{ project: project.title }} on ${{ machine }}`}
        </TooltipPopup>
      </Tooltip>
      <GroupSeparator />
      <Menu>
        <MenuTrigger render={<Button size="icon-sm" aria-label={gt`Start in another project`} />}>
          <ChevronDownIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuGroup>
            <MenuGroupLabel>{gt`Start in another project`}</MenuGroupLabel>
            {options(start)}
          </MenuGroup>
          {hub.by === "desk" ? null : (
            <>
              <MenuSeparator />
              <MenuItem onClick={() => setHubs((current) => withoutHub(current, spaceKey))}>
                <RotateCcwIcon />
                {gt`Choose where New starts again`}
              </MenuItem>
            </>
          )}
        </MenuPopup>
      </Menu>
    </Group>
  );
}
