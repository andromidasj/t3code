import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useQuietThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { useUiStateStore } from "~/uiStateStore";

import { plainBoardText } from "./board.logic";
import type { InboxItemEntry, InboxModel, InboxRequestEntry } from "./inbox.logic";
import { sharedResult } from "./sharedResult";
import { sidebarThreadKey } from "./sidebarHierarchy";
import { isForkListedLineage } from "./sidebarLineage";
import type { SpaceScope } from "./spacesView.logic";
import { scopedLinkRef } from "./useInbox";
import { useLanesBeingPlaced, useThreadOwnership } from "./workstreamOwnership";
import { listedAbove, type ThreadOwnership } from "./workstreamOwners.logic";
import {
  buildWorkstreams,
  crewUnder,
  NO_CREW,
  ownedByOwner,
  type Crew,
  type WorkRules,
  type WorkstreamsModel,
} from "./workstreams.logic";
import { useWorkstreamsMode } from "./workstreamsMode";

type Threads = ReadonlyArray<EnvironmentThreadShell>;
const NO_THREADS: Threads = [];
const NO_ASKS: ReadonlyArray<InboxItemEntry> = [];
const NO_REQUESTS: ReadonlyArray<InboxRequestEntry> = [];

/** An ask in words, as the overview lists and searches it. */
export const askText = (ask: InboxItemEntry) => plainBoardText(ask.row.item.ask);

/** The thread an ask is about: its own, unless that is only the thread its desk talks in. */
function askThreadKey(ask: InboxItemEntry): string | null {
  const { item, desk } = ask.row;
  const own = scopedLinkRef(item.thread);
  if (own === null) return null;
  const key = scopedThreadKey(own);
  const desks = scopedLinkRef(desk.thread);
  return desks !== null && scopedThreadKey(desks) === key ? null : key;
}

const sharedRules = sharedResult(
  (
    now: string,
    localLastVisitedAt: Readonly<Record<string, string>>,
    connected: ReadonlyArray<string>,
  ): WorkRules => ({ now, localLastVisitedAt, connected: new Set(connected) }),
);

const sharedWorkstreams = sharedResult(
  (
    threads: Threads,
    ownership: ReadonlyMap<string, ThreadOwnership>,
    rules: WorkRules,
    space: SpaceScope | null,
    asks: ReadonlyArray<InboxItemEntry>,
    requests: ReadonlyArray<InboxRequestEntry>,
    placing: ReadonlySet<string>,
  ): WorkstreamsModel =>
    buildWorkstreams({
      threads,
      ownership,
      rules,
      inSpace: (key) => space === null || space.threadKeys.has(key),
      asks,
      waiting: requests.map((entry) => entry.thread),
      askThreadKey,
      placing,
    }),
);

/** How each thread's state is read now (workThread). */
export function useWorkRules(): WorkRules {
  const now = `${useNowMinute()}:00.000Z`;
  const localLastVisitedAt = useUiStateStore((store) => store.threadLastVisitedAtById);
  return sharedRules(now, localLastVisitedAt, useConnectedEnvironmentIds());
}

/** The Space's efforts over its whole Inbox; null while Workstreams or `inbox` is off. */
export function useWorkstreamsOf(
  inbox: InboxModel | null,
  space: SpaceScope | null,
): WorkstreamsModel | null {
  const on = useWorkstreamsMode() && inbox !== null;
  const loaded: Threads = useQuietThreadShells();
  const threads = on ? loaded : NO_THREADS;
  const ownership = useThreadOwnership(threads);
  const placing = useLanesBeingPlaced(threads);
  const rules = useWorkRules();
  return on
    ? sharedWorkstreams(
        threads,
        ownership,
        rules,
        space,
        inbox?.needs ?? NO_ASKS,
        inbox?.requests ?? NO_REQUESTS,
        placing,
      )
    : null;
}

const sharedOwned = sharedResult(
  (threads: Threads, ownership: ReadonlyMap<string, ThreadOwnership>) =>
    ownedByOwner(threads, ownership),
);
const sharedCrew = sharedResult(
  (key: string, owned: ReadonlyMap<string, Threads>, rules: WorkRules): Crew =>
    crewUnder(key, owned, rules),
);

/** Everything under one thread, on any machine and in any Space; none while Workstreams is off. */
export function useCrew(threadKey: string | null): Crew {
  const on = useWorkstreamsMode() && threadKey !== null;
  const loaded: Threads = useQuietThreadShells();
  const threads = on ? loaded : NO_THREADS;
  const owned = sharedOwned(threads, useThreadOwnership(threads));
  const rules = useWorkRules();
  return on ? sharedCrew(threadKey, owned, rules) : NO_CREW;
}

const sharedAbove = sharedResult(
  (
    key: string,
    threads: Threads,
    ownership: ReadonlyMap<string, ThreadOwnership>,
  ): EnvironmentThreadShell | null => {
    const byKey = new Map(threads.map((thread) => [sidebarThreadKey(thread), thread]));
    const above = listedAbove(key, ownership, (owner) => {
      const thread = byKey.get(owner);
      return thread !== undefined && isForkListedLineage(thread);
    });
    return above === null ? null : (byKey.get(above) ?? null);
  },
);

/** The thread this one works for; null for none, and while Workstreams is off. */
export function useThreadAbove(threadKey: string): EnvironmentThreadShell | null {
  const on = useWorkstreamsMode();
  const loaded: Threads = useQuietThreadShells();
  const threads = on ? loaded : NO_THREADS;
  return sharedAbove(threadKey, threads, useThreadOwnership(threads));
}
