import { beforeEach } from "vite-plus/test";
import { commands } from "vite-plus/test/browser";

import { FORK_SETTINGS_STORAGE_KEY } from "../src/fork/forkSettingsKey";
import { WORKSTREAMS_MODE_KEY } from "../src/fork/workstreamsModeKey";

declare module "vite-plus/test/browser" {
  interface BrowserCommands {
    /** Defined in vite.config.ts. Moves Playwright's mouse off the page. */
    resetPointer: () => Promise<void>;
    /** Defined in vite.config.ts. Presses the primary button where the mouse is, without releasing. */
    pointerDown: () => Promise<void>;
    /** Defined in vite.config.ts. Releases the primary button. */
    pointerUp: () => Promise<void>;
  }
}

// Files in one browser session share an origin, so storage a previous file persisted (a collapsed
// sidebar folder, say, or a cached server config) would seed this file's stores when they load.
// Setup runs before those imports.
localStorage.clear();
sessionStorage.clear();
await Promise.all(
  (await indexedDB.databases()).map(
    ({ name }) =>
      new Promise<void>((resolve, reject) => {
        if (name === undefined) return resolve();
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      }),
  ),
);

// Playwright's mouse outlives each test and each file, so whatever the next test mounts
// under its last position starts hovered. Registered here rather than in render() so tests
// that mount without it are covered too. Before each test, not after: a timed-out test keeps
// running and can move the mouse after its own afterEach.
beforeEach(async () => {
  await commands.resetPointer();
  // Fork: upstream tests expect upstream timelines, sidebars and `@` menus; fork tests turn these on.
  localStorage.setItem(
    FORK_SETTINGS_STORAGE_KEY,
    JSON.stringify({
      collapseAgentTurns: false,
      sidebarHierarchyEnabled: false,
      spacesEnabled: false,
      composerProjectMentions: false,
      hideComposerWorkspaceFiles: false,
      disableHistorySwipeNavigation: false,
    }),
  );
  // The Inbox suites test Inbox mode without Workstreams, whose own suites turn it on.
  localStorage.setItem(WORKSTREAMS_MODE_KEY, JSON.stringify("off"));
  // The settings are kept in memory, so tell them storage changed, as another window's write does.
  window.dispatchEvent(new StorageEvent("storage", { key: FORK_SETTINGS_STORAGE_KEY }));
});

// The app initializes GT at startup; components using its hooks need the same here.
await import("../src/i18n/initializeI18n");
