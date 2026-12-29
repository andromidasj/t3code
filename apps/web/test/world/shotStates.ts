// What RedesignShots.browser.test.tsx opens and shoots. Add a state here to get its screenshots.
import { expect } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { worldThreadPath, type OpenWorldOptions } from "./fakeWorld";

export interface ShotState {
  /** The screenshot's file name, and what `-t` picks. */
  readonly name: string;
  readonly path: string;
  readonly options?: Omit<OpenWorldOptions, "appearance" | "width" | "height">;
  /** Resolves once the state shows what the shot is for; it may click its way there. */
  readonly ready: () => Promise<unknown>;
}

const shows = (text: string | RegExp) =>
  expect.element(page.getByText(text).first(), { timeout: 10_000 }).toBeVisible();

export const SHOT_STATES: ReadonlyArray<ShotState> = [
  {
    name: "inbox-list",
    path: "/inbox",
    ready: () => shows("Send the 34 winter storage invoices?"),
  },
  {
    name: "ask-split",
    path: "/inbox?inboxItem=harbour-hub/double-booking",
    ready: () => shows("What the second skipper sees"),
  },
  {
    name: "ask-returned",
    path: "/inbox?inboxItem=harbour-hub/crane-or-regatta",
    ready: () => shows(/Friday costs nothing extra/),
  },
  {
    name: "hub-thread",
    path: worldThreadPath("berth-calendar"),
    ready: async () => {
      await shows("The grid draws it as one block across both rows.");
      await shows("node scripts/move-bookings.ts --from old --to new");
      // The narrow size has no room for the thread's summary panel, which lists its children.
      if (window.innerWidth >= 1440) await shows("Build the week grid");
    },
  },
  {
    name: "running",
    path: "/inbox?inboxTab=running",
    ready: () => shows("Download ten years of gauge readings"),
  },
  {
    name: "projects",
    path: "/inbox?inboxTab=projects",
    ready: () => shows("Winter storage"),
  },
  {
    name: "snoozed",
    path: "/inbox?inboxTab=snoozed",
    ready: () => shows(/Walk the pontoons/),
  },
  {
    name: "closed",
    path: "/inbox?inboxTab=closed",
    ready: () => shows(/Send tide alerts at night/),
  },
  {
    name: "plain-thread",
    path: worldThreadPath("overdue-letters"),
    options: { space: "library" },
    ready: () => shows(/The first kinder letters go out tonight/),
  },
];
