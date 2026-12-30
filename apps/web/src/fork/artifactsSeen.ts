import * as Schema from "effect/Schema";

import { useLocalStorage, writeLocalStorageValue } from "~/hooks/useLocalStorage";

import type { ArtifactsSeen } from "./artifacts.logic";

const SEEN_KEY = "t3code:fork:artifacts-seen";
const SeenSchema = Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Number));
const NOTHING_SEEN: ArtifactsSeen = {};

/** What this device has seen of each machine's artifacts. */
export const useArtifactsSeen = (): ArtifactsSeen =>
  useLocalStorage(SEEN_KEY, NOTHING_SEEN, SeenSchema)[0];

export const writeArtifactsSeen = (update: (current: ArtifactsSeen) => ArtifactsSeen): void =>
  writeLocalStorageValue(SEEN_KEY, update, NOTHING_SEEN, SeenSchema);

const BOT_KEY = "t3code:fork:artifacts-bot";
const BotSchema = Schema.Record(Schema.String, Schema.NullOr(Schema.String));
const NO_BOTS: Readonly<Record<string, string | null>> = {};

/** The bot each Space's list is filtered by, kept on this device: its key, or null for all. */
export function useArtifactBot(spaceKey: string | null) {
  const [bots, setBots] = useLocalStorage(BOT_KEY, NO_BOTS, BotSchema);
  const key = spaceKey ?? "";
  const pick = (bot: string | null) => setBots((current) => ({ ...current, [key]: bot }));
  return [bots[key] ?? null, pick] as const;
}
