import { useSyncExternalStore } from "react";

import {
  DEFAULT_PANEL_SIZE_SHORTCUTS,
  normalizePanelSizeShortcuts,
  type PanelSizeShortcuts,
} from "./panelSizeShortcuts.logic";
import {
  DEFAULT_INBOX_SHORTCUTS,
  INBOX_SHORTCUT_DEFAULTS,
  normalizeInboxShortcuts,
  type InboxShortcuts,
} from "./inboxShortcuts.logic";
import { FORK_SETTINGS_STORAGE_KEY } from "./forkSettingsKey";
import { addNewSpace, normalizeSidebarSpaces, type SidebarSpace } from "./spaces.logic";

/**
 * Fork-only preferences. They stay in this Mac's localStorage, never in server settings, so one
 * build can serve several Macs that each point at their own board.
 */
/** A saved set of projects for the sidebar's project scope, by `environmentId:projectId` key. */
export interface SidebarFilterPreset {
  readonly id: string;
  readonly name: string;
  readonly projectKeys: ReadonlyArray<string>;
}

/** Where the user put one thread by hand: the main list, or nested under its parent. */
export type ThreadPlacement = "main" | "background";

/** Placement exceptions by `environmentId:threadId` key; absent threads follow the automatic rule. */
export type ThreadPlacementOverrides = Readonly<Record<string, ThreadPlacement>>;

/** Where an Inbox ask opens: over the whole main panel, or in the panel beside its list. */
export type InboxLayout = "full" | "split";

export interface ForkSettings {
  /** The Board's row at the top of the sidebar; it also gates the Board's shortcut and launch. */
  readonly boardEnabled: boolean;
  /** The Board's web page for the Web view, as typed; read it through normalizeBoardUrl. */
  readonly boardUrl: string;
  /** Legacy per-client source, read only while its environment declares no Board. */
  readonly boardFileProject: string;
  readonly boardFilePath: string;
  readonly openBoardOnLaunch: boolean;
  /** Fold routine agent-to-agent and automation turns in a thread into one strip. */
  readonly collapseAgentTurns: boolean;
  /** Background threads nested under their parent, saved project views and the running pill. */
  readonly sidebarHierarchyEnabled: boolean;
  readonly sidebarFilterPresets: ReadonlyArray<SidebarFilterPreset>;
  /** Threads the user moved between the main list and under their parent by hand. */
  readonly threadPlacementOverrides: ThreadPlacementOverrides;
  /** Arc-style Spaces: the sidebar shows one set of projects at a time, with a pinned grid each. */
  readonly spacesEnabled: boolean;
  /** Empty until the first change; the sidebar then shows one Home Space with every project. */
  readonly spaces: ReadonlyArray<SidebarSpace>;
  readonly defaultSpaceId: string | null;
  readonly activeSpaceId: string | null;
  /** Projects (bots) listed first in the composer's `@` menu; a pick inserts `@Name `. */
  readonly composerProjectMentions: boolean;
  /** Leave workspace files and folders out of the composer's `@` menu, and skip their search. */
  readonly hideComposerWorkspaceFiles: boolean;
  /** Two-finger sideways swipes no longer go back or forward (they still switch Spaces). */
  readonly disableHistorySwipeNavigation: boolean;
  /**
   * A plain click opens a nested lane (sidebar, Pinned Grid drawer) or a chat link to another
   * connected machine's thread in the side panel; ⌘/Ctrl or middle click opens it full screen.
   * Off swaps the two.
   */
  readonly openInSidePanelOnClick: boolean;
  /** Keys that size the right panel to 2/3, 1/2 or 1/3 of its row. */
  readonly panelSizeShortcuts: PanelSizeShortcuts;
  /** The Inbox's keys (Settings, Keybindings, Inbox). */
  readonly inboxShortcuts: InboxShortcuts;
  readonly inboxLayout: InboxLayout;
  /** Usage charts and limit bars are drawn in fine dots instead of smooth fills. */
  readonly usageDither: boolean;
}

export const DEFAULT_FORK_SETTINGS: ForkSettings = {
  boardEnabled: true,
  boardUrl: "",
  boardFileProject: "",
  boardFilePath: "",
  openBoardOnLaunch: false,
  collapseAgentTurns: true,
  sidebarHierarchyEnabled: true,
  sidebarFilterPresets: [],
  threadPlacementOverrides: {},
  spacesEnabled: true,
  spaces: [],
  defaultSpaceId: null,
  activeSpaceId: null,
  composerProjectMentions: true,
  hideComposerWorkspaceFiles: true,
  disableHistorySwipeNavigation: true,
  openInSidePanelOnClick: true,
  panelSizeShortcuts: DEFAULT_PANEL_SIZE_SHORTCUTS,
  inboxShortcuts: DEFAULT_INBOX_SHORTCUTS,
  inboxLayout: "split",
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

/** The trimmed URL when it is an http(s) URL, else null. */
export function normalizeBoardUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return trimmed;
}

