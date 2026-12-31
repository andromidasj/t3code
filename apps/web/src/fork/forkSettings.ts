import { useSyncExternalStore } from "react";

import {
  DEFAULT_PANEL_SIZE_SHORTCUTS,
  normalizePanelSizeShortcuts,
  type PanelSizeShortcuts,
} from "./panelSizeShortcuts.logic";
import { FORK_SETTINGS_STORAGE_KEY } from "./forkSettingsKey";
import { addNewSpace, normalizeSidebarSpaces, type SidebarSpace } from "./spaces.logic";

/**
 * Fork-only preferences. They stay in this Mac's localStorage, never in server settings, so one
 * build can serve several Macs. Fields older builds saved are ignored, and drop on the next write.
 */
export interface ForkSettings {
  /** Fold routine agent-to-agent and automation turns in a thread into one strip. */
  readonly collapseAgentTurns: boolean;
  /** The sidebar shows one Space's projects at a time. Empty until the first change; the sidebar then shows one Home Space with every project. */
  readonly spaces: ReadonlyArray<SidebarSpace>;
  readonly defaultSpaceId: string | null;
  readonly activeSpaceId: string | null;
  /** Leave workspace files and folders out of the composer's `@` menu, and skip their search. */
  readonly hideComposerWorkspaceFiles: boolean;
  /** Two-finger sideways swipes no longer go back or forward (they still switch Spaces). */
  readonly disableHistorySwipeNavigation: boolean;
  /**
   * A plain click on a chat link to another connected machine's thread opens it in the side
   * panel; ⌘/Ctrl or middle click opens it full screen.
   * Off swaps the two.
   */
  readonly openInSidePanelOnClick: boolean;
  /** Keys that size the right panel to 2/3, 1/2 or 1/3 of its row. */
  readonly panelSizeShortcuts: PanelSizeShortcuts;
  /** Usage charts and limit bars are drawn in fine dots instead of smooth fills. */
  readonly usageDither: boolean;
}

export const DEFAULT_FORK_SETTINGS: ForkSettings = {
  collapseAgentTurns: true,
  spaces: [],
  defaultSpaceId: null,
  activeSpaceId: null,
  hideComposerWorkspaceFiles: true,
  disableHistorySwipeNavigation: true,
  openInSidePanelOnClick: true,
  panelSizeShortcuts: DEFAULT_PANEL_SIZE_SHORTCUTS,
  usageDither: true,
};

type ForkSettingsStorage = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): ForkSettingsStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function parseForkSettings(raw: string | null): ForkSettings {
  if (raw === null) return DEFAULT_FORK_SETTINGS;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return DEFAULT_FORK_SETTINGS;
  }
  if (typeof parsed !== "object" || parsed === null) return DEFAULT_FORK_SETTINGS;
  const record = parsed as Record<string, unknown>;
  return {
    collapseAgentTurns:
      typeof record.collapseAgentTurns === "boolean"
        ? record.collapseAgentTurns
        : DEFAULT_FORK_SETTINGS.collapseAgentTurns,
    spaces: normalizeSidebarSpaces(record.spaces),
    defaultSpaceId: typeof record.defaultSpaceId === "string" ? record.defaultSpaceId : null,
    activeSpaceId: typeof record.activeSpaceId === "string" ? record.activeSpaceId : null,
    hideComposerWorkspaceFiles:
      typeof record.hideComposerWorkspaceFiles === "boolean"
        ? record.hideComposerWorkspaceFiles
        : DEFAULT_FORK_SETTINGS.hideComposerWorkspaceFiles,
    disableHistorySwipeNavigation:
      typeof record.disableHistorySwipeNavigation === "boolean"
        ? record.disableHistorySwipeNavigation
        : DEFAULT_FORK_SETTINGS.disableHistorySwipeNavigation,
    openInSidePanelOnClick:
      typeof record.openInSidePanelOnClick === "boolean"
        ? record.openInSidePanelOnClick
        : DEFAULT_FORK_SETTINGS.openInSidePanelOnClick,
    panelSizeShortcuts: normalizePanelSizeShortcuts(record.panelSizeShortcuts),
    usageDither:
      typeof record.usageDither === "boolean"
        ? record.usageDither
        : DEFAULT_FORK_SETTINGS.usageDither,
  };
}

function readRaw(storage: ForkSettingsStorage | null): string | null {
  try {
    return storage?.getItem(FORK_SETTINGS_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedSettings: ForkSettings = DEFAULT_FORK_SETTINGS;

/** Rereads this window's settings, keeping the same object while the stored text is the same. */
function refreshSettings(): void {
  const raw = readRaw(defaultStorage());
  if (raw === cachedRaw) return;
  cachedRaw = raw;
  cachedSettings = parseForkSettings(raw);
}

if (typeof window !== "undefined") {
  // Another window of the app writing the same key, or clearing storage (a null key).
  window.addEventListener("storage", (event) => {
    if (event.key !== FORK_SETTINGS_STORAGE_KEY && event.key !== null) return;
    refreshSettings();
    for (const listener of listeners) listener();
  });
}

/** This window's settings, from memory: storage is read once, then again only when it changes. */
export function readForkSettings(storage?: ForkSettingsStorage | null): ForkSettings {
  if (storage !== undefined) return parseForkSettings(readRaw(storage));
  if (cachedRaw === undefined) refreshSettings();
  return cachedSettings;
}

export function updateForkSettings(
  patch: Partial<ForkSettings>,
  storage: ForkSettingsStorage | null = defaultStorage(),
): ForkSettings {
  const next: ForkSettings = { ...parseForkSettings(readRaw(storage)), ...patch };
  // Builds before the Board left show a Space's Board and Inbox unless it says its threads are.
  const spaces = next.spaces.map((space) => ({ ...space, threadsInbox: true }));
  try {
    storage?.setItem(FORK_SETTINGS_STORAGE_KEY, JSON.stringify({ ...next, spaces }));
  } catch {
    // Blocked or full storage: keep the app working without saving.
  }
  refreshSettings();
  for (const listener of listeners) listener();
  return next;
}

// One person adds Spaces by hand on one Mac, so the time is unique enough.
const newSpaceId = () => `space-${Date.now().toString(36)}`;

/** Adds a Space to this Mac's saved Spaces and makes it the shown one; returns its id. */
export function addForkSpace(
  name: string,
  storage: ForkSettingsStorage | null = defaultStorage(),
): string {
  const { spaces, defaultSpaceId, activeSpaceId } = readForkSettings(storage);
  const id = newSpaceId();
  const next = addNewSpace({ spaces, defaultSpaceId, activeSpaceId }, { id, name });
  updateForkSettings(
    {
      spaces: next.spaces,
      defaultSpaceId: next.defaultSpaceId,
      activeSpaceId: next.activeSpaceId,
    },
    storage,
  );
  return id;
}

function subscribeForkSettings(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function useForkSettings(): ForkSettings {
  return useSyncExternalStore(subscribeForkSettings, readForkSettings, () => DEFAULT_FORK_SETTINGS);
}
