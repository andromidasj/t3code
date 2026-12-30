import { useGT } from "gt-react";
import { AlarmClockIcon, SunIcon } from "lucide-react";

import {
  MenuItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "~/components/ui/menu";

import { isAsleep, type InboxMovePlace } from "./inbox.logic";
import type { InboxSnoozeChoice } from "./inboxMoves";
import type { InboxMoveChoice } from "./useInbox";

/**
 * Wake now on a snoozed ask, then its times: right in the menu when they're all it holds, else under
 * Snooze ▸ (Change time ▸ when snoozed) so they don't crowd its other items.
 */
export function InboxMoveMenuItems(props: {
  readonly place: InboxMovePlace;
  readonly onMove: (move: InboxMoveChoice) => void;
  readonly submenu: boolean;
}) {
  const gt = useGT();
  const { place, onMove } = props;
  const wakeNow = isAsleep(place) ? (
    <MenuItem data-acts onClick={() => onMove({ kind: "unpark" })}>
      <SunIcon />
      {gt`Wake now`}
    </MenuItem>
  ) : null;
  if (!props.submenu) {
    return (
      <>
        {wakeNow}
        {wakeNow === null ? null : <MenuSeparator />}
        <InboxSnoozeTimes place={place} onMove={onMove} />
      </>
    );
  }
  return (
    <>
      {wakeNow}
      <MenuSub>
        <MenuSubTrigger>
          <AlarmClockIcon />
          {place === "snoozed"
            ? gt`Change time`
            : gt({ context: "verb, opens a menu of times" })`Snooze`}
        </MenuSubTrigger>
        <MenuSubPopup>
          <InboxSnoozeTimes place={place} onMove={onMove} />
        </MenuSubPopup>
      </MenuSub>
    </>
  );
}

/** The snooze times, then No wake time, unless the ask already has none. */
export function InboxSnoozeTimes(props: {
  readonly place: InboxMovePlace;
  readonly onMove: (move: InboxMoveChoice) => void;
}) {
  const gt = useGT();
  const { place, onMove } = props;
  const snoozeTo = (time: InboxSnoozeChoice) => onMove({ kind: "snooze", time });
  return (
    <>
      <MenuItem data-acts onClick={() => snoozeTo("laterToday")}>
        {gt({ context: "snooze an ask for three hours" })`Later today`}
      </MenuItem>
      <MenuItem data-acts onClick={() => snoozeTo("tomorrow")}>{gt`Tomorrow 9 AM`}</MenuItem>
      <MenuItem data-acts onClick={() => snoozeTo("monday")}>{gt`Monday 9 AM`}</MenuItem>
      <MenuItem data-acts onClick={() => snoozeTo("pick")}>{gt`Pick a date…`}</MenuItem>
      {place === "noWakeTime" ? null : (
        <>
          <MenuSeparator />
          <MenuItem data-acts onClick={() => onMove({ kind: "park" })}>
            {gt({ context: "snooze an ask until woken by hand" })`No wake time`}
          </MenuItem>
        </>
      )}
    </>
  );
}
