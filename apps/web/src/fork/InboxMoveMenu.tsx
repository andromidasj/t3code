import { useGT } from "gt-react";
import { AlarmClockIcon, ArchiveIcon, ArchiveRestoreIcon, SunIcon } from "lucide-react";

import { MenuItem, MenuSub, MenuSubPopup, MenuSubTrigger } from "~/components/ui/menu";

import type { InboxMove } from "./inboxMoves.logic";
import { resolveInboxSnooze, type InboxSnoozeChoice } from "./inboxMoves";

/** Where an ask is listed, which decides how it can move: Parked keeps its not-ready asks apart. */
export type InboxMovePlace = "needs" | "inflight" | "snoozed" | "parked" | "notReady";

/**
 * Snooze ▸, Park and their ways back, for an ask's ⋯ menu and its card: a snoozed ask offers
 * Wake now and Change time ▸, a parked one Unpark.
 */
export function InboxMoveMenuItems(props: {
  readonly place: InboxMovePlace;
  readonly onMove: (move: InboxMove) => void;
}) {
  const gt = useGT();
  const { place, onMove } = props;
  const snoozeTo = (choice: InboxSnoozeChoice) =>
    void resolveInboxSnooze(choice, gt`Choose when this ask comes back to your Inbox.`).then(
      (until) => {
        if (until !== null) onMove({ kind: "snooze", until });
      },
    );
  const times = (label: string) => (
    <MenuSub>
      <MenuSubTrigger>
        <AlarmClockIcon />
        {label}
      </MenuSubTrigger>
      <MenuSubPopup>
        <MenuItem onClick={() => snoozeTo("laterToday")}>
          {gt({ context: "snooze an ask for three hours" })`Later today`}
        </MenuItem>
        <MenuItem onClick={() => snoozeTo("tomorrow")}>{gt`Tomorrow 9 AM`}</MenuItem>
        <MenuItem onClick={() => snoozeTo("monday")}>{gt`Monday 9 AM`}</MenuItem>
        <MenuItem onClick={() => snoozeTo("pick")}>{gt`Pick a date…`}</MenuItem>
      </MenuSubPopup>
    </MenuSub>
  );
  const park = (
    <MenuItem onClick={() => onMove({ kind: "park" })}>
      <ArchiveIcon />
      {gt({ context: "set an inbox ask aside until unparked" })`Park`}
    </MenuItem>
  );
  if (place === "snoozed") {
    return (
      <>
        <MenuItem onClick={() => onMove({ kind: "unpark" })}>
          <SunIcon />
          {gt`Wake now`}
        </MenuItem>
        {times(gt`Change time`)}
        {park}
      </>
    );
  }
  if (place === "parked") {
    return (
      <>
        <MenuItem onClick={() => onMove({ kind: "unpark" })}>
          <ArchiveRestoreIcon />
          {gt`Unpark`}
        </MenuItem>
        {times(gt({ context: "verb, opens a menu of times" })`Snooze`)}
      </>
    );
  }
  return (
    <>
      {times(gt({ context: "verb, opens a menu of times" })`Snooze`)}
      {park}
    </>
  );
}
