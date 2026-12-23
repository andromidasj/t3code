import { T, useGT } from "gt-react";
import type { CSSProperties } from "react";

import { Badge } from "~/components/ui/badge";
import { cn } from "~/lib/utils";

import type { BoardDesk, BoardDomain, BoardItem } from "./boardData";

export function DeskBadge(props: {
  desk: Pick<BoardDesk, "name">;
  color: string | undefined;
  className?: string;
}) {
  return (
    <Badge
      size="sm"
      variant="label"
      className={cn("shrink-0", props.className)}
      style={{ "--label": props.color ?? "#8b8b93" } as CSSProperties}
    >
      {props.desk.name}
    </Badge>
  );
}

export function DomainBadge(props: { domain: BoardDomain; className?: string }) {
  return (
    <Badge
      size="sm"
      variant="label"
      className={cn("shrink-0", props.className)}
      style={{ "--label": props.domain.color } as CSSProperties}
    >
      <span
        aria-hidden
        className="size-1.5 rounded-full"
        style={{ background: props.domain.color }}
      />
      {props.domain.label}
    </Badge>
  );
}

export function LabelBadge({ label }: { label: string }) {
  return (
    <Badge size="sm" variant="outline" className="shrink-0">
      <span className="font-mono">#{label}</span>
    </Badge>
  );
}

export function ItemTypeBadge({ type }: { type: string }) {
  const label =
    type === "send" ? (
      <T context="board item type">Send</T>
    ) : type === "decide" ? (
      <T context="board item type">Decide</T>
    ) : type === "do" ? (
      <T context="board item type">Do</T>
    ) : (
      type
    );
  if (type === "") return null;
  return (
    <Badge size="sm" variant="outline" className="shrink-0">
      {label}
    </Badge>
  );
}

export function boardStartLabel(startsAt: string, gt: ReturnType<typeof useGT>): string {
  const time = new Date(startsAt).toLocaleString([], {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  return gt({ context: "board item that waits until a start time" })`From ${{ time }}`;
}

export function WhenBadge({
  when,
  startsAt = null,
}: {
  when: BoardItem["when"];
  startsAt?: BoardItem["startsAt"];
}) {
  const gt = useGT();
  // boardData reads an item as "anytime" only while its start time is ahead.
  if (when === "anytime" && startsAt !== null) {
    return (
      <Badge size="sm" variant="secondary" className="shrink-0">
        {boardStartLabel(startsAt, gt)}
      </Badge>
    );
  }
  switch (when) {
    case "now":
      return (
        <Badge size="sm" variant="warning" className="shrink-0">
          <T context="board item priority">Do now</T>
        </Badge>
      );
    case "anytime":
      return (
        <Badge size="sm" variant="secondary" className="shrink-0">
          <T context="board item priority">Anytime</T>
        </Badge>
      );
    case "later":
      return (
        <Badge size="sm" variant="secondary" className="shrink-0">
          <T context="board item timing">Later</T>
        </Badge>
      );
    default:
      return null;
  }
}

export function NotReadyBadge() {
  return (
    <Badge size="sm" variant="warning" className="shrink-0">
      <T context="board item that has nothing for the user to do yet">Not ready</T>
    </Badge>
  );
}
