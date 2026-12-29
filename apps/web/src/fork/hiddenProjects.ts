import * as Schema from "effect/Schema";

import { useLocalStorage } from "~/hooks/useLocalStorage";

const HIDDEN_PROJECTS_KEY = "t3code:fork:r1:hidden-projects";
const HiddenProjects = Schema.Array(Schema.String);
const NONE: typeof HiddenProjects.Type = [];

/** The projects put away on this device, by key, and the way to put one away or bring it back. */
export function useHiddenProjects() {
  const [keys, setKeys] = useLocalStorage<
    typeof HiddenProjects.Type,
    typeof HiddenProjects.Encoded
  >(HIDDEN_PROJECTS_KEY, NONE, HiddenProjects);
  const hidden: ReadonlySet<string> = new Set(keys);
  const setHidden = (key: string, hide: boolean) =>
    setKeys((current) => [...current.filter((entry) => entry !== key), ...(hide ? [key] : [])]);
  return { hidden, setHidden };
}
