// What RedesignShots.browser.test.tsx opens and shoots. Add a state here to get its screenshots.
import { expect } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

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

const deskRow = (name: RegExp) =>
  page.getByRole("region", { name: "Front desk" }).getByRole("button", { name }).first();
const writesTo = (name: RegExp) =>
  expect
    .poll(() => document.querySelector("[data-desk-target]")?.textContent, { timeout: 10_000 })
    .toMatch(name);
const cardSays = (text: RegExp) =>
  expect
    .poll(() => document.querySelector("[data-fork-inbox-card]")?.textContent, { timeout: 10_000 })
    .toMatch(text);
const loadedReply = () =>
  expect
    .poll(() => document.querySelector("[data-desk-answer]"), { timeout: 10_000 })
    .not.toBeNull();

export const SHOT_STATES: ReadonlyArray<ShotState> = [
  {
    name: "inbox-list",
    path: "/inbox",
    ready: () => shows("Send the 34 winter storage invoices?"),
  },
  {
    name: "ask-split",
    path: "/inbox?inboxItem=harbour-hub/double-booking",
    // Front desk folds this with the ask's details.
    ready: () => cardSays(/What the second skipper sees/),
  },
  {
    name: "ask-returned",
    path: "/inbox?inboxItem=harbour-hub/crane-or-regatta",
    // Its row's summary says this too, hidden while the ask is open.
    ready: () => cardSays(/Friday costs nothing extra/),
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
  {
    name: "desk-draft",
    path: "/inbox",
    ready: async () => {
      await writesTo(/New work in/);
      await userEvent.click(page.getByTestId("composer-editor"));
      await userEvent.keyboard("Order new signs for the visitor map");
    },
  },
  {
    name: "desk-reply",
    path: "/inbox",
    ready: async () => {
      await deskRow(/Winter storage invoices/).click();
      await writesTo(/Reply to/);
      await loadedReply();
    },
  },
  {
    name: "desk-conversation",
    path: "/inbox",
    ready: async () => {
      await deskRow(/Winter storage invoices/).click();
      await loadedReply();
      await page.getByRole("button", { name: "Show conversation" }).click();
      await expect.element(page.getByRole("button", { name: "Hide conversation" })).toBeVisible();
    },
  },
  {
    name: "desk-request",
    path: "/inbox",
    ready: async () => {
      await writesTo(/New work in\s*harbour-hub/);
      const more = page.getByRole("button", { name: /more: Needs you/ });
      if (more.query() !== null) await more.click();
      await deskRow(/Move the old bookings into the new table/).click();
      await writesTo(/Answer/);
    },
  },
  {
    name: "desk-moving",
    path: "/inbox",
    ready: async () => {
      await deskRow(/Berth calendar/).click();
      await expect
        .poll(() => document.querySelector("[data-desk-lane]"), { timeout: 10_000 })
        .not.toBeNull();
    },
  },
  {
    name: "desk-sidebar",
    path: "/inbox",
    ready: async () => {
      await writesTo(/New work in/);
      const triggers = document.querySelectorAll<HTMLElement>('[data-sidebar="trigger"]');
      [...triggers].find((trigger) => trigger.getBoundingClientRect().left >= 0)?.click();
      await expect.element(page.getByRole("navigation", { name: "Inbox sections" })).toBeVisible();
    },
  },
  {
    name: "desk-empty",
    path: "/inbox",
    options: {
      threads: (threads) => threads.filter((thread) => thread.id === "harbour-desk"),
      board: (board) => ({
        ...board,
        desks: board.desks.map((desk) => ({ ...desk, items: [], runs: [], projects: [] })),
      }),
    },
    ready: () => shows("Nothing needs you"),
  },
  {
    name: "desk-pick-project",
    path: "/inbox",
    options: { space: "library" },
    ready: () => shows("Where should new work in this Space start?"),
  },
  {
    name: "desk-board-failed",
    path: "/inbox",
    options: { board: () => "not a board" },
    ready: () => shows("Where should new work in this Space start?"),
  },
];
