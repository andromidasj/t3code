import { create } from "zustand";

/** What the pill shows because it was asked to: a step, a chat line, the Inbox. */
interface PillChoice {
  readonly id: string;
  /** What waited on the user then. Something newer comes before a notice they stepped to. */
  readonly waiting: ReadonlyArray<string>;
}

interface StatusPillState {
  readonly shown: Readonly<Record<string, PillChoice>>;
  /** What the user folded or opened, by thread and item. */
  readonly open: Readonly<Record<string, boolean>>;
}

/** Outside the chat, so a fold or a step survives a switch of thread and back. */
export const useStatusPillStore = create<StatusPillState>(() => ({
  shown: {},
  open: {},
}));

export const pillOpenKey = (threadKey: string, id: string) => `${threadKey}\n${id}`;

export function setPillOpen(threadKey: string, id: string, open: boolean): void {
  useStatusPillStore.setState((state) => ({
    open: { ...state.open, [pillOpenKey(threadKey, id)]: open },
  }));
}

export function showPillItem(
  threadKey: string,
  id: string,
  waiting: ReadonlyArray<string> = [],
): void {
  useStatusPillStore.setState((state) => ({
    shown: { ...state.shown, [threadKey]: { id, waiting } },
  }));
}

/**
 * The item in front: the one asked for while it lasts, else the first. A request that came since
 * the user stepped to a notice goes before that notice, but never before another request: what
 * they are answering stays put, and only the count grows.
 */
export function shownPillItem<T extends { readonly id: string; readonly waits: boolean }>(
  items: ReadonlyArray<T>,
  choice: PillChoice | undefined,
): T | null {
  const chosen = items.find((item) => item.id === choice?.id);
  if (
    chosen !== undefined &&
    (chosen.waits || items.every((item) => !item.waits || choice!.waiting.includes(item.id)))
  ) {
    return chosen;
  }
  return items[0] ?? null;
}
