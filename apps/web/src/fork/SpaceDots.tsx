import { useGT } from "gt-react";
import { memo, useState } from "react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn, isMacPlatform } from "~/lib/utils";

import type { ForkSidebarSpaces, ForkSpacesView } from "./useSidebarSpaces";
import { useWorkflowWaits } from "./useSpaceWorkflows";

const FLASH_MS = 1100;

/** The Spaces where a thread or a workflow run needs the user. */
function useSpacesWaiting({ resolved, stats }: ForkSpacesView): ReadonlySet<string> {
  const workflows = useWorkflowWaits();
  return new Set(
    resolved.spaces
      .map((space) => space.id)
      .filter(
        (id) => (stats.get(id)?.needsCount ?? 0) > 0 || (workflows.bySpace.get(id)?.count ?? 0) > 0,
      ),
  );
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
  const { view } = spaces;
  const { resolved } = view;
  const waiting = useSpacesWaiting(view);
  // Where the sidebar rests: a swipe under way hasn't switched yet.
  const shownId = spaces.restingId ?? view.shownSpace.id;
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
  if (resolved.spaces.length < 2) return null;
  const shownSpace = resolved.spaces.find((space) => space.id === shownId) ?? view.shownSpace;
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
              // The shown Space's own list says it.
              asks={space.id !== shownSpace.id && waiting.has(space.id)}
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
