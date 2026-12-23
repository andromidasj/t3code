import { useGT } from "gt-react";
import {
  AlarmClockIcon,
  BotIcon,
  CircleCheckIcon,
  CircleXIcon,
  EllipsisIcon,
  HandIcon,
  LoaderIcon,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";

import type { InboxLaneEntry, InboxLanes, InboxLaneStatus } from "./inbox.logic";
import { InboxGroup, InboxListRow, InboxRowStatus } from "./InboxListRow";
import { inboxThreadTitle } from "./InboxSidebar";
import { LIST_ITEMS_SHOWN } from "./inboxRuns.logic";
import { applyThreadPlacement } from "./threadPlacementMenu";

interface LaneListProps {
  /** The name of the machine a lane runs on. */
  readonly machineOf: (environmentId: string) => string;
  readonly onOpen: (entry: InboxLaneEntry) => void;
  /** Under a search, every match lists. */
  readonly searching: boolean;
}

/** Running's bot threads: the ones at work, then the ones done and not settled. */
export function InboxLaneGroups(props: LaneListProps & { readonly lanes: InboxLanes }) {
  const gt = useGT();
  const { lanes, ...list } = props;
  return (
    <>
      <LaneGroup
        {...list}
        label={gt({ context: "Running group of the bot threads at work" })`Lanes working`}
        icon={BotIcon}
        lanes={lanes.working}
      />
      <LaneGroup
        {...list}
        label={gt({
          context: "Running group of the bot threads that finished and aren't settled",
        })`Finished, with the bot`}
        icon={CircleCheckIcon}
        lanes={lanes.finished}
      />
    </>
  );
}

function LaneGroup(
  props: LaneListProps & {
    readonly label: string;
    readonly icon: LucideIcon;
    readonly lanes: ReadonlyArray<InboxLaneEntry>;
  },
) {
  const gt = useGT();
  const { lanes, label } = props;
  const [all, setAll] = useState(false);
  if (lanes.length === 0) return null;
  const folds = !props.searching && lanes.length > LIST_ITEMS_SHOWN;
  const shown = folds && !all ? lanes.slice(0, LIST_ITEMS_SHOWN) : lanes;
  const more = lanes.length - LIST_ITEMS_SHOWN;
  return (
    <div className="flex flex-col items-start gap-1">
      <InboxGroup
        label={label}
        icon={props.icon}
        count={lanes.length}
        rows={shown.map((entry) => (
          <LaneRow
            key={entry.key}
            entry={entry}
            machine={props.machineOf(entry.thread.environmentId)}
            onOpen={() => props.onOpen(entry)}
          />
        ))}
      />
      {folds ? (
        <span className="pl-1">
          <Button
            size="xs"
            variant="ghost"
            aria-expanded={all}
            aria-label={
              all ? gt`Show fewer: ${{ label }}` : gt`${{ count: more }} more: ${{ label }}`
            }
            onClick={() => setAll(!all)}
          >
            {all ? gt`Show fewer` : gt`${{ count: more }} more`}
          </Button>
        </span>
      ) : null}
    </div>
  );
}

const LANE_ICONS: Readonly<Record<InboxLaneStatus, LucideIcon>> = {
  working: LoaderIcon,
  waiting: HandIcon,
  failed: CircleXIcon,
  finished: CircleCheckIcon,
  snoozed: AlarmClockIcon,
};

const LANE_ICON_CLASSES: Partial<Record<InboxLaneStatus, string>> = {
  waiting: "text-warning",
  failed: "text-destructive",
};

function LaneRow(props: {
  readonly entry: InboxLaneEntry;
  readonly machine: string;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { status, thread } = props.entry;
  const [menuOpen, setMenuOpen] = useState(false);
  const labels: Readonly<Record<InboxLaneStatus, string>> = {
    working: gt({ context: "thread status" })`Working`,
    waiting: gt({ context: "a bot's thread that has a question for the user" })`Waiting on you`,
    failed: gt({ context: "thread status" })`Failed`,
    finished: gt({ context: "a bot's thread whose work is over" })`Finished`,
    snoozed: gt({ context: "thread status" })`Snoozed`,
  };
  const title = inboxThreadTitle(thread.title, gt);
  const iconClassName = LANE_ICON_CLASSES[status];
  return (
    <InboxListRow
      entryKey={props.entry.key}
      glyph={BotIcon}
      title={title}
      source={props.machine}
      sourceColor={null}
      summary=""
      status={
        <InboxRowStatus
          icon={LANE_ICONS[status]}
          {...(iconClassName === undefined ? {} : { iconClassName })}
        >
          {labels[status]}
        </InboxRowStatus>
      }
      at={props.entry.at}
      onOpen={props.onOpen}
      actions={
        <Menu open={menuOpen} onOpenChange={setMenuOpen}>
          <MenuTrigger
            data-inbox-row-action
            aria-label={gt`More for ${{ ask: title }}`}
            render={<Button size="icon-xs" variant="ghost" />}
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => applyThreadPlacement(thread)}>
              {gt`Move to main sidebar`}
            </MenuItem>
          </MenuPopup>
        </Menu>
      }
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
    />
  );
}
