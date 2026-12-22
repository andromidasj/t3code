import { createContext, use, useState, type SetStateAction } from "react";

/**
 * What cards in the Split layout's open ask had typed, in memory while it is open: its links' tabs
 * and a narrower window take its chat off the page. Null anywhere else, where cards stay mounted.
 */
export const KeptFieldsContext = createContext<Map<string, unknown> | null>(null);

/** `useState`, kept under `key` through an unmount where there is a KeptFieldsContext. */
export function useKeptField<T>(key: string, initial: T) {
  const kept = use(KeptFieldsContext);
  const [value, setValue] = useState<T>(() => (kept?.has(key) ? (kept.get(key) as T) : initial));
  const set = (action: SetStateAction<T>) => {
    if (kept === null) return setValue(action);
    // Written here, not in an updater: a save that fails after the unmount still puts its text back.
    const current = kept.has(key) ? (kept.get(key) as T) : initial;
    const next = typeof action === "function" ? (action as (current: T) => T)(current) : action;
    kept.set(key, next);
    setValue(() => next);
  };
  return [value, set] as const;
}
