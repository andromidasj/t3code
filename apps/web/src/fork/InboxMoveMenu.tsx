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
 * Snooze ▸ (its times, then No wake time), for an ask's ⋯ menu and its card; a snoozed ask offers
 * Wake now first, and its times as Change time ▸.
 */
export function InboxMoveMenuItems(props: {
  readonly place: InboxMovePlace;
  readonly onMove: (move: InboxMoveChoice) => void;
  /** The times right in the menu (a row's Snooze button), not under Snooze ▸. */
  readonly flat?: boolean;
}) {
  const gt = useGT();
  const { place, onMove } = props;
  return (
    <>
      {isAsleep(place) ? (
        <MenuItem onClick={() => onMove({ kind: "unpark" })}>
          <SunIcon />
          {gt`Wake now`}
        </MenuItem>
      ) : null}
      {props.flat ? (
        <>
          {isAsleep(place) ? <MenuSeparator /> : null}
          <InboxSnoozeTimes place={place} onMove={onMove} />
        </>
      ) : (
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
      )}
    </>
  );
}

function InboxSnoozeTimes(props: {
  readonly place: InboxMovePlace;
  readonly onMove: (move: InboxMoveChoice) => void;
}) {
  const gt = useGT();
  const { place, onMove } = props;
  const snoozeTo = (time: InboxSnoozeChoice) => onMove({ kind: "snooze", time });
  return (
    <>
      <MenuItem onClick={() => snoozeTo("laterToday")}>
        {gt({ context: "snooze an ask for three hours" })`Later today`}
      </MenuItem>
      <MenuItem onClick={() => snoozeTo("tomorrow")}>{gt`Tomorrow 9 AM`}</MenuItem>
      <MenuItem onClick={() => snoozeTo("monday")}>{gt`Monday 9 AM`}</MenuItem>
      <MenuItem onClick={() => snoozeTo("pick")}>{gt`Pick a date…`}</MenuItem>
      {place === "noWakeTime" ? null : (
        <>
          <MenuSeparator />
          <MenuItem onClick={() => onMove({ kind: "park" })}>
            {gt({ context: "snooze an ask until woken by hand" })`No wake time`}
          </MenuItem>
        </>
      )}
    </>
  );
}
