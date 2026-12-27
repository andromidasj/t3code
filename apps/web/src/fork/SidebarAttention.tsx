// Ported from Better T3 (github.com/paolo-auletta/better-t3, MIT), with the fork's counting rules.
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useParams } from "@tanstack/react-router";
import { part, plural, useGT } from "gt-react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { useQuietThreadShells } from "~/state/entities";
import { resolveThreadRouteRef } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";

import { useForkSettings } from "./forkSettings";
import { isInboxMode } from "./inboxView";
import {
  countSidebarAttention,
  sidebarAttentionKind,
  sidebarAttentionTotal,
  type SidebarAttention,
  type SidebarAttentionKind,
} from "./sidebarAttention.logic";
import { sharedLauncherEdges, useForkLauncherSenders } from "./useLaunchedLanes";

// The sidebar row's status colors; the badge fills with them.
const KIND_CLASS: Record<SidebarAttentionKind, string> = {
  approval: "text-warning-foreground",
  input: "text-indigo-600 dark:text-indigo-300",
  request: "text-guest-foreground",
  failed: "text-error-foreground",
  done: "text-success-foreground",
};

// These subscribe to every thread: mount them only while the sidebar is closed.
function useSidebarAttention(): SidebarAttention {
  const threads = useQuietThreadShells();
  const excludedIds = useUiStateStore((store) => store.sidebarExcludedEnvironmentIds);
  const localLastVisitedAt = useUiStateStore((store) => store.threadLastVisitedAtById);
  const routeThreadKey = useParams({
    strict: false,
    select: (params) => {
      const ref = resolveThreadRouteRef(params);
      return ref === null ? null : scopedThreadKey(ref);
    },
  });
  const settings = useForkSettings();
  // Read only: the sidebar schedules lookups, and another scheduler would retry failed reads.
  const launcherEdges = sharedLauncherEdges(threads, useForkLauncherSenders());
  const nowMinute = useNowMinute();
  return countSidebarAttention({
    threads:
      excludedIds.length === 0
        ? threads
        : threads.filter((thread) => !excludedIds.includes(thread.environmentId)),
    routeThreadKey,
    now: `${nowMinute}:00.000Z`,
    localLastVisitedAt,
    placementOverrides: settings.threadPlacementOverrides,
    launcherEdges,
    inboxMode: isInboxMode(settings),
  });
}

/** "1 awaiting approval, 2 finished": what the badge counts. */
function useAttentionSummary(attention: SidebarAttention): string {
  const gt = useGT();
  const parts: string[] = [];
  if (attention.approval > 0) parts.push(gt`${{ count: attention.approval }} awaiting approval`);
  if (attention.input > 0) {
    parts.push(
      gt`${plural(
        { count: attention.input },
        {
          one: part`${{ count: attention.input }} needs your input`,
          other: part`${{ count: attention.input }} need your input`,
        },
      )}`,
    );
  }
  if (attention.request > 0) {
    parts.push(gt`${{ count: attention.request }} with a guest request`);
  }
  if (attention.failed > 0) parts.push(gt`${{ count: attention.failed }} failed`);
  if (attention.done > 0) parts.push(gt`${{ count: attention.done }} finished`);
  return parts.join(", ");
}

/**
 * The count on the closed sidebar's button, and the button's accessible name under `labelId`.
 * Nothing at zero, so the button keeps its own label.
 */
export function SidebarAttentionBadge({ label, labelId }: { label: string; labelId: string }) {
  const attention = useSidebarAttention();
  const summary = useAttentionSummary(attention);
  const kind = sidebarAttentionKind(attention);
  if (kind === null) return null;
  const total = sidebarAttentionTotal(attention);
  return (
    <>
      <span id={labelId} className="sr-only">
        {`${label}: ${summary}`}
      </span>
      <span
        aria-hidden="true"
        data-sidebar-attention={kind}
        className={cn(
          "pointer-events-none absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-current px-1 text-3xs font-semibold leading-none tabular-nums ring-2 ring-background",
          KIND_CLASS[kind],
        )}
      >
        <span className="text-background">{total > 99 ? "99+" : total}</span>
      </span>
    </>
  );
}

/** The tooltip's second line; nothing at zero. */
export function SidebarAttentionSummary() {
  const summary = useAttentionSummary(useSidebarAttention());
  return summary === "" ? null : <div>{summary}</div>;
}
