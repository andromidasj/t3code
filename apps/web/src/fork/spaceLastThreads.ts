import { normalizeSpaceLastThreads, type SpaceLastThreads } from "./spaces.logic";

// Its own key, so remembering a thread on every click never notifies fork settings subscribers.
const SPACE_LAST_THREADS_KEY = "t3code:fork:space-last-threads";

export function readSpaceLastThreads(): SpaceLastThreads {
  try {
    const raw = localStorage.getItem(SPACE_LAST_THREADS_KEY);
    return raw === null ? {} : normalizeSpaceLastThreads(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function writeSpaceLastThreads(next: SpaceLastThreads, previous: SpaceLastThreads): void {
  if (next === previous) return;
  try {
    localStorage.setItem(SPACE_LAST_THREADS_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: Space switches just keep the open chat.
  }
}
