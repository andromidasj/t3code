import * as Schema from "effect/Schema";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { normalizeBoardSource, type ForkSettings } from "./forkSettings";

export const boardFilePrefix = "t3-environment:";

export function useHomeOnLaunch() {
  return useLocalStorage("t3code:fork:home-on-launch", false, Schema.Boolean);
}

export function useBoardEnvironment() {
  return useLocalStorage("t3code:fork:board-environment", "", Schema.String);
}

export function useBoardFile() {
  return useLocalStorage("t3code:fork:board-file", "", Schema.String);
}

export function boardSourceFor(settings: ForkSettings, file = "") {
  if (!settings.boardFileProject)
    return parseBoardFile(file) ? file : normalizeBoardSource(settings.boardUrl);
  const path = settings.boardFilePath.trim();
  if (!path || /^(?:https?|file|t3-environment):/i.test(path)) return null;
  return /(?:^|\/)(?:data\.json|index\.html)$/.test(path)
    ? path
    : `${path.replace(/\/+$/, "")}/data.json`;
}

export function useBoardSource(settings: ForkSettings) {
  const [file] = useBoardFile();
  return boardSourceFor(settings, file);
}

export function parseBoardFile(source: string) {
  if (!source.startsWith(boardFilePrefix)) return null;
  const value = source.slice(boardFilePrefix.length);
  const slash = value.indexOf("/");
  if (slash <= 0 || slash === value.length - 1) return null;
  return { environmentId: value.slice(0, slash), folder: value.slice(slash) };
}
