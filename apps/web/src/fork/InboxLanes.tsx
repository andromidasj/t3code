import { useGT } from "gt-react";
import { BotIcon, EllipsisIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { MenuItem } from "~/components/ui/menu";

import type { InboxLaneEntry, InboxLanes, InboxLaneStatus } from "./inbox.logic";
import {
  InboxGroup,
  InboxListRow,
  InboxRowActions,
  InboxRowLines,
  InboxRowMenu,
  InboxRowStatus,
} from "./InboxListRow";
import { inboxThreadTitle } from "./InboxSidebar";
import { LIST_ITEMS_SHOWN } from "./inboxRuns.logic";
import { RUNNING_TEXT_CLASS } from "./runningLook";
import { applyThreadPlacement } from "./threadPlacementMenu";

interface LaneListProps {
  /** The name of the machine a lane runs on. */
  readonly machineOf: (environmentId: string) => string;
  readonly onOpen: (entry: InboxLaneEntry) => void;
  /** Under a search, every match lists. */
  readonly searching: boolean;
  /** How many of the list's rows come before these. */
  readonly from: number;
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
        lanes={lanes.working}
      />
      <LaneGroup
        {...list}
        label={gt({
          context: "Running group of the bot threads that finished and aren't settled",
        })`Finished, with the bot`}
        from={list.from + lanes.working.length}
        lanes={lanes.finished}
      />
    </>
  );
}

function LaneGroup(
  props: LaneListProps & {
    readonly label: string;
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
        count={lanes.length}
        rows={shown.map((entry, index) => (
          <LaneRow
            key={entry.key}
            index={props.from + index}
            entry={entry}
            machine={props.machineOf(entry.thread.environmentId)}
            onOpen={() => props.onOpen(entry)}
          />
        ))}
      />
      {folds ? (
        <span className="pl-2">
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

function LaneRow(props: {
  readonly entry: InboxLaneEntry;
  readonly index: number;
  readonly machine: string;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { status, thread } = props.entry;
  const labels: Readonly<Record<InboxLaneStatus, string>> = {
    working: gt({ context: "thread status" })`Working`,
    waiting: gt({ context: "a bot's thread that has a question for the user" })`Waiting on you`,
    failed: gt({ context: "thread status" })`Failed`,
    finished: gt({ context: "a bot's thread whose work is over" })`Finished`,
    snoozed: gt({ context: "thread status" })`Snoozed`,
  };
  const title = inboxThreadTitle(thread.title, gt);
  return (
    <InboxListRow
      entryKey={props.entry.key}
      title={title}
      index={props.index}
      onOpen={props.onOpen}
      aside={
        <InboxRowActions
          menu={
            <InboxRowMenu more icon={EllipsisIcon} label={gt`More for ${{ ask: title }}`}>
              <MenuItem onClick={() => applyThreadPlacement(thread)}>
                {gt`Move to main sidebar`}
              </MenuItem>
            </InboxRowMenu>
          }
        />
      }
    >
      <InboxRowLines
        glyph={BotIcon}
        title={title}
        source={props.machine}
        sourceColor={null}
        summary=""
        status={
          <InboxRowStatus waiting={status === "waiting"}>
            {status === "working" ? (
              <span className={RUNNING_TEXT_CLASS}>{labels[status]}</span>
            ) : status === "failed" ? (
              <span className="font-medium text-foreground">{labels[status]}</span>
            ) : (
              labels[status]
            )}
          </InboxRowStatus>
        }
        at={props.entry.at}
      />
    </InboxListRow>
  );
}
