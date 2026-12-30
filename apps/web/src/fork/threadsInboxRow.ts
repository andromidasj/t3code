import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import type { useGT } from "gt-react";

import type { ThreadNeed } from "./threadsInbox.logic";

/**
 * The state a row shows over its own: its open asks, a failed run that reading doesn't clear, or
 * its work outside it.
 */
export type ForkRowNeed = number | "failed" | "waits" | null;

export const forkRowNeed = (need: ThreadNeed | undefined, waits: boolean): ForkRowNeed =>
  need === undefined
    ? waits
      ? "waits"
      : null
    : need.kind === "failed"
      ? "failed"
      : need.kind === "ask"
        ? need.asks
        : null;

export function forkNeedStatus(need: ForkRowNeed, gt: ReturnType<typeof useGT>) {
  if (need === null) return null;
  if (need === "waits") {
    return {
      status: "waiting" as ThreadListStatus,
      topStatus: {
        label: gt({ context: "thread status" })`Waiting`,
        icon: "waiting" as const,
        className: "text-muted-foreground",
      },
    };
  }
  return need === "failed"
    ? {
        status: "failed" as ThreadListStatus,
        topStatus: {
          label: gt({ context: "thread status" })`Failed`,
          icon: "failed" as const,
          className: "text-destructive-foreground",
        },
      }
    : {
        status: "input" as ThreadListStatus,
        topStatus: {
          label:
            need === 1
              ? gt({ context: "thread status: one question to answer" })`Question`
              : gt({ context: "thread status" })`${{ count: need }} questions`,
          icon: "input" as const,
          className: "text-warning-foreground",
        },
      };
}
