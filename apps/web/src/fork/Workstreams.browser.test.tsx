// Workstreams on the synthetic world: the overview, the sidebar, the crew and its requests.
import type * as Context from "effect/Context";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

// Routes load lazily; their first transform would eat the test's timeout.
import "~/components/ChatView";
import "./InboxPage";
import {
  dispatchedCommands,
  ENVIRONMENT_ID,
  updateFakeThread,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { connectWorkshop, openWorld, WORKSHOP, worldThreadPath } from "../../test/world/fakeWorld";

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
const approvals = () =>
  dispatchedCommands().filter(
    (command) => command.type.includes("approval") || command.type.includes("runtime-request"),
  );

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

    await lanes.getByRole("button", { name: /^Fill the gap/ }).click();
    await vi.waitFor(() =>
      expect(world.router.state.location.pathname).toBe(worldThreadPath("tides-backfill")),
    );
    await page.getByRole("button", { name: /^Back to Tide alerts/ }).click();
    await vi.waitFor(() =>
      expect(world.router.state.location.pathname).toBe(worldThreadPath("tide-alerts")),
    );
  });

  it("finds a failed lane on another machine, and its parent, from where the app lands", async () => {
    await using world = await openWorld("/", {
      threads: (threads) =>
        threads.map((thread) =>
          thread.id === "tides-backfill"
            ? {
                ...thread,
                machine: WORKSHOP,
                launchedBy: undefined,
                delegatedFrom: {
                  environmentId: ENVIRONMENT_ID,
                  threadId: ThreadId.make("tide-alerts"),
                  title: "Tide alerts for small boats",
                },
              }
            : thread,
        ) as ReadonlyArray<FakeThread>,
    });
    await using _workshop = await connectWorkshop();
    const lanes = under("Tide alerts for small boats 🌊🚤");
    const lane = lanes.getByRole("button", { name: /^Fill the gap/ });
    await expect.element(lane, WAIT).toBeVisible();
    await expect.element(lane.getByText("Workshop")).toBeVisible();
    await lane.click();
    await vi.waitFor(() =>
      expect(world.router.state.location.pathname).toBe(`/${WORKSHOP}/tides-backfill`),
    );
    await page.getByRole("button", { name: /^Back to Tide alerts/ }).click();
    await vi.waitFor(() =>
      expect(world.router.state.location.pathname).toBe(worldThreadPath("tide-alerts")),
    );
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
      threads: (threads) =>
        threads.map((thread) =>
          thread.id === "tides-low-water"
            ? {
                ...thread,
                launchedBy: undefined,
                items: thread.items.slice(1),
                shell: {
                  ...thread.shell,
                  createdBy: "agent",
                  creationSource: "mcp",
                  latestUserAuthoredMessageAt: null,
                },
              }
            : thread,
        ) as ReadonlyArray<FakeThread>,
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
    expect(approvals()[0]).toMatchObject({ threadId: "calendar-migrate" });
    updateFakeThread(answered(lane!), { detail: true });
    await expect.element(card().getByText(/Who keeps it\?/), WAIT).toBeVisible();
    await expect.poll(() => card().getByText("1 of 2").query()).toBeNull();
    expect(approvals()).toHaveLength(1);
  });
});
