import * as Schema from "effect/Schema";
import { create } from "zustand";

import type { DraftId } from "~/composerDraftStore";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";

import { FRONT_DESK_LANDING_KEY } from "./forkSettingsKey";

// This build's own keys, so taking it out leaves every key other builds read as it was.
const PREFIX = "t3code:fork:r3:";
const HUB_KEY = `${PREFIX}hub`;
const KNOWN_KEY = `${PREFIX}hub-known`;
const THREAD_KEY = `${PREFIX}thread`;
const DRAFT_KEY = `${PREFIX}new-draft`;
const ANSWER_KEY = `${PREFIX}answer-to`;
const SIDEBAR_KEY = `${PREFIX}sidebar-closed`;

const LandingSchema = Schema.Literals(["desk", "inbox"]);
export type FrontDeskLanding = typeof LandingSchema.Type;
const BySpace = Schema.Record(Schema.String, Schema.String);
const NONE: Readonly<Record<string, string>> = {};
const DraftsSchema = Schema.Record(Schema.String, Schema.Array(Schema.String));
const NO_DRAFTS: Readonly<Record<string, ReadonlyArray<string>>> = {};

const place = (spaceKey: string | null) => spaceKey ?? "";

/** Whether Needs you opens as Front desk or as the Inbox's list, on this device. */
export const useFrontDeskLanding = () =>
  useLocalStorage(FRONT_DESK_LANDING_KEY, "desk" as FrontDeskLanding, LandingSchema);

export const readFrontDeskLanding = (): FrontDeskLanding =>
  readLocalStorageValue(FRONT_DESK_LANDING_KEY, "desk", LandingSchema);

const setIn = (key: string, at: string, value: string | null) =>
  writeLocalStorageValue(
    key,
    (current) => {
      if (value !== null) return current[at] === value ? current : { ...current, [at]: value };
      if (!(at in current)) return current;
      const { [at]: _dropped, ...rest } = current;
      return rest;
    },
    NONE,
    BySpace,
  );

/** The project new work starts in, picked for the Space on this device, by its Board project key. */
export function usePickedHub(spaceKey: string | null) {
  const [hubs] = useLocalStorage(HUB_KEY, NONE, BySpace);
  return [
    hubs[place(spaceKey)] ?? null,
    (hub: string) => setIn(HUB_KEY, place(spaceKey), hub),
  ] as const;
}

/** The project new work started in when the Space's Board was last read. */
export const useKnownHub = (spaceKey: string | null): string | null =>
  useLocalStorage(KNOWN_KEY, NONE, BySpace)[0][place(spaceKey)] ?? null;

export const rememberKnownHub = (spaceKey: string | null, hub: string): void =>
  setIn(KNOWN_KEY, place(spaceKey), hub);

/** The thread each Space's composer was last left on, which the Inbox's own places don't hold. */
export const rememberDeskThread = (spaceKey: string | null, thread: string | null): void =>
  setIn(THREAD_KEY, place(spaceKey), thread);

export const readDeskThread = (spaceKey: string | null): string | undefined =>
  readLocalStorageValue(THREAD_KEY, NONE, BySpace)[place(spaceKey)];

/**
 * Where an ask's unsent answer was going as it was typed (useDeskAsk's `place`), kept with the
 * draft so nothing but the user's own choice sends it elsewhere; null with nothing typed.
 */
export const useAnswerPlace = (itemKey: string | null): string | null =>
  useLocalStorage(ANSWER_KEY, NONE, BySpace)[0][itemKey ?? ""] ?? null;

export const rememberAnswerPlace = (itemKey: string, place: string | null): void =>
  setIn(ANSWER_KEY, itemKey, place);

/** The new-work drafts of a Space's project, newest first: one still going out keeps its place. */
export function useDeskDrafts(at: string): ReadonlyArray<DraftId> {
  const [drafts] = useLocalStorage(DRAFT_KEY, NO_DRAFTS, DraftsSchema);
  return (drafts[at] ?? []) as ReadonlyArray<DraftId>;
}

export const readDeskDrafts = (at: string): ReadonlyArray<DraftId> =>
  (readLocalStorageValue(DRAFT_KEY, NO_DRAFTS, DraftsSchema)[at] ?? []) as ReadonlyArray<DraftId>;

export const rememberDeskDraft = (at: string, draftId: DraftId): void => {
  writeLocalStorageValue(
    DRAFT_KEY,
    (current) => ({
      // The app hands an empty draft on, so one moves here from the place that had it.
      ...Object.fromEntries(
        Object.entries(current).map(([place, ids]) => [place, ids.filter((id) => id !== draftId)]),
      ),
      [at]: [draftId, ...(current[at] ?? []).filter((id) => id !== draftId)].slice(0, 3),
    }),
    NO_DRAFTS,
    DraftsSchema,
  );
};

/** True the first time only: the desk opens with the sidebar closed, and then leaves it to the user. */
export function takeFirstDeskOpen(): boolean {
  if (readLocalStorageValue(SIDEBAR_KEY, false, Schema.Boolean)) return false;
  writeLocalStorageValue(SIDEBAR_KEY, true, false, Schema.Boolean);
  return true;
}

/** Where focus goes once the composer for a newly chosen target is there. */
export const useDeskFocus = create<{ readonly wanted: boolean }>(() => ({ wanted: false }));
