/** `item`, deleted from `before`, back in front of the entry that followed it, or last. */
export function putBack<T extends { readonly id: string }>(
  current: ReadonlyArray<T>,
  before: ReadonlyArray<T>,
  item: T,
): ReadonlyArray<T> {
  const from = before.findIndex((entry) => entry.id === item.id);
  const next = before
    .slice(from + 1)
    .map((entry) => current.findIndex((other) => other.id === entry.id))
    .find((index) => index >= 0);
  const at = next ?? current.length;
  return [...current.slice(0, at), item, ...current.slice(at)];
}
