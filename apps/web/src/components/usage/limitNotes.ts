import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { part, plural, useGT, useMessages } from "gt-react";

/** "Read 3h ago", for a reading too old to pass for what is left now. */
export function useReadAgo(now: number) {
  const gt = useGT();
  const m = useMessages();
  return (at: number) => gt`Read ${{ duration: formatDuration(now - at, m) }} ago`;
}

/** Says how many accounts a pool's numbers leave out, or nothing when they cover all. */
export function useUncountedNote() {
  const gt = useGT();
  return (count: number) =>
    count === 0
      ? null
      : gt`${plural(
          { count },
          {
            one: part`${{ count }} account not counted until it is read again`,
            other: part`${{ count }} accounts not counted until they are read again`,
          },
        )}`;
}
