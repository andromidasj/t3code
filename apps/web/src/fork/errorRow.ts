import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import {
  CHATGPT_USAGE_LIMIT_CODE,
  CHATGPT_WORKSPACE_USAGE_LIMIT_CODE,
} from "@t3tools/shared/usageLimits";
import { createContext, useEffect, useState } from "react";
import { create } from "zustand";

/** The error rows the chat has mounted, by turn item. */
const useErrorRows = create<Readonly<Record<string, HTMLElement>>>(() => ({}));

/** Ref of an error row, for useErrorOutOfView. */
export const watchErrorRow = (id: string) => (row: HTMLElement | null) => {
  if (row === null) return;
  useErrorRows.setState({ [id]: row });
  return () => {
    const { [id]: mounted, ...rest } = useErrorRows.getState();
    if (mounted === row) useErrorRows.setState(rest, true);
  };
};

/**
 * The chat's row for the thread's error, by the row's own id in the error's source
 * (`threadErrorSource`), so an older error's row never stands in for a new error.
 */
export function errorRowId(
  items: ReadonlyArray<Pick<ThreadStructureVisibleTurnItem, "item">>,
  source: string | null,
): string | null {
  if (source === null) return null;
  const row = items.findLast(
    ({ item }) =>
      item.type === "error" && item.status === "failed" && source.startsWith(`${item.id}@`),
  );
  return row?.item.id ?? null;
}

/** The error rows whose words the message above them has, one id per line. */
export const RepeatedErrorsContext = createContext("");

/**
 * Claude ends a failed turn with a message of the error's own words. Only a run's last message
 * counts, since a finished turn folds the others away.
 */
export function repeatedErrorIds(
  items: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>,
): string {
  return items
    .flatMap(({ item }, index) => {
      if (item.type !== "error" || item.status !== "failed") return [];
      const above = items[index - 1]?.item;
      return above?.type === "assistant_message" &&
        above.runId === item.runId &&
        above.text.trim() === item.failure.message.trim() &&
        !items
          .slice(index + 1)
          .some(
            (later) => later.item.type === "assistant_message" && later.item.runId === item.runId,
          )
        ? [item.id]
        : [];
    })
    .join("\n");
}

/** The errors whose notice offers a button the chat's row has not. */
export const errorHasOwnAction = (code: string | null) =>
  code === CHATGPT_USAGE_LIMIT_CODE || code === CHATGPT_WORKSPACE_USAGE_LIMIT_CODE;

const OUT_OF_VIEW_MS = 400;

/**
 * Whether the error's row can't tell the user: there is none, or it has been off screen a moment.
 * The message box floats over the chat, so its height in `coveredBelow` counts as off screen.
 */
export function useErrorOutOfView(rowId: string | null, coveredBelow: number): boolean {
  const row = useErrorRows((rows) => (rowId === null ? undefined : rows[rowId]));
  const [unseen, setUnseen] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- watches whether the row is on screen; the timer lets one just mounting, or passing by in a scroll, report itself first
  useEffect(() => {
    if (rowId === null) return;
    let timer = window.setTimeout(() => setUnseen(rowId), OUT_OF_VIEW_MS);
    if (row === undefined) return () => window.clearTimeout(timer);
    const observer = new IntersectionObserver(
      (entries) => {
        window.clearTimeout(timer);
        if (entries.at(-1)?.isIntersecting) setUnseen(null);
        else timer = window.setTimeout(() => setUnseen(rowId), OUT_OF_VIEW_MS);
      },
      {
        root: row.closest(".messages-timeline-scroll"),
        rootMargin: `0px 0px -${coveredBelow}px 0px`,
      },
    );
    observer.observe(row);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [rowId, row, coveredBelow]);
  return rowId === null || unseen === rowId;
}
