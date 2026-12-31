import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { resolveThreadLastVisitedAt } from "~/components/Sidebar.logic";

import { isLiveThread } from "./liveThreads.logic";
import { isInboxLane, sidebarThreadKey } from "./sidebarHierarchy";
import { isForkListedLineage } from "./sidebarLineage";
import type { OpenAsksByThread } from "./threadAskCache";
import type { ThreadAsk } from "./threadAsks.logic";
import { threadNeed, type ThreadNeedKind } from "./threadsInbox.logic";

/** Most urgent first: the badge takes the color of the first kind with any threads. */
const KINDS = ["approval", "input", "request", "failed", "done"] as const;
export type SidebarAttentionKind = (typeof KINDS)[number];
export type SidebarAttention = Readonly<Record<SidebarAttentionKind, number>>;

export function sidebarAttentionTotal(attention: SidebarAttention) {
  return KINDS.reduce((sum, kind) => sum + attention[kind], 0);
}

export function sidebarAttentionKind(attention: SidebarAttention) {
  return KINDS.find((kind) => attention[kind] > 0) ?? null;
}

const KIND_OF_NEED: Readonly<Record<ThreadNeedKind, SidebarAttentionKind>> = {
  approval: "approval",
  input: "input",
  ask: "input",
  failed: "failed",
  reply: "done",
};
const NO_ASKS: readonly ThreadAsk[] = [];

/**
 * What a closed sidebar hides: the threads its Spaces say need the user (threadNeed), and those
 * where a guest waits. A side chat counts only for its own request, which its parent's row shows.
 * The open thread never counts.
 */
export function countSidebarAttention(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly openThreadKey: string | null;
  readonly now: string;
  readonly localLastVisitedAt: Readonly<Record<string, string>>;
  readonly asks: OpenAsksByThread;
  /** Bots' threads that count as the user's own (threadsReadByUser). */
  readonly readByUser: ReadonlySet<string>;
}): SidebarAttention {
  const counts = { approval: 0, input: 0, request: 0, failed: 0, done: 0 };
  for (const thread of input.threads) {
    const key = sidebarThreadKey(thread);
    if (key === input.openThreadKey) continue;
    const sideChat = thread.lineage.sideChat === true;
    const kind = threadNeed({
      thread,
      asks: (sideChat ? undefined : input.asks.get(key)) ?? NO_ASKS,
      lastVisitedAt: resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        input.localLastVisitedAt[key],
      ),
      lane: sideChat || !isForkListedLineage(thread) || isInboxLane(thread, input.readByUser),
      readByUser: input.readByUser.has(key),
      now: input.now,
    })?.kind;
    const need = kind === undefined ? null : KIND_OF_NEED[kind];
    const guest =
      !sideChat && (thread.pendingGuestMessageCount ?? 0) > 0 && isLiveThread(thread, input.now);
    if (guest && need !== "approval" && need !== "input") counts.request += 1;
    else if (need !== null) counts[need] += 1;
  }
  return counts;
}
