// What RedesignShots.browser.test.tsx opens and shoots. Add a state here to get its screenshots.
import { expect, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { ENVIRONMENT_ID } from "../fakeEnvironment";
import { worldThreadPath, type OpenWorldOptions } from "./fakeWorld";
import { WORLD_THREADS } from "./worldThreads.ts";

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

/** The header's place in today, once every Board has answered. */
const showsPlace = () => shows(/^\d+ of \d+$/);

const article = () => expect.element(page.getByRole("article").first(), { timeout: 10_000 });
const requestPath = (thread: string) =>
  `/inbox?inboxRequest=${encodeURIComponent(`${ENVIRONMENT_ID}:${thread}:${thread}-request`)}`;

const UNREAD: ReadonlySet<string> = new Set(
  WORLD_THREADS.filter(({ state }) => state === "reply" || state === "failed").map(({ id }) => id),
);

/** A quiet morning: nothing due and nobody waiting, with `replies` still unread. */
const quiet = (replies: boolean): NonNullable<ShotState["options"]> => ({
  board: (board) => ({
    ...board,
    desks: board.desks.map((desk) => ({
      ...desk,
      items: desk.items.filter((item) => item.when !== "now"),
    })),
  }),
  threads: (threads) =>
    threads
      .filter((thread) => !thread.pendingRuntimeRequest)
      .filter((thread) => replies || !UNREAD.has(thread.id)),
});

export const SHOT_STATES: ReadonlyArray<ShotState> = [
  { name: "focus-first", path: "/inbox", ready: () => article().toBeVisible() },
  {
    name: "focus-short",
    path: "/inbox?inboxItem=harbour-hub/storage-due-date",
    ready: () => shows("When are the winter storage invoices due?"),
  },
  {
    name: "ask-long",
    path: "/inbox?inboxItem=harbour-hub/double-booking",
    ready: () => shows(/It happened eleven times last summer/),
  },
  {
    name: "ask-evidence",
    path: "/inbox?inboxItem=harbour-hub/double-booking",
    ready: async () => {
      await shows(/It happened eleven times last summer/);
      await userEvent.keyboard("e");
      await shows("What the second skipper sees");
    },
  },
  {
    name: "ask-table",
    path: "/inbox?inboxItem=harbour-hub/send-winter-invoices",
    ready: () => shows("Send the 34 winter storage invoices?"),
  },
  {
    name: "ask-bare",
    path: "/inbox?inboxItem=bakery-hub/preorder-close",
    options: { space: "bakery" },
    ready: () => shows("When do Saturday pre-orders close?"),
  },
  {
    name: "focus-approval",
    path: requestPath("calendar-migrate"),
    ready: async () => {
      await showsPlace();
      await shows("node scripts/move-bookings.ts --from old --to new");
    },
  },
  {
    name: "focus-question",
    path: requestPath("crane-schedule"),
    ready: async () => {
      await showsPlace();
      await shows(/both need the slipway on Saturday/);
    },
  },
  {
    name: "focus-reply",
    path: "/inbox?inboxItem=harbour-hub/storage-due-date",
    ready: async () => {
      await shows("When are the winter storage invoices due?");
      await userEvent.keyboard("r");
      await expect
        .element(page.getByRole("textbox", { name: /^Message/ }), { timeout: 10_000 })
        .toBeVisible();
    },
  },
  {
    name: "focus-conversation",
    path: "/inbox?inboxItem=harbour-hub/storage-due-date",
    ready: async () => {
      await shows("When are the winter storage invoices due?");
      await page.getByRole("button", { name: "Show full conversation" }).click();
      await expect
        .element(page.getByRole("textbox", { name: /^Message/ }), { timeout: 10_000 })
        .toBeVisible();
    },
  },
  {
    name: "focus-sent",
    path: "/inbox?inboxItem=harbour-hub/storage-due-date",
    ready: async () => {
      await shows("When are the winter storage invoices due?");
      await userEvent.keyboard("1");
      await shows(/Two weeks”/);
    },
  },
  {
    name: "focus-offline",
    path: "/inbox?inboxItem=harbour-hub/storage-due-date",
    options: {
      board: (board) =>
        JSON.parse(
          JSON.stringify(board).replaceAll(
            `t3-thread://v2/${ENVIRONMENT_ID}/winter-storage`,
            "t3-thread://v2/environment-away/winter-storage",
          ),
        ),
    },
    ready: () => shows(/offline/),
  },
  {
    name: "focus-wait",
    path: "/inbox?inboxWait=true",
    options: { space: "bakery" },
    ready: () => shows(/Raise the price of the big sourdough/),
  },
  {
    name: "focus-replies",
    path: "/inbox",
    options: quiet(true),
    ready: () => shows("That's every decision for today"),
  },
  {
    name: "focus-zero",
    path: "/inbox",
    options: quiet(false),
    ready: () => shows("Inbox zero"),
  },
  {
    name: "focus-empty-space",
    path: "/inbox",
    options: { ...quiet(false), space: "library" },
    ready: () => shows("Inbox zero"),
  },
  {
    name: "focus-sidebar-closed",
    path: "/inbox?inboxItem=harbour-hub/storage-due-date",
    ready: async () => {
      await shows("When are the winter storage invoices due?");
      await page.getByRole("button", { name: /^Toggle main sidebar/ }).click();
      // Centered on the whole window once the sidebar has slid away.
      await vi.waitFor(() => {
        const { left, width } = page.getByRole("article").first().element().getBoundingClientRect();
        expect(Math.abs(left - (window.innerWidth - width) / 2)).toBeLessThan(2);
      });
    },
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
