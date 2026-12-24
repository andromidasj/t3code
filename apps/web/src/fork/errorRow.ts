import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import {
  CHATGPT_USAGE_LIMIT_CODE,
  CHATGPT_WORKSPACE_USAGE_LIMIT_CODE,
} from "@t3tools/shared/usageLimits";
import { useEffect, useState } from "react";
import { create } from "zustand";

/** The error rows of the chat the user can see now, by turn item. */
const useSeenErrorRows = create<{ readonly ids: ReadonlySet<string> }>(() => ({ ids: new Set() }));

function setSeen(id: string, seen: boolean): void {
  useSeenErrorRows.setState((state) => {
    if (state.ids.has(id) === seen) return state;
    const ids = new Set(state.ids);
    if (seen) ids.add(id);
    else ids.delete(id);
    return { ids };
  });
}

/** Ref of an error row: whether it is on screen, above the message box that floats over the chat. */
export const watchErrorRow = (id: string) => (row: HTMLElement | null) => {
  if (row === null) return;
  const observer = new IntersectionObserver(
    (entries) => setSeen(id, entries.at(-1)?.isIntersecting === true),
    { rootMargin: "0px 0px -120px 0px" },
  );
  observer.observe(row);
  return () => {
    observer.disconnect();
    setSeen(id, false);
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

/** The errors whose notice offers a button the chat's row has not. */
export const errorHasOwnAction = (code: string | null) =>
  code === CHATGPT_USAGE_LIMIT_CODE || code === CHATGPT_WORKSPACE_USAGE_LIMIT_CODE;

const OUT_OF_VIEW_MS = 400;

/** Whether the error's row can't tell the user: there is none, or it has been off screen a moment. */
export function useErrorOutOfView(rowId: string | null): boolean {
  const seen = useSeenErrorRows((state) => rowId !== null && state.ids.has(rowId));
  const [unseen, setUnseen] = useState<string | null>(null);
  if (seen && unseen === rowId) setUnseen(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer lets a row that is just mounting, or passing by in a scroll, report itself first
  useEffect(() => {
    if (rowId === null || seen) return;
    const timer = window.setTimeout(() => setUnseen(rowId), OUT_OF_VIEW_MS);
    return () => window.clearTimeout(timer);
  }, [rowId, seen]);
  return rowId === null || (!seen && unseen === rowId);
}
