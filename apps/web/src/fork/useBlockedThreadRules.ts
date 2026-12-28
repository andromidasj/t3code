import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useShallow } from "zustand/react/shallow";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useUiStateStore } from "~/uiStateStore";

import type { BlockedThreadRules } from "./blockedThread.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";

/** The same rules read once, for a click. */
export const readBlockedThreadRules = (): BlockedThreadRules => ({
  now: new Date().toISOString(),
  localLastVisitedAt: useUiStateStore.getState().threadLastVisitedAtById,
});

/**
 * What isBlockedUnseen reads besides the threads. It follows only the visits that can change its
 * answer for `threads`: the open thread's moves while it streams.
 */
export function useBlockedThreadRules(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): BlockedThreadRules {
  const localLastVisitedAt = useUiStateStore(
    useShallow((store) =>
      Object.fromEntries(
        threads.flatMap((thread) => {
          if (thread.source.latestRunPermissionDenied !== true) return [];
          if (thread.lastVisitedAt !== undefined) return [];
          const key = sidebarThreadKey(thread);
          const at = store.threadLastVisitedAtById[key];
          return at === undefined ? [] : [[key, at] as const];
        }),
      ),
    ),
  );
  return { now: `${useNowMinute()}:00.000Z`, localLastVisitedAt };
}
