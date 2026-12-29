import * as Schema from "effect/Schema";

import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";

import { readForkSettings } from "./forkSettings";
import type { InboxTab } from "./inbox.logic";
import { isInboxMode, useInboxMode } from "./inboxView";
import { WORKSTREAMS_MODE_KEY } from "./workstreamsModeKey";

const ModeSchema = Schema.Literals(["on", "off"]);

/**
 * Workstreams: Inbox mode's landing place lists the user's efforts, each with everything agents run
 * under it on any machine, and the sidebar nests those threads under their effort. On unless this
 * device turned it off; off, Inbox mode is as it was.
 */
export function useWorkstreamsMode(): boolean {
  const inboxMode = useInboxMode();
  const [mode] = useLocalStorage(WORKSTREAMS_MODE_KEY, "on", ModeSchema);
  return inboxMode && mode === "on";
}

export const readWorkstreamsMode = (): boolean =>
  isInboxMode(readForkSettings()) &&
  readLocalStorageValue(WORKSTREAMS_MODE_KEY, "on", ModeSchema) === "on";

export const setWorkstreamsMode = (on: boolean): void =>
  writeLocalStorageValue(WORKSTREAMS_MODE_KEY, () => (on ? "on" : "off"), "on", ModeSchema);

/** The Inbox tab the Inbox opens on and goes back to: the overview, or Needs you without it. */
export const useInboxHomeTab = (): InboxTab => (useWorkstreamsMode() ? "workstreams" : "needs");

export const readInboxHomeTab = (): InboxTab => (readWorkstreamsMode() ? "workstreams" : "needs");
