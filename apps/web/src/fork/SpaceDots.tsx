import { useGT } from "gt-react";
import { memo, useState } from "react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn, isMacPlatform } from "~/lib/utils";
import { useProjects } from "~/state/entities";

import { boardForSpace } from "./board.logic";
import { useAnsweredBoardData } from "./boardSentAnswers";
import { buildInbox } from "./inbox.logic";
import { useInboxMoveRecords } from "./inboxMoves";
import { useInboxMode } from "./inboxView";
import { spaceProjectKeys } from "./spacesView.logic";
import type { ForkSidebarSpaces, ForkSpacesView } from "./useSidebarSpaces";
import { useWorkflowWaits } from "./useSpaceWorkflows";

const FLASH_MS = 1100;
const NO_VISITS: Readonly<Record<string, string>> = {};

/**
 * Each Space's asks waiting on the user: threads waiting on them there and, in Inbox mode, the
 * asks its Inbox lists under Needs you before any picks, this Mac's moves and the clock included.
 * Once some Space's threads are its inbox, workflow runs that wait on them count too.
 */
function useSpacesWaiting(view: ForkSpacesView | null): ReadonlySet<string> {
  const inboxMode = useInboxMode();
  const board = useAnsweredBoardData(inboxMode && view !== null);
  const projects = useProjects();
  const moves = useInboxMoveRecords();
  const workflows = useWorkflowWaits();
  const now = `${useNowMinute()}:00.000Z`;
  const waiting = new Set<string>();
  if (view === null) return waiting;
  const { resolved, stats, projects: spaceProjects } = view;
  for (const space of resolved.spaces) {
    if (
      (stats.get(space.id)?.needsCount ?? 0) > 0 ||
      (workflows.bySpace.get(space.id)?.count ?? 0) > 0
    ) {
      waiting.add(space.id);
      continue;
    }
    if (!inboxMode || space.threadsInbox === true) continue;
    const scope = {
      projectKeys: spaceProjectKeys(spaceProjects, space.id),
      isDefault: space.id === resolved.defaultSpace.id,
    };
    const inbox = buildInbox({
      data: boardForSpace(board.data, projects, scope),
      reads: board,
      sent: board.sent,
      moves: moves.shown,
      threads: [],
      rules: { now, localLastVisitedAt: NO_VISITS },
    });
    if (inbox.needs.length > 0) waiting.add(space.id);
  }
  return waiting;
}

/**
 * The Spaces as a row of dots at the bottom of the sidebar, above its footer: the shown one
 * filled, an amber mini-dot on each with asks waiting, and the shown Space's name flashing briefly
 * as it changes. A lone Space has nothing to switch to, so the dots stay away; its header's •••
 * edits, orders, adds and deletes Spaces.
 */
export function SpaceDots(props: { readonly spaces: ForkSidebarSpaces }) {
  const gt = useGT();
  const { spaces } = props;
  const view = spaces.view;
  // A lone Space shows no dots, so it reads no Board for them.
  const dotsView = view !== null && view.resolved.spaces.length > 1 ? view : null;
  const waiting = useSpacesWaiting(dotsView);
  // Where the sidebar rests: a swipe under way hasn't switched yet.
  const shownId = spaces.restingId ?? view?.shownSpace.id ?? null;
  // The Space last shown, so a change (from anywhere: dots, keys, swipe, a route) flashes its name.
  const [seenId, setSeenId] = useState(shownId);
  const [flashId, setFlashId] = useState<string | null>(null);
  if (seenId !== shownId) {
    setSeenId(shownId);
    setFlashId(shownId);
  }
  const playFlash = useStableCallback((node: HTMLSpanElement | null) => {
    if (node === null) return;
    const rise = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "none"
      : "translateY(2px)";
    const animation = node.animate(
      [
        { opacity: 0, transform: rise },
        { opacity: 1, transform: "none", offset: 0.15 },
        { opacity: 1, transform: "none", offset: 0.75 },
        { opacity: 0, transform: "none" },
      ],
      { duration: FLASH_MS, easing: "ease-out", fill: "forwards" },
    );
    animation.onfinish = () => setFlashId(null);
    return () => animation.cancel();
  });
  const switchTo = useStableCallback((id: string) => spaces.switchTo(id));
  if (dotsView === null) return null;
  const { resolved } = dotsView;
  const shownSpace = resolved.spaces.find((space) => space.id === shownId) ?? dotsView.shownSpace;
  const showShortcuts = isMacPlatform(navigator.platform);
  return (
    <div
      data-testid="space-dots"
      className="relative flex h-7 shrink-0 items-center justify-center px-2"
    >
      {flashId === shownSpace.id ? (
        <span
          key={flashId}
          ref={playFlash}
          role="status"
          data-testid="space-dots-name"
          className="pointer-events-none absolute bottom-full left-1/2 max-w-[80%] -translate-x-1/2 truncate rounded-md border border-sidebar-border bg-sidebar px-2 py-0.5 font-medium text-sidebar-foreground text-xs opacity-0 shadow-xs"
        >
          {shownSpace.name}
        </span>
      ) : null}
      <nav aria-label={gt`Spaces`} className="flex min-w-0 flex-wrap items-center justify-center">
        {resolved.spaces.map((space, index) => {
          return (
            <SpaceDot
              key={space.id}
              id={space.id}
              name={space.name}
              on={space.id === shownSpace.id}
              // The shown Space's own list says it, where that is the inbox.
              asks={
                waiting.has(space.id) &&
                !(space.id === shownSpace.id && space.threadsInbox === true)
              }
              shortcutDigit={showShortcuts && index < 9 ? index + 1 : null}
              onSwitch={switchTo}
            />
          );
        })}
      </nav>
    </div>
  );
}

/** Memoized, since the sidebar passes new Spaces on every thread change and a dot shows little of them. */
const SpaceDot = memo(function SpaceDot(props: {
  readonly id: string;
  readonly name: string;
  readonly on: boolean;
  readonly asks: boolean;
  /** The Ctrl+digit that shows this Space, where there is one. */
  readonly shortcutDigit: number | null;
  readonly onSwitch: (id: string) => void;
}) {
  const gt = useGT();
  const { asks } = props;
  const label = asks ? gt`${{ space: props.name }}, asks waiting` : props.name;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            aria-current={props.on ? "true" : undefined}
            data-testid={`space-dot-${props.id}`}
            data-dot={asks ? "needs" : undefined}
            onClick={() => props.onSwitch(props.id)}
            className="group/dot relative flex size-6 cursor-pointer items-center justify-center rounded-md outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        <span
          aria-hidden
          className={cn(
            "size-1.5 rounded-full transition-colors duration-200 motion-reduce:transition-none",
            props.on
              ? "bg-sidebar-foreground"
              : "bg-sidebar-muted-foreground/35 group-hover/dot:bg-sidebar-muted-foreground",
          )}
        />
        {asks ? (
          <span
            aria-hidden
            data-testid="space-dot-asks"
            className="absolute top-1 right-1 size-1.5 rounded-full bg-warning ring-2 ring-sidebar"
          />
        ) : null}
      </TooltipTrigger>
      <TooltipPopup side="top">
        {props.shortcutDigit === null
          ? label
          : gt`${{ space: label }} (⌃${{ number: props.shortcutDigit }})`}
      </TooltipPopup>
    </Tooltip>
  );
});
