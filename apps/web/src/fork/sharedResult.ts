import * as Equal from "effect/Equal";

// A caller or two may read another thread list or tab than the rest in the same update.
const KEPT_CALLS = 4;

/**
 * A pure function that remembers its last calls, so every component asking the same thing in one
 * update shares one answer. An answer equal to an earlier one is that one, so what it feeds can
 * be kept as well.
 */
export function sharedResult<A extends ReadonlyArray<unknown>, R>(
  compute: (...args: A) => R,
): (...args: A) => R {
  let calls: ReadonlyArray<{ readonly args: A; readonly result: R }> = [];
  return (...args) => {
    const known = calls.find((call) =>
      args.every((arg, index) => Object.is(arg, call.args[index])),
    );
    if (known !== undefined) return known.result;
    const computed = compute(...args);
    const equal = calls.find((call) => Equal.equals(call.result, computed));
    const result = equal === undefined ? computed : equal.result;
    calls = [{ args, result }, ...calls].slice(0, KEPT_CALLS);
    return result;
  };
}

/** One object for equal ones, such as each component's own decoding of the same stored record. */
export function sharedValue<T extends object>(): (value: T) => T {
  let shared: T | null = null;
  const known = new WeakMap<T, T>();
  return (value) => {
    const seen = known.get(value);
    if (seen !== undefined) return seen;
    if (shared === null || !Equal.equals(shared, value)) shared = value;
    known.set(value, shared);
    return shared;
  };
}
