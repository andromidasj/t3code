// What RedesignShots.browser.test.tsx opens and shoots. Add a state here to get its screenshots.
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { ENVIRONMENT_ID, switchOffMachine, type FakeThread } from "../fakeEnvironment";
import { WORKSHOP, worldThreadPath, type OpenWorldOptions } from "./fakeWorld";
import { WORLD_PROJECTS } from "./worldThreads";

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

/** As `shows`, on the page and not in the sidebar beside it. */
const lists = (text: string) =>
  expect.element(page.getByRole("main").getByText(text).first(), { timeout: 10_000 }).toBeVisible();

const notInLibrary = ({ projectId }: FakeThread) =>
  projectId !== WORLD_PROJECTS.library.id && projectId !== WORLD_PROJECTS.reading.id;

const TIDE_ALERTS = {
  environmentId: ENVIRONMENT_ID,
  threadId: ThreadId.make("tide-alerts"),
  title: "Tide alerts for small boats",
};

const openCrew = async () => {
  await page.getByRole("button", { name: /^Crew/ }).first().click({ timeout: 10_000 });
  await expect
    .element(page.getByRole("list", { name: "Failed" }), { timeout: 10_000 })
    .toBeVisible();
};

export const SHOT_STATES: ReadonlyArray<ShotState> = [
  {
    name: "ws-overview",
    path: "/",
    ready: () => lists("Fill the gap in last year's readings"),
  },
  {
    name: "ws-overview-closed",
    path: "/",
    // With the sidebar closed.
    ready: async () => {
      await lists("Fill the gap in last year's readings");
      await page.getByRole("button", { name: "Toggle main sidebar" }).first().click();
      await expect
        .element(page.getByText("In other Spaces").first(), { timeout: 5_000 })
        .not.toBeInViewport();
    },
  },
  {
    name: "ws-overview-library",
    path: "/",
    options: { space: "library" },
    ready: () => lists("Barcode scanner skips the last digit"),
  },
  {
    name: "ws-overview-split",
    path: "/inbox?inboxTab=workstreams&inboxItem=harbour-hub/double-booking",
    ready: () => shows("What the second skipper sees"),
  },
  {
    name: "ws-overview-calm",
    path: "/",
    // A Space with nothing in it yet.
    options: { space: "library", threads: (threads) => threads.filter(notInLibrary) },
    ready: () => shows("Nothing underway"),
  },
  {
    name: "ws-overview-offline",
    path: "/",
    options: {
      workshop: true,
      threads: (threads) =>
        threads.map((thread) =>
          thread.id === "tides-backfill"
            ? { ...thread, machine: WORKSHOP, launchedBy: undefined, delegatedFrom: TIDE_ALERTS }
            : thread,
        ),
    },
    ready: async () => {
      await lists("Workshop");
      switchOffMachine(WORKSHOP);
      await lists("Offline");
    },
  },
  {
    name: "ws-overview-board-failed",
    path: "/",
    options: { board: () => ({}) },
    ready: () => lists("Fill the gap in last year's readings"),
  },
  {
    name: "ws-crew",
    path: worldThreadPath("berth-calendar"),
    ready: async () => {
      await shows("The grid draws it as one block across both rows.");
      await openCrew();
      await shows(/Who keeps it\?/);
    },
  },
  {
    name: "ws-crew-lane",
    path: worldThreadPath("berth-calendar"),
    ready: async () => {
      await openCrew();
      await page
        .getByRole("button", { name: /^Import the paper logbook/ })
        .first()
        .click();
      await expect
        .element(page.getByRole("button", { name: "Back to crew" }), { timeout: 10_000 })
        .toBeVisible();
    },
  },
  {
    name: "ws-lane",
    path: worldThreadPath("tides-backfill"),
    ready: () =>
      expect
        .element(page.getByRole("button", { name: /^Back to Tide alerts/ }), { timeout: 10_000 })
        .toBeVisible(),
  },
  {
    name: "inbox-list",
    path: "/inbox",
    ready: () => lists("Send the 34 winter storage invoices?"),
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
      await shows(/Who keeps it\?/);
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
