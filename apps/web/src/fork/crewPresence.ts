import { create } from "zustand";

import { worstState, type Crew, type WorkState } from "./workstreams.logic";

/**
 * How each open thread's crew stands, for its chat view to offer the Crew tab by. CrewPresence
 * writes it, so the chat view renders when this changes and not with every thread the app holds.
 */
const useCrewPresenceStore = create<{ readonly byThread: Readonly<Record<string, WorkState>> }>(
  () => ({ byThread: {} }),
);

export function publishCrew(threadKey: string, { crew, putAway }: Crew): void {
  const { byThread } = useCrewPresenceStore.getState();
  const state =
    crew.length + putAway.length === 0 ? undefined : worstState(crew.map((member) => member.state));
  if (byThread[threadKey] === state) return;
  const { [threadKey]: _, ...rest } = byThread;
  useCrewPresenceStore.setState({
    byThread: state === undefined ? rest : { ...rest, [threadKey]: state },
  });
}

/** The dot the Crew tab wears for it. */
export const CREW_TAB_STATUS: Readonly<
  Record<WorkState, "approval" | "running" | "failed" | null>
> = {
  needs: "approval",
  failed: "failed",
  working: "running",
  waiting: null,
  done: null,
};

/** The most pressing state in the thread's crew; null for a thread with none. */
export const useCrewPresence = (threadKey: string | null): WorkState | null =>
  useCrewPresenceStore((state) =>
    threadKey === null ? null : (state.byThread[threadKey] ?? null),
  );
