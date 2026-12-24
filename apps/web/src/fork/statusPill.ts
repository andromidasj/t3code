import { createContext, use } from "react";
import { create } from "zustand";

/** What the pill shows because it was asked to: a step, a chat line, the Inbox. */
interface PillChoice {
  readonly id: string;
  /** What there was then. Something newer that comes first in order goes before a notice. */
  readonly among: ReadonlyArray<string>;
}

interface PillVoice {
  readonly ownerKey: string;
  readonly live: boolean;
}

interface StatusPillState {
  readonly shown: Readonly<Record<string, PillChoice>>;
  /** What the user folded or opened, by thread and item. */
  readonly open: Readonly<Record<string, boolean>>;
  /** The chat's dictation, by thread, while its message box records. */
  readonly voice: Readonly<Record<string, PillVoice>>;
}

/** Outside the chat, so a fold or a step survives a switch of thread and back. */
export const useStatusPillStore = create<StatusPillState>(() => ({
  shown: {},
  open: {},
  voice: {},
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
  among: ReadonlyArray<string> = [],
): void {
  useStatusPillStore.setState((state) => ({
    shown: { ...state.shown, [threadKey]: { id, among } },
  }));
}

/** Puts a request in front with its controls showing, even one the pill has yet to load. */
export function openPillRequest(threadKey: string, requestId: string): void {
  showPillItem(threadKey, requestId);
  setPillOpen(threadKey, requestId, true);
}

export function setPillVoice(threadKey: string, voice: PillVoice | null): void {
  useStatusPillStore.setState((state) => {
    if (voice !== null) return { voice: { ...state.voice, [threadKey]: voice } };
    if (state.voice[threadKey] === undefined) return state;
    const { [threadKey]: _, ...rest } = state.voice;
    return { voice: rest };
  });
}

interface Asked {
  readonly id: string;
  readonly at: number;
}

/** The Inbox's order for a thread's requests: the oldest first, ties by id. */
export const oldestFirst = (a: Asked, b: Asked): number =>
  a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The item in front: the one asked for while it lasts, else the first. What came since the user
 * stepped to a notice, and ranks above it, goes before it. Nothing goes before a request they
 * chose: what they are answering stays put, and only the count grows.
 */
export function shownPillItem<T extends { readonly id: string; readonly waits: boolean }>(
  items: ReadonlyArray<T>,
  choice: PillChoice | undefined,
): T | null {
  const chosen = items.find((item) => item.id === choice?.id);
  if (chosen === undefined || choice === undefined) return items[0] ?? null;
  if (chosen.waits) return chosen;
  const newer = items
    .slice(0, items.indexOf(chosen))
    .find((item) => !choice.among.includes(item.id));
  if (newer === undefined) return chosen;
  // The oldest request then, whose question is the one the message box answers.
  return newer.waits ? items[0]! : newer;
}

/** The requests the chat's pill holds, whose place in the chat keeps one line; null without a pill. */
export interface PillRequests {
  readonly threadKey: string;
  readonly ids: ReadonlySet<string>;
}
export const PillRequestsContext = createContext<PillRequests | null>(null);

/** Opens the request in the pill, or null when its card belongs in the chat. */
export function usePillRequest(requestId: string): (() => void) | null {
  const requests = use(PillRequestsContext);
  if (requests === null || !requests.ids.has(requestId)) return null;
  return () => openPillRequest(requests.threadKey, requestId);
}

const keptFields = new Map<string, Map<string, unknown>>();

/** What the thread's request cards had typed or picked, in memory until they are answered. */
export function pillKeptFields(threadKey: string): Map<string, unknown> {
  const fields = keptFields.get(threadKey) ?? new Map<string, unknown>();
  keptFields.set(threadKey, fields);
  return fields;
}

/** Forgets what was typed for requests answered since, a secret's value first of all. */
export function dropAnsweredFields(threadKey: string, answered: ReadonlyArray<string>): void {
  const fields = keptFields.get(threadKey);
  if (fields === undefined) return;
  for (const key of fields.keys()) {
    if (answered.some((id) => key.startsWith(`${id}:`))) fields.delete(key);
  }
}
