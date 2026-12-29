// Workstreams on the synthetic world: the overview, the sidebar, the crew and its requests.
import type * as Context from "effect/Context";
import { RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

// Routes load lazily; their first transform would eat the test's timeout.
import "~/components/ChatView";
import "./InboxPage";
import {
  answerRpc,
  dispatchedCommands,
  ENVIRONMENT_ID,
  switchOffMachine,
  updateFakeThread,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { readLatestBoardSnapshot } from "./boardData";
import { readForkSettings } from "./forkSettings";
import { openWorld, WORKSHOP, worldThreadPath } from "../../test/world/fakeWorld";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the Inbox suite's harness: a fake driver for the environment's socket
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const WAIT = { timeout: 10_000 };
const under = (effort: string) => page.getByRole("list", { name: `Under ${effort}` });
const group = (name: string) => page.getByRole("region", { name, exact: true });
const card = () => page.getByRole("region", { name: /^Request from / });
/** The world with one thread changed. */
const changed =
  (id: string, change: (thread: FakeThread) => Partial<FakeThread>) =>
  (threads: ReadonlyArray<FakeThread>) =>
    threads.map((thread) => (thread.id === id ? { ...thread, ...change(thread) } : thread));
const approvals = () =>
  dispatchedCommands().filter(
    (command) => command.type.includes("approval") || command.type.includes("runtime-request"),
  );

const LANE_OF_TIDE_ALERTS: Partial<FakeThread> = {
  launchedBy: undefined,
  delegatedFrom: {
    environmentId: ENVIRONMENT_ID,
    threadId: ThreadId.make("tide-alerts"),
    title: "Tide alerts for small boats",
  },
};

/** The thread once its request is answered: at work again, with nothing asked. */
const answered = (thread: FakeThread): FakeThread => ({
  ...thread,
  working: "running",
  pendingRuntimeRequest: null,
  runtimeRequests: [],
});

describe("the overview", () => {
  it("names each lane that failed or needs the user under its effort, and opens one with a way back", async () => {
    await using world = await openWorld("/");
    await expect.element(under("Tide alerts for small boats 🌊🚤"), WAIT).toBeVisible();
    const lanes = under("Tide alerts for small boats 🌊🚤");
    await expect.element(lanes.getByText("Fill the gap in last year's readings")).toBeVisible();
    await expect.element(lanes.getByText("Failed")).toBeVisible();
    await expect.element(lanes.getByText("Needs approval")).toBeVisible();

    // What is at work stays in the state line until its effort is opened.
    const working = lanes.getByText("Compute low water for each pontoon");
    expect(working.query()).toBeNull();
    await page.getByRole("button", { name: /more under Tide alerts/ }).click();
    await expect.element(working).toBeVisible();
    await page.getByRole("button", { name: /^Show fewer under Tide alerts/ }).click();
    await expect.poll(() => working.query()).toBeNull();

    await lanes.getByRole("button", { name: /^Fill the gap/ }).click();
    await vi.waitFor(() =>
      expect(world.router.state.location.pathname).toBe(worldThreadPath("tides-backfill")),
    );
    await expect.element(page.getByRole("button", { name: "Settle", exact: true })).toBeVisible();
    await page.getByRole("button", { name: /^Back to Tide alerts/ }).click();
    await vi.waitFor(() =>
      expect(world.router.state.location.pathname).toBe(worldThreadPath("tide-alerts")),
    );
  });

  it("finds a failed lane on another machine, and its parent, from where the app lands", async () => {
    await using world = await openWorld("/", {
      workshop: true,
      threads: changed("tides-backfill", () => ({ machine: WORKSHOP, ...LANE_OF_TIDE_ALERTS })),
    });
    const lanes = under("Tide alerts for small boats 🌊🚤");
    const lane = lanes.getByRole("button", { name: /^Fill the gap/ });
    await expect.element(lane, WAIT).toBeVisible();
    await expect.poll(() => lane.element().textContent, WAIT).toContain("Workshop");
    await lane.click();
    await vi.waitFor(() =>
      expect(world.router.state.location.pathname).toBe(`/${WORKSHOP}/tides-backfill`),
    );
    await page.getByRole("button", { name: /^Back to Tide alerts/ }).click();
    await vi.waitFor(() =>
      expect(world.router.state.location.pathname).toBe(worldThreadPath("tide-alerts")),
    );
  });

  it("keeps an offline machine's failed lane in sight and says its machine is off", async () => {
    await using _world = await openWorld("/", {
      workshop: true,
      threads: changed("tides-backfill", () => ({ machine: WORKSHOP, ...LANE_OF_TIDE_ALERTS })),
    });
    const lane = under("Tide alerts for small boats 🌊🚤").getByRole("button", {
      name: /^Fill the gap/,
    });
    await expect.element(lane.getByText("Workshop", { exact: true }), WAIT).toBeVisible();
    switchOffMachine(WORKSHOP);
    await expect.element(lane.getByText("Offline"), WAIT).toBeVisible();
    await expect.element(lane.getByText("Failed")).toBeVisible();
  });

  it("leaves a settled effort's failed lane open and in sight", async () => {
    await using _world = await openWorld("/");
    const settled = () =>
      dispatchedCommands().flatMap((command) =>
        command.type === "thread.settle" ? [command.threadId as string] : [],
      );
    await expect.element(under("Tide alerts for small boats 🌊🚤"), WAIT).toBeVisible();
    await page
      .getByRole("button", { name: "More for Tide alerts for small boats 🌊🚤" })
      .click({ force: true });
    await page.getByRole("menuitem", { name: "Settle" }).click();
    // The finished lanes go along; the failed one and the one that asks stay.
    await vi.waitFor(() => expect(settled()).toContain("tides-timezone"));
    expect(settled()).toContain("tide-alerts");
    expect(settled()).not.toContain("tides-backfill");
    expect(settled()).not.toContain("tides-station");
    await expect.element(page.getByText(/stayed open/).first(), WAIT).toBeVisible();
    await expect.element(page.getByRole("button", { name: /^Fill the gap/ }).first()).toBeVisible();
  });

  it.each([
    { left: "its desk's thread", gone: ["crane-schedule"] },
    { left: "no thread", gone: ["crane-schedule", "harbour-desk"] },
  ])("snoozes nothing once an ask's thread is gone, with $left left", async ({ gone }) => {
    // Its machine says it holds no such thread; without word from it the ask keeps its thread.
    using _titles = answerRpc(ORCHESTRATION_V2_WS_METHODS.getThreadTitles, () =>
      Effect.succeed({}),
    );
    await using _world = await openWorld(
      "/inbox?inboxTab=workstreams&inboxItem=harbour-hub/crane-or-regatta",
      {
        layout: "split",
        threads: (threads) =>
          threads.map((thread) =>
            gone.includes(thread.id) ? { ...thread, deleted: true } : thread,
          ),
      },
    );
    await page.getByRole("button", { name: "Snooze", exact: true }).first().click(WAIT);
    await page.getByRole("menuitem", { name: "No wake time" }).click();
    await expect.element(page.getByText(/This ask's thread is gone\./), WAIT).toBeVisible();
    expect(dispatchedCommands().filter(({ type }) => type === "message.dispatch")).toEqual([]);
  });

  it("keeps lanes whose parent is gone, as Unlinked in their project", async () => {
    await using _world = await openWorld("/inbox?inboxTab=workstreams", {
      threads: (threads) => threads.filter((thread) => thread.id !== "tide-alerts"),
    });
    await expect
      .element(page.getByRole("button", { name: /^Fill the gap/ }).first(), WAIT)
      .toBeVisible();
    await expect
      .element(group("Unlinked in tide-tables").getByText("Compute low water for each pontoon"))
      .toBeVisible();
  });

  it("keeps an answer being typed through a Space switch and back", async () => {
    await using world = await openWorld(
      "/inbox?inboxTab=workstreams&inboxItem=harbour-hub/double-booking",
      { layout: "split" },
    );
    const composer = page.getByRole("textbox", { name: /^Message / }).first();
    await composer.click(WAIT);
    await userEvent.keyboard("Keep the first booking");
    const space = (name: RegExp) =>
      page.getByRole("navigation", { name: "Spaces" }).getByRole("button", { name });
    await space(/^Bakery/).click();
    await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("bakery"));
    // A Space not shown before keeps what is open until something of its own is picked.
    await page
      .getByRole("navigation", { name: "Inbox sections" })
      .getByRole("button", { name: /^Workstreams/ })
      .click();
    await vi.waitFor(() => expect(world.router.state.location.search.inboxItem).toBeUndefined());
    await space(/^Harbour/).click();
    await vi.waitFor(() =>
      expect(world.router.state.location.search.inboxItem).toBe("harbour-hub/double-booking"),
    );
    await expect
      .element(page.getByRole("textbox", { name: /^Message / }).first(), WAIT)
      .toMatchTextContent("Keep the first booking");
  });

  it("keeps an answer back, with its words, when the ask changed since a Board read long ago", async () => {
    let item: { readonly id: string; ask: string } | undefined;
    await using world = await openWorld(
      "/inbox?inboxTab=workstreams&inboxItem=harbour-hub/double-booking",
      {
        layout: "split",
        board: (board) => {
          item = board.desks
            .flatMap((desk): ReadonlyArray<NonNullable<typeof item>> => desk.items)
            .find(({ id }) => id === "double-booking");
          return board;
        },
      },
    );
    const composer = page.getByRole("textbox", { name: /^Message / }).first();
    await composer.click(WAIT);
    await userEvent.keyboard("Keep the first booking");
    item!.ask = "Who keeps the berth when three boats booked the same night?";
    vi.setSystemTime(world.now + 120_000);
    try {
      await userEvent.keyboard("{Enter}");
      await expect
        .element(page.getByText("This ask changed.", { exact: false }), WAIT)
        .toBeVisible();
    } finally {
      vi.useRealTimers();
    }
    await expect
      .element(page.getByRole("textbox", { name: /^Message / }).first(), WAIT)
      .toMatchTextContent("Keep the first booking");
    await expect.element(page.getByText(/three boats booked/).first(), WAIT).toBeVisible();
    expect(dispatchedCommands().filter(({ type }) => type === "message.dispatch")).toEqual([]);
  });

  it("reads a Board again after a failed read, however recent the good one before it", async () => {
    let down = false;
    let item: { readonly id: string; ask: string } | undefined;
    await using world = await openWorld(
      "/inbox?inboxTab=workstreams&inboxItem=harbour-hub/double-booking",
      {
        layout: "split",
        board: (board) => {
          item = board.desks
            .flatMap((desk): ReadonlyArray<NonNullable<typeof item>> => desk.items)
            .find(({ id }) => id === "double-booking");
          return () => (down ? "no Board" : board);
        },
      },
    );
    const composer = page.getByRole("textbox", { name: /^Message / }).first();
    await composer.click(WAIT);
    await userEvent.keyboard("Keep the first booking");
    vi.setSystemTime(world.now + 10_000);
    try {
      down = true;
      window.dispatchEvent(new Event("focus"));
      await vi.waitFor(() => expect(readLatestBoardSnapshot().failed).not.toEqual([]), WAIT);
      down = false;
      item!.ask = "Who keeps the berth when three boats booked the same night?";
      await userEvent.keyboard("{Enter}");
      await expect
        .element(page.getByText("This ask changed.", { exact: false }), WAIT)
        .toBeVisible();
    } finally {
      vi.useRealTimers();
    }
    expect(dispatchedCommands().filter(({ type }) => type === "message.dispatch")).toEqual([]);
  });

  it("keeps an answer back when the bot wrote again since the ask was read", async () => {
    let item: { readonly id: string; turn?: string; turns?: ReadonlyArray<unknown> } | undefined;
    await using world = await openWorld(
      "/inbox?inboxTab=workstreams&inboxItem=harbour-hub/double-booking",
      {
        layout: "split",
        board: (board) => {
          item = board.desks
            .flatMap((desk): ReadonlyArray<NonNullable<typeof item>> => desk.items)
            .find(({ id }) => id === "double-booking");
          return board;
        },
      },
    );
    const composer = page.getByRole("textbox", { name: /^Message / }).first();
    await composer.click(WAIT);
    await userEvent.keyboard("Keep the first booking");
    item!.turn = "josh";
    item!.turns = [
      {
        at: new Date(world.now + 60_000).toISOString(),
        by: "bot",
        kind: "reply",
        text: "Should the office call the second skipper instead?",
      },
    ];
    vi.setSystemTime(world.now + 120_000);
    try {
      await userEvent.keyboard("{Enter}");
      await expect
        .element(page.getByText("This ask changed.", { exact: false }), WAIT)
        .toBeVisible();
    } finally {
      vi.useRealTimers();
    }
    expect(dispatchedCommands().filter(({ type }) => type === "message.dispatch")).toEqual([]);
  });

  it("finds a lane by search and leaves only its effort", async () => {
    await using _world = await openWorld("/inbox?inboxTab=workstreams");
    await expect.element(under("Berth booking calendar"), WAIT).toBeVisible();
    await page.getByRole("searchbox", { name: "Search the list" }).fill("paper logbook");
    await expect
      .element(under("Berth booking calendar").getByText("Import the paper logbook"))
      .toBeVisible();
    await expect.element(under("Berth booking calendar")).toBeVisible();
    await expect.poll(() => under("Winter storage invoices").query()).toBeNull();
  });

  it("puts agents' threads without a launcher in a group of their own", async () => {
    await using _world = await openWorld("/inbox?inboxTab=workstreams", {
      threads: changed("tides-low-water", (thread) => ({
        launchedBy: undefined,
        items: thread.items.slice(1),
        shell: {
          ...thread.shell,
          createdBy: "agent",
          creationSource: "mcp",
          latestUserAuthoredMessageAt: null,
        },
      })),
    });
    await expect
      .element(
        group("Unlinked in tide-tables").getByText("Compute low water for each pontoon"),
        WAIT,
      )
      .toBeVisible();
  });
});

describe("the crew", () => {
  it("shows needs you and failed first, keeps finished folded, and opens a lane beside its parent", async () => {
    await using world = await openWorld(worldThreadPath("berth-calendar"));
    await page.getByRole("button", { name: /^Crew/ }).click(WAIT);
    const panel = page.elementLocator(
      await vi.waitFor(() => {
        const found = document.querySelector<HTMLElement>("[data-crew-panel]");
        expect(found).not.toBeNull();
        return found!;
      }),
    );
    await expect.element(panel.getByRole("list", { name: "Failed" })).toBeVisible();
    expect(
      [...panel.element().querySelectorAll("h3")].map((heading) => heading.textContent),
    ).toEqual(["Needs you", "Failed", "Working", "Pull requests"]);
    await expect
      .element(panel.getByRole("button", { name: /^Finished/ }))
      .toHaveAttribute("aria-expanded", "false");

    await panel.getByRole("button", { name: /^Import the paper logbook/ }).click();
    await expect.element(page.getByRole("button", { name: "Back to crew" }), WAIT).toBeVisible();
    expect(world.router.state.location.pathname).toBe(worldThreadPath("berth-calendar"));
    await page.getByRole("button", { name: "Back to crew" }).click();
    await expect.element(page.getByRole("list", { name: "Failed" })).toBeVisible();
  });
});

describe("a child's request", () => {
  it("shows the whole command, answers it once on a double click, and moves on to the next", async () => {
    let lane: FakeThread | undefined;
    await using _world = await openWorld(worldThreadPath("berth-calendar"), {
      threads: (threads) => {
        lane = threads.find((thread) => thread.id === "calendar-migrate");
        return threads;
      },
    });
    await expect.element(card().getByText("1 of 2"), WAIT).toBeVisible();
    // The oldest first: the question, then the command.
    await expect.element(card().getByText(/Who keeps it\?/), WAIT).toBeVisible();
    await card().getByRole("button", { name: "Next request" }).click();
    await expect
      .element(card().getByText("node scripts/move-bookings.ts --from old --to new"), WAIT)
      .toBeVisible();
    expect(card().element().contains(document.activeElement)).toBe(false);

    await card()
      .getByRole("button", { name: /^Approve/ })
      .first()
      .dblClick();
    await vi.waitFor(() => expect(approvals()).toHaveLength(1));
    expect(approvals()[0]).toMatchObject({
      threadId: "calendar-migrate",
      requestId: "calendar-migrate-request",
    });
    updateFakeThread(answered(lane!), { detail: true });
    await expect.element(card().getByText(/Who keeps it\?/), WAIT).toBeVisible();
    await expect.poll(() => card().getByText("1 of 2").query()).toBeNull();
    expect(approvals()).toHaveLength(1);
  });

  it("takes one answer from its card and from the lane open beside it", async () => {
    await using _world = await openWorld(worldThreadPath("berth-calendar"));
    await card().getByRole("button", { name: "Next request" }).click(WAIT);
    await page.getByRole("button", { name: /^Crew/ }).click(WAIT);
    await page
      .getByRole("list", { name: "Needs you" })
      .getByRole("button", { name: /^Move the old bookings/ })
      .click(WAIT);
    await expect.element(page.getByRole("button", { name: "Back to crew" }), WAIT).toBeVisible();
    const approve = page.getByRole("button", { name: /^Approve/ });
    const surfaces = () => document.querySelectorAll('[data-v2-item-type="approval_request"]');
    await vi.waitFor(() => expect(surfaces().length).toBeGreaterThan(1), WAIT);
    await approve.first().click();
    await vi.waitFor(() => expect(approvals()).toHaveLength(1));
    // Both show it taken, so neither offers a second answer.
    for (const surface of surfaces()) {
      for (const button of page
        .elementLocator(surface)
        .getByRole("button", { name: /^Approve/ })
        .elements()) {
        expect(button).toBeDisabled();
      }
    }
    expect(approvals()).toHaveLength(1);
  });

  it("says what an option means under it, as its description", async () => {
    await using _world = await openWorld(worldThreadPath("berth-calendar"));
    await expect
      .element(card().getByRole("button", { name: "Yes, go ahead" }), WAIT)
      .toHaveAccessibleDescription("The usual way");
  });

  it("offers no approval for a request that doesn't say what it would do", async () => {
    await using world = await openWorld(worldThreadPath("berth-calendar"), {
      threads: changed("calendar-migrate", (thread) => ({
        items: thread.items.map((item) =>
          item.type === "approval_request" ? { ...item, prompt: undefined } : item,
        ) as FakeThread["items"],
      })),
    });
    await card().getByRole("button", { name: "Next request" }).click(WAIT);
    await expect.element(card().getByText(/doesn't say what it would do/), WAIT).toBeVisible();
    expect(
      card()
        .getByRole("button", { name: /^Approve/ })
        .query(),
    ).toBeNull();
    await card().getByRole("button", { name: "Open thread" }).click();
    await vi.waitFor(() =>
      expect(
        world.router.state.location.pathname === worldThreadPath("calendar-migrate") ||
          page.getByRole("button", { name: "Back to crew" }).query() !== null,
      ).toBe(true),
    );
  });

  it("shows a lane's next request in place of one answered elsewhere", async () => {
    let lane: FakeThread | undefined;
    await using _world = await openWorld(worldThreadPath("berth-calendar"), {
      threads: (threads) => {
        lane = threads.find((thread) => thread.id === "calendar-migrate");
        return threads;
      },
    });
    await card().getByRole("button", { name: "Next request" }).click(WAIT);
    await expect
      .element(card().getByText("--from old --to new", { exact: false }), WAIT)
      .toBeVisible();
    const id = RuntimeRequestId.make("calendar-migrate-second");
    updateFakeThread(
      {
        ...lane!,
        pendingRuntimeRequest: { ...lane!.pendingRuntimeRequest!, id },
        runtimeRequests: lane!.runtimeRequests!.map((request) => ({ ...request, id })),
        items: lane!.items.map((item) =>
          item.type === "approval_request"
            ? { ...item, requestId: id, prompt: "node scripts/drop-old-table.ts" }
            : item,
        ),
      },
      { detail: true },
    );
    await expect.element(card().getByText("node scripts/drop-old-table.ts"), WAIT).toBeVisible();
    await card()
      .getByRole("button", { name: /^Approve/ })
      .first()
      .click();
    await vi.waitFor(() => expect(approvals()).toHaveLength(1));
    expect(approvals()[0]).toMatchObject({ requestId: "calendar-migrate-second" });
  });

  it("answers once while the key is held down", async () => {
    await using _world = await openWorld(worldThreadPath("berth-calendar"));
    await card().getByRole("button", { name: "Next request" }).click(WAIT);
    const approve = card()
      .getByRole("button", { name: /^Approve/ })
      .first();
    await expect.element(approve, WAIT).toBeVisible();
    (approve.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter>4/}");
    await vi.waitFor(() => expect(approvals()).toHaveLength(1));
    expect(approvals()[0]).toMatchObject({
      threadId: "calendar-migrate",
      requestId: "calendar-migrate-request",
    });
  });
});