/**
 * Builds before 0.1.14 kept the Board in a `sidebarPages` list beside Pull requests and Issues
 * (now upstream's Navigation entries). The Board's entry there was the setting, so a Mac that hid
 * it keeps the Board hidden; else `boardEnabled` decides.
 */
function resolveBoardEnabled(record: Readonly<Record<string, unknown>>): boolean {
  if (Array.isArray(record.sidebarPages)) {
    for (const entry of record.sidebarPages) {
      if (typeof entry !== "object" || entry === null) continue;
      const { id, visible } = entry as Record<string, unknown>;
      if (id === "board" && typeof visible === "boolean") return visible;
    }
  }
  return typeof record.boardEnabled === "boolean"
    ? record.boardEnabled
    : DEFAULT_FORK_SETTINGS.boardEnabled;
}

/** Stored presets that have an id, a name and at least one project key; repeated ids dropped. */
export function normalizeSidebarFilterPresets(raw: unknown): ReadonlyArray<SidebarFilterPreset> {
  const presets: SidebarFilterPreset[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (typeof entry !== "object" || entry === null) continue;
    const { id, name, projectKeys } = entry as Record<string, unknown>;
    if (typeof id !== "string" || id === "" || typeof name !== "string") continue;
    if (presets.some((preset) => preset.id === id)) continue;
    const keys = Array.isArray(projectKeys)
      ? [...new Set(projectKeys.filter((key): key is string => typeof key === "string"))]
      : [];
    if (keys.length === 0) continue;
    presets.push({ id, name, projectKeys: keys });
  }
  return presets;
}

/** Stored overrides whose values are `"main"` or `"background"`; anything else is dropped. */
export function normalizeThreadPlacementOverrides(raw: unknown): ThreadPlacementOverrides {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const overrides: Record<string, ThreadPlacement> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key !== "" && (value === "main" || value === "background")) overrides[key] = value;
  }
  return overrides;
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
  const panelSizeShortcuts = normalizePanelSizeShortcuts(record.panelSizeShortcuts);
  return {
    boardEnabled: resolveBoardEnabled(record),
    boardUrl:
      typeof record.boardUrl === "string" ? record.boardUrl : DEFAULT_FORK_SETTINGS.boardUrl,
    boardFileProject: typeof record.boardFileProject === "string" ? record.boardFileProject : "",
    boardFilePath: typeof record.boardFilePath === "string" ? record.boardFilePath : "",
    openBoardOnLaunch:
      typeof record.openBoardOnLaunch === "boolean"
        ? record.openBoardOnLaunch
        : DEFAULT_FORK_SETTINGS.openBoardOnLaunch,
    collapseAgentTurns:
      typeof record.collapseAgentTurns === "boolean"
        ? record.collapseAgentTurns
        : DEFAULT_FORK_SETTINGS.collapseAgentTurns,
    sidebarHierarchyEnabled:
      typeof record.sidebarHierarchyEnabled === "boolean"
        ? record.sidebarHierarchyEnabled
        : DEFAULT_FORK_SETTINGS.sidebarHierarchyEnabled,
    sidebarFilterPresets: normalizeSidebarFilterPresets(record.sidebarFilterPresets),
    threadPlacementOverrides: normalizeThreadPlacementOverrides(record.threadPlacementOverrides),
    spacesEnabled:
      typeof record.spacesEnabled === "boolean"
        ? record.spacesEnabled
        : DEFAULT_FORK_SETTINGS.spacesEnabled,
    spaces: normalizeSidebarSpaces(record.spaces),
    defaultSpaceId: typeof record.defaultSpaceId === "string" ? record.defaultSpaceId : null,
    activeSpaceId: typeof record.activeSpaceId === "string" ? record.activeSpaceId : null,
    composerProjectMentions:
      typeof record.composerProjectMentions === "boolean"
        ? record.composerProjectMentions
        : DEFAULT_FORK_SETTINGS.composerProjectMentions,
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
    panelSizeShortcuts,
    inboxShortcuts: normalizeInboxShortcuts(
      record.inboxShortcuts,
      record.inboxShortcutDefaults,
      Object.values(panelSizeShortcuts),
    ),
    inboxLayout:
      record.inboxLayout === "full" || record.inboxLayout === "split"
        ? record.inboxLayout
        : DEFAULT_FORK_SETTINGS.inboxLayout,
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
  // Parsed first, so fields older builds saved (sidebarPages, botDockEnabled) drop on this write.
  const next: ForkSettings = { ...parseForkSettings(readRaw(storage)), ...patch };
  const saved = { ...next, inboxShortcutDefaults: INBOX_SHORTCUT_DEFAULTS };
  try {
    storage?.setItem(FORK_SETTINGS_STORAGE_KEY, JSON.stringify(saved));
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

export function subscribeForkSettings(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function useForkSettings(): ForkSettings {
  return useSyncExternalStore(subscribeForkSettings, readForkSettings, () => DEFAULT_FORK_SETTINGS);
}
