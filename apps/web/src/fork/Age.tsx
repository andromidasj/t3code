import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";

/** How long ago `at` was, kept current. */
export function Age(props: { at: string }) {
  const relative = useRelativeTimeState(props.at);
  return relative.status === "relative" ? <>{relative.label}</> : null;
}
