import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import {
  DEFAULT_RESOLVED_KEYBINDINGS,
  compileResolvedKeybindingsConfig,
} from "@t3tools/shared/keybindings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
import { Dialog, DialogPopup, DialogTitle } from "~/components/ui/dialog";
// Routes load lazily; their first transform would eat the test's timeout.
import "~/components/ChatView";
import "./BoardPage";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";
import { boardPanelHostRef } from "./boardPanels";
import { openBoardPanel, useBoardPanelStore } from "./boardPanelStore";
import { updateForkSettings } from "./forkSettings";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

// One environment for the file: the app keeps its connection between tests.
const THREAD = threadWithHistory("thread-b", 1);
const DESK_THREAD = threadWithHistory("thread-desk", 1);
// A user binding on ⌘Enter while the panel is open, which Board rows must leave alone.
const BASE_KEYBINDINGS = [
  ...DEFAULT_RESOLVED_KEYBINDINGS,
  ...compileResolvedKeybindingsConfig([
    { key: "mod+enter", command: "rightPanel.toggle", when: "rightPanelOpen" },
  ]),
];
installFakeEnvironment([THREAD, DESK_THREAD], {
  keybindings: BASE_KEYBINDINGS,
});

async function mountBoard() {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(createMemoryHistory({ initialEntries: ["/board"] }));
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  return { app, router };
}

const tabButtons = () => [
  ...document.querySelectorAll('[role="tablist"][aria-label="Board panel tabs"] [role="tab"]'),
];
const tabs = () => tabButtons().map((tab) => tab.textContent);
const activeTab = () =>
  tabButtons().find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent;
const footerLabels = () =>
  [...document.querySelectorAll('[data-sidebar="footer"] button[aria-label]')].map((button) =>
    button.getAttribute("aria-label"),
  );

it("shows a thread and its pull requests in the Board's right panel, with T3's panel shortcuts", async () => {
  const thread = THREAD;
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  updateForkSettings({ boardEnabled: true });
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  const { app, router } = await mountBoard();
  await using _app = app;

  await expect.element(page.getByRole("button", { name: /^Board/ })).toBeVisible();
  await expect.element(page.getByText(`Thread ${thread.id}`).first()).toBeVisible();
  // Upstream's footer keeps its own pages; the Board's row sits at the top of the sidebar instead.
  expect(footerLabels()).toEqual(expect.arrayContaining(["Settings", "Usage"]));
  expect(footerLabels()).not.toContain("Board");
  const toggle = page.getByRole("button", { name: "Toggle right panel" });
  await expect.element(toggle).toBeDisabled();
  const historyLength = router.history.length;

  const selection = { kind: "thread", environmentId: ENVIRONMENT_ID, threadId: thread.id } as const;
  await act(() => openBoardPanel(selection));
  await vi.waitFor(() => expect(tabs()).toEqual([`Thread ${thread.id}`]));
  await expect.element(toggle).toHaveAttribute("aria-pressed", "true");

  // A pull request link clicked in the thread lands in the selection's panel entry.
  const hostRef = boardPanelHostRef(ENVIRONMENT_ID, selection);
  await act(() =>
    useRightPanelStore.getState().openPullRequest(hostRef, {
      projectId: PROJECT_ID,
      repository: "acme/app",
      number: 42,
    }),
  );
  await vi.waitFor(() => expect(tabs()).toEqual([`Thread ${thread.id}`, "#42"]));
  expect(activeTab()).toBe("#42");

  await userEvent.keyboard("{Control>}{Alt>}1{/Alt}{/Control}");
  await vi.waitFor(() => expect(activeTab()).toBe(`Thread ${thread.id}`));
  // Next/previous tab bind only in the desktop app (upstream's `isDesktop` rule); 9 is the last tab.
  await userEvent.keyboard("{Control>}{Alt>}9{/Alt}{/Control}");
  await vi.waitFor(() => expect(activeTab()).toBe("#42"));

  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(useBoardPanelStore.getState().open).toBe(false));
  await expect.element(toggle).toHaveAttribute("aria-pressed", "false");

  // Reopens what it showed.
  await userEvent.keyboard("{Control>}{Alt>}b{/Alt}{/Control}");
  await vi.waitFor(() => expect(useBoardPanelStore.getState().open).toBe(true));
  await vi.waitFor(() => expect(activeTab()).toBe("#42"));

  await toggle.click();
  await vi.waitFor(() => expect(useBoardPanelStore.getState().open).toBe(false));
  expect(router.history.length).toBe(historyLength);
  expect(router.state.location.pathname).toBe("/board");
});

it("leaves the Board's row out of the sidebar when this Mac turns it off", async () => {
  updateForkSettings({ boardEnabled: false });
  using _restore = { [Symbol.dispose]: () => updateForkSettings({ boardEnabled: true }) };
  const { app, router: labsRouter } = await mountBoard();
  await using _app = app;
  await expect.element(page.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
  expect(page.getByRole("button", { name: /^Board/ }).elements()).toHaveLength(0);
  await act(() => labsRouter.navigate({ to: "/settings/labs" }));
  await expect
    .element(page.getByRole("switch", { name: "Show the Board in the sidebar" }))
    .not.toBeChecked();
});

it("opens a Board item's details beside the board and its desk's thread in one click", async () => {
  const environmentFetch = globalThis.fetch;
  const board = {
    built: "2026-11-25T10:00:00-06:00",
    desks: [
      {
        // Named after the fake environment's project, so its thread is the desk's bot chat.
        name: "Render scenarios",
        slug: "render",
        items: [
          {
            id: "shipBoardPanel",
            type: "decide",
            ask: "Ship the Board panel?",
            when: "now",
            body: "The panel now matches T3's own.",
          },
        ],
        rows: [],
        today: [],
        errors: [],
      },
    ],
  };
  globalThis.fetch = async (input, init) =>
    String(input instanceof Request ? input.url : input) === "https://board.test/data.json"
      ? new Response(JSON.stringify(board), { headers: { "content-type": "application/json" } })
      : environmentFetch(input, init);
  using _fetch = { [Symbol.dispose]: () => void (globalThis.fetch = environmentFetch) };
  updateForkSettings({ boardUrl: "https://board.test/data.json" });
  using _board = { [Symbol.dispose]: () => void updateForkSettings({ boardUrl: "" }) };
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  const { app, router } = await mountBoard();
  await using _app = app;

  await expect.element(page.getByText(`Thread ${DESK_THREAD.id}`).first()).toBeVisible();
  const row = page.getByRole("button", { name: /Ship the Board panel\?/ });
  await expect.element(row).toBeVisible();
  // The row's quick action, shown on hover.
  await expect
    .element(page.getByRole("button", { name: "Open in Render scenarios" }).first())
    .toBeInTheDocument();

  await row.click();
  await vi.waitFor(() => expect(tabs()).toEqual(["Details", "Bot chat"]));
  expect(activeTab()).toBe("Details");
  await expect.element(page.getByText("The panel now matches T3's own.")).toBeVisible();
  await row.hover();
  await expect
    .element(page.getByRole("button", { name: "Open in Render scenarios" }).last())
    .toBeVisible();

  // Both threads share the project, so the desk's thread is whichever the desk lookup picks.
  await userEvent.click(row, { modifiers: ["Control"] });
  await vi.waitFor(() =>
    expect([THREAD.id, DESK_THREAD.id].map((id) => `/${ENVIRONMENT_ID}/${id}`)).toContain(
      router.state.location.pathname,
    ),
  );
});

it("groups ready items under Needs me and keeps every count in step", async () => {
  const environmentFetch = globalThis.fetch;
  const item = (id: string, type: string, when: string, banner?: string) => ({
    id,
    type,
    ask: `Ask about ${id}`,
    when,
    body: "",
    ...(banner === undefined ? {} : { banner }),
  });
  const desk = (name: string, slug: string, items: ReadonlyArray<object>) => ({
    name,
    slug,
    items,
    rows: [],
    today: [],
    errors: [],
  });
  const board = {
    built: "2026-11-25T10:00:00-06:00",
    desks: [
      desk("Chief", "chief", [
        item("renewDomain", "do", "now"),
        item("pickFlight", "decide", "anytime"),
      ]),
      desk("Eagle Eye", "eagle", [
        item("sendInvoice", "send", "now"),
        item("reviewPr", "decide", "now"),
        item("waitZach", "do", "now", "waiting on Zach"),
        item("someday", "do", "later"),
      ]),
      desk("Mortie", "mortie", [item("inspect", "do", "now", "after closing")]),
    ],
  };
  globalThis.fetch = async (input, init) =>
    String(input instanceof Request ? input.url : input) === "https://board.test/data.json"
      ? new Response(JSON.stringify(board), { headers: { "content-type": "application/json" } })
      : environmentFetch(input, init);
  using _fetch = { [Symbol.dispose]: () => void (globalThis.fetch = environmentFetch) };
  updateForkSettings({ boardUrl: "https://board.test/data.json" });
  using _board = { [Symbol.dispose]: () => void updateForkSettings({ boardUrl: "" }) };
  using _grouping = {
    [Symbol.dispose]: () => localStorage.removeItem("t3code:fork:board-grouping"),
  };
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  const { app } = await mountBoard();
  await using _app = app;

  await expect.element(page.getByText("Ask about renewDomain")).toBeVisible();
  const itemRows = () =>
    [...document.querySelectorAll("button")].filter((button) =>
      button.textContent?.startsWith("Ask about"),
    );
  // Labels and counts sit in separate elements with no text between them.
  const text = (element: Element | null | undefined) => element?.textContent?.replace(/\s+/g, "");
  // Needs me lists exactly its count; Not ready and Later stay folded below it.
  await vi.waitFor(() => expect(itemRows()).toHaveLength(4));
  const heading = [...document.querySelectorAll("h2")].find((h2) =>
    h2.textContent?.startsWith("Needs me"),
  );
  expect(text(heading)).toBe("Needsme4");
  await expect.element(page.getByRole("button", { name: "Board, 4 need you" })).toBeVisible();
  const chips = page.getByRole("group", { name: "Filter by bot" });
  expect(
    [...chips.element().querySelectorAll('[data-slot="toggle"]')]
      .slice(1)
      .map((chip) => text(chip)),
  ).toEqual(["Chief2", "EagleEye2", "Mortie0"]);
  const notReady = page.getByRole("button", { name: /^Not ready/ });
  await expect.element(notReady).toHaveAttribute("aria-expanded", "false");
  await expect.element(page.getByRole("button", { name: /^Later/ })).toBeVisible();

  // Priority by default: Do now, then Anytime, with the priority beside the item's type.
  const groups = () =>
    [...document.querySelectorAll('[role="group"] > h3')].map((header) => text(header));
  await vi.waitFor(() => expect(groups()).toEqual(["Donow3", "Anytime1"]));
  const renew = itemRows().find((row) => row.textContent?.includes("renewDomain"))!;
  expect(text(renew)).toBe("AskaboutrenewDomainChiefDoDonowrenewDomain");

  // Desks that don't tag their items get no domain or label chips and no Domain grouping.
  expect(page.getByRole("group", { name: "Filter by domain" }).elements()).toHaveLength(0);
  expect(page.getByRole("group", { name: "Filter by label" }).elements()).toHaveLength(0);
  const pickGrouping = async (name: string) => {
    await page.getByRole("button", { name: /^Group:/ }).click();
    await page.getByRole("menuitemradio", { name }).click();
  };
  await page.getByRole("button", { name: /^Group:/ }).click();
  await expect.element(page.getByRole("menuitemradio", { name: "Type" })).toBeVisible();
  expect(page.getByRole("menuitemradio", { name: "Domain" }).elements()).toHaveLength(0);
  await userEvent.keyboard("{Escape}");
  await pickGrouping("Type");
  await vi.waitFor(() => expect(groups()).toEqual(["Send1", "Decide2", "Do1"]));
  await pickGrouping("Bot");
  await vi.waitFor(() => expect(groups()).toEqual(["Chief2", "EagleEye2"]));
  expect(localStorage.getItem("t3code:fork:board-grouping")).toBe('"bot"');
  await pickGrouping("Flat");
  await vi.waitFor(() => expect(groups()).toEqual([]));
  expect(itemRows()).toHaveLength(4);

  await notReady.click();
  await vi.waitFor(() => expect(itemRows()).toHaveLength(6));

  await page.getByRole("button", { name: /^View:/ }).click();
  const needsMe = page.getByRole("menuitemradio", { name: /^Needs me/ });
  await vi.waitFor(() => expect(text(needsMe.element())).toBe("Needsme4"));
  await needsMe.click();
  await expect.element(page.getByRole("button", { name: /^View:\s*Needs me/ })).toBeVisible();
});

it("opens the Board tab beside a thread from the sidebar, ⌥⇧⌘B and the panel's + menu", async () => {
  const environmentFetch = globalThis.fetch;
  const board = {
    built: "2026-11-28T08:00:00-06:00",
    desks: [
      {
        // Its slug is the fake project's folder, so the open thread is this desk's.
        name: "Render scenarios",
        slug: "render",
        items: [{ id: "shipBoardTab", type: "decide", ask: "Ship the Board tab?", when: "now" }],
        rows: [],
        today: [],
        errors: [],
      },
      {
        name: "Chief",
        slug: "chief",
        items: [{ id: "renewDomain", type: "do", ask: "Renew the domain?", when: "now" }],
        rows: [],
        today: [],
        errors: [],
      },
    ],
  };
  globalThis.fetch = async (input, init) =>
    String(input instanceof Request ? input.url : input) === "https://board.test/data.json"
      ? new Response(JSON.stringify(board), { headers: { "content-type": "application/json" } })
      : environmentFetch(input, init);
  using _fetch = { [Symbol.dispose]: () => void (globalThis.fetch = environmentFetch) };
  updateForkSettings({
    boardUrl: "https://board.test/data.json",
    boardEnabled: true,
  });
  using _board = { [Symbol.dispose]: () => void updateForkSettings({ boardUrl: "" }) };
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  useRightPanelStore.setState({
    byThreadKey: {},
    threadPanelVisibilityByThreadKey: {},
    userActionRevisionByThreadKey: {},
    closeRevisionByThreadKey: {},
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const threadPath = `/${ENVIRONMENT_ID}/${THREAD.id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [threadPath] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const threadRef = { environmentId: ENVIRONMENT_ID, threadId: THREAD.id };
  const panel = () => useRightPanelStore.getState().byThreadKey[`${ENVIRONMENT_ID}:${THREAD.id}`];
  // The tab strip's Board tab shares the name; the sidebar's carries the count.
  const boardButton = page.getByRole("button", { name: "Board, 2 need you" });

  await expect.element(boardButton).toBeVisible();
  await boardButton.click();
  await vi.waitFor(() => expect(panel()?.activeSurfaceId).toBe("board"));
  expect(router.state.location.pathname).toBe(threadPath);
  // The thread's own desk first; the other desk waits behind All.
  await expect.element(page.getByRole("button", { name: /Ship the Board tab\?/ })).toBeVisible();
  expect(page.getByRole("button", { name: /Renew the domain\?/ }).elements()).toHaveLength(0);
  await expect.element(boardButton).toHaveAttribute("data-active", "true");

  await userEvent.keyboard("{Meta>}{Alt>}{Shift>}b{/Shift}{/Alt}{/Meta}");
  await vi.waitFor(() => expect(panel()?.isOpen).toBe(false));
  await expect.element(boardButton).not.toHaveAttribute("data-active", "true");
  await userEvent.keyboard("{Meta>}{Alt>}{Shift>}b{/Shift}{/Alt}{/Meta}");
  await vi.waitFor(() => expect(panel()?.isOpen).toBe(true));
  expect(router.state.location.pathname).toBe(threadPath);

  // From the + menu, next to the panel's other surfaces.
  await act(() => useRightPanelStore.getState().closeSurface(threadRef, "board"));
  await act(() => useRightPanelStore.getState().open(threadRef, "files"));
  await page.getByRole("button", { name: "Add panel surface" }).click();
  await page.getByRole("menuitem", { name: /^Board/ }).click();
  await vi.waitFor(() =>
    expect(panel()?.surfaces.map((surface) => surface.id)).toEqual(["files", "board"]),
  );
  expect(panel()?.activeSurfaceId).toBe("board");

  // Away from a thread, the button and the shortcut open the Board page.
  await act(() => router.navigate({ to: "/settings/labs" }));
  await userEvent.keyboard("{Meta>}{Alt>}{Shift>}b{/Shift}{/Alt}{/Meta}");
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/board"));
});

it("filters by domain and label, groups by domain and shows each item's tags", async () => {
  const environmentFetch = globalThis.fetch;
  const item = (id: string, domain: string | null, labels: ReadonlyArray<string>, extra = {}) => ({
    id,
    type: "do",
    ask: `Ask about ${id}`,
    when: "now",
    body: `Details for ${id}.`,
    domain,
    labels,
    ...extra,
  });
  const board = {
    built: "2026-12-02T09:00:00-06:00",
    desks: [
      {
        name: "Work",
        slug: "work",
        items: [
          item("hero", "web", ["look", "review"], { reach: 2 }),
          item("copy", "web", ["review"], { reach: 1 }),
          item("deploy", "ops", ["production"]),
          item("loose", null, []),
          item("retro", "ops", ["retro"], { when: "later" }),
        ],
        rows: [],
        today: [],
        errors: [],
        domains: [
          { slug: "web", label: "Web app", color: "#2563eb" },
          { slug: "ops", label: "Ops", color: "#64748b" },
        ],
        labels: ["review", "look", "production", "retro"],
      },
    ],
  };
  globalThis.fetch = async (input, init) =>
    String(input instanceof Request ? input.url : input) === "https://board.test/data.json"
      ? new Response(JSON.stringify(board), { headers: { "content-type": "application/json" } })
      : environmentFetch(input, init);
  using _fetch = { [Symbol.dispose]: () => void (globalThis.fetch = environmentFetch) };
  updateForkSettings({ boardUrl: "https://board.test/data.json" });
  using _board = { [Symbol.dispose]: () => void updateForkSettings({ boardUrl: "" }) };
  using _saved = {
    [Symbol.dispose]: () => {
      localStorage.removeItem("t3code:fork:board-grouping");
      localStorage.removeItem("t3code:fork:board-tag-filter");
    },
  };
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  const { app } = await mountBoard();
  await using _app = app;

  await expect.element(page.getByText("Ask about hero")).toBeVisible();
  const text = (element: Element | null | undefined) => element?.textContent?.replace(/\s+/g, "");
  const itemRows = () =>
    [...document.querySelectorAll("button")]
      .filter((button) => button.textContent?.startsWith("Ask about"))
      .map((row) => text(row));
  const chipTexts = (name: string) =>
    [...page.getByRole("group", { name }).element().querySelectorAll('[data-slot="toggle"]')].map(
      (chip) => text(chip),
    );
  const needsMeHeading = () =>
    text([...document.querySelectorAll("h2")].find((h2) => h2.textContent?.startsWith("Needs me")));

  // One desk: no bot chips, but domain and label chips counting what's ready.
  expect(page.getByRole("group", { name: "Filter by bot" }).elements()).toHaveLength(0);
  expect(chipTexts("Filter by domain")).toEqual(["Alldomains", "Webapp2", "Ops1"]);
  expect(chipTexts("Filter by label")).toEqual([
    "Alllabels",
    "#review2",
    "#look1",
    "#production1",
    "#retro0",
  ]);
  await vi.waitFor(() =>
    expect(itemRows()).toEqual([
      "AskaboutheroWorkWebappDoDonow#look#reviewhero",
      "AskaboutcopyWorkWebappDoDonow#reviewcopy",
      "AskaboutdeployWorkOpsDoDonow#productiondeploy",
      "AskaboutlooseWorkDoDonowloose",
    ]),
  );

  const domains = page.getByRole("group", { name: "Filter by domain" });
  await domains.getByRole("button", { name: /^Web app/ }).click();
  await vi.waitFor(() => expect(itemRows()).toHaveLength(2));
  expect(needsMeHeading()).toBe("Needsme2");
  await expect
    .element(domains.getByRole("button", { name: "All domains" }))
    .toHaveAttribute("aria-pressed", "false");
  expect(JSON.parse(localStorage.getItem("t3code:fork:board-tag-filter") ?? "null")).toEqual({
    domains: ["web"],
    labels: [],
  });
  // Picks add up within a row, and narrow across rows.
  await domains.getByRole("button", { name: /^Ops/ }).click();
  await vi.waitFor(() => expect(itemRows()).toHaveLength(3));
  await page
    .getByRole("group", { name: "Filter by label" })
    .getByRole("button", { name: /^#production/ })
    .click();
  await vi.waitFor(() => expect(itemRows()).toEqual([expect.stringContaining("deploy")]));
  await page
    .getByRole("group", { name: "Filter by label" })
    .getByRole("button", { name: "All labels" })
    .click();
  await domains.getByRole("button", { name: /^Ops/ }).click();
  await domains.getByRole("button", { name: /^Web app/ }).click();
  await vi.waitFor(() => expect(itemRows()).toHaveLength(4));
  await expect
    .element(domains.getByRole("button", { name: "All domains" }))
    .toHaveAttribute("aria-pressed", "true");

  // Grouped by domain, in the desk's order; rows leave out the domain their heading shows.
  await page.getByRole("button", { name: /^Group:/ }).click();
  await page.getByRole("menuitemradio", { name: "Domain" }).click();
  const groups = () =>
    [...document.querySelectorAll('[role="group"] > h3')].map((header) => text(header));
  await vi.waitFor(() => expect(groups()).toEqual(["Webapp2", "Ops1", "Other1"]));
  expect(itemRows()[0]).toBe("AskaboutheroWorkDoDonow#look#reviewhero");
  // Rows outside a domain heading keep their domain: a fold, and one domain's unheaded list.
  await page.getByRole("button", { name: /^Later/ }).click();
  await vi.waitFor(() =>
    expect(itemRows().find((row) => row?.endsWith("retro"))).toContain("WorkOps"),
  );
  await domains.getByRole("button", { name: /^Web app/ }).click();
  await vi.waitFor(() => expect(groups()).toEqual([]));
  expect(itemRows()[0]).toBe("AskaboutheroWorkWebappDoDonow#look#reviewhero");
  await domains.getByRole("button", { name: "All domains" }).click();
  await vi.waitFor(() => expect(groups()).toEqual(["Webapp2", "Ops1", "Other1"]));

  // A filter that leaves matches only in the folds says nothing matching is ready.
  await page
    .getByRole("group", { name: "Filter by label" })
    .getByRole("button", { name: /^#retro/ })
    .click();
  await expect
    .element(page.getByText("Nothing matching the filters is ready right now."))
    .toBeVisible();
  await page
    .getByRole("group", { name: "Filter by label" })
    .getByRole("button", { name: "All labels" })
    .click();

  // The open item shows its domain and labels.
  await page.getByRole("button", { name: /^Ask about hero/ }).click();
  await expect.element(page.getByText("Details for hero.")).toBeVisible();
  const details = page.getByText("Details for hero.").element().closest(".overflow-y-auto");
  expect(text(details)).toContain("WebappDoDonow#look#review");
});

it("steps through the list and open items from the keyboard, in the view's order", async () => {
  const environmentFetch = globalThis.fetch;
  const item = (id: string, when: string, banner?: string) => ({
    id,
    type: "do",
    ask: `Ask about ${id}`,
    when,
    body: `Body of ${id}.`,
    ...(banner === undefined ? {} : { banner }),
  });
  const board = {
    built: "2026-12-01T10:00:00-06:00",
    desks: [
      {
        // Named after the fake environment's project, so its items open that thread on ⌘Enter.
        name: "Render scenarios",
        slug: "render",
        items: [item("first", "now"), item("second", "now")],
        rows: [],
        today: [],
        errors: [],
      },
      {
        name: "Chief",
        slug: "chief",
        items: [item("third", "now"), item("fourth", "anytime"), item("fifth", "now", "blocked")],
        rows: [],
        today: [],
        errors: [],
      },
    ],
  };
  globalThis.fetch = async (input, init) =>
    String(input instanceof Request ? input.url : input) === "https://board.test/data.json"
      ? new Response(JSON.stringify(board), { headers: { "content-type": "application/json" } })
      : environmentFetch(input, init);
  using _fetch = { [Symbol.dispose]: () => void (globalThis.fetch = environmentFetch) };
  updateForkSettings({ boardUrl: "https://board.test/data.json" });
  using _board = { [Symbol.dispose]: () => void updateForkSettings({ boardUrl: "" }) };
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  const { app, router } = await mountBoard();
  await using _app = app;

  await expect.element(page.getByText("Ask about first")).toBeVisible();
  const focusedRow = () => document.activeElement?.getAttribute("data-board-row");
  const openKey = () => {
    const { open, selection } = useBoardPanelStore.getState();
    return open && selection?.kind === "item" ? selection.key : null;
  };
  const position = () =>
    document.querySelector('[role="group"][aria-label="Item navigation"]')?.textContent;

  // Nothing open: j/k and the arrows move focus down the list, which Enter opens.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  await userEvent.keyboard("j");
  expect(focusedRow()).toBe("render/first");
  await userEvent.keyboard("jk{ArrowDown}");
  expect(focusedRow()).toBe("render/second");
  expect(openKey()).toBeNull();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(openKey()).toBe("render/second"));
  await vi.waitFor(() => expect(position()).toMatch(/2\s*of\s*5/));

  // Open: j/k step through Needs me as listed (Do now, Anytime, then Not ready), focus following.
  await userEvent.keyboard("j");
  await vi.waitFor(() => expect(openKey()).toBe("chief/third"));
  expect(focusedRow()).toBe("chief/third");
  await page.getByRole("button", { name: "Next item" }).click();
  await vi.waitFor(() => expect(openKey()).toBe("chief/fourth"));
  // A click on the details' text, to read or select it, keeps the keys working.
  await page.getByText("Body of fourth.").click();
  await userEvent.keyboard("j");
  await vi.waitFor(() => expect(openKey()).toBe("chief/fifth"));
  await expect.element(page.getByText("Body of fifth.")).toBeVisible();
  expect(position()).toMatch(/5\s*of\s*5/);
  // The last item stops there.
  await expect
    .element(page.getByRole("button", { name: "Next item" }))
    .toHaveAttribute("aria-disabled", "true");
  await userEvent.keyboard("j");
  expect(openKey()).toBe("chief/fifth");

  // Keys typed into a field stay there.
  const field = document.createElement("input");
  document.body.append(field);
  using _field = { [Symbol.dispose]: () => field.remove() };
  field.focus();
  await userEvent.keyboard("k{ArrowUp}");
  expect(field.value).toBe("k");
  expect(openKey()).toBe("chief/fifth");

  // A dialog the Board is not inside keeps its keys.
  {
    await using _dialog = await render(
      <Dialog defaultOpen>
        <DialogPopup>
          <DialogTitle>Another action</DialogTitle>
          <button type="button">Choose an icon</button>
        </DialogPopup>
      </Dialog>,
    );
    await page.getByRole("button", { name: "Choose an icon" }).click();
    await userEvent.keyboard("k");
    expect(openKey()).toBe("chief/fifth");
  }

  // Keys from outside the list and the details, like a PR guide or the bot's chat, stay there.
  const prevented: boolean[] = [];
  const watch = (event: KeyboardEvent) => prevented.push(event.defaultPrevented);
  document.addEventListener("keydown", watch);
  using _watch = { [Symbol.dispose]: () => document.removeEventListener("keydown", watch) };
  page.getByRole("button", { name: "Close panel" }).element().focus();
  await userEvent.keyboard("k");
  expect(prevented).toEqual([false]);
  expect(openKey()).toBe("chief/fifth");

  // A view without Needs me has no items to step through.
  const pickView = async (name: RegExp) => {
    await page.getByRole("button", { name: /^View:/ }).click();
    await page.getByRole("menuitemradio", { name }).click();
  };
  await pickView(/^Today/);
  await vi.waitFor(() => expect(router.state.location.search.boardView).toBe("today"));
  await expect.element(page.getByRole("button", { name: "Previous item" })).not.toBeInTheDocument();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  await userEvent.keyboard("k");
  expect(openKey()).toBe("chief/fifth");
  await pickView(/^All/);
  await expect.element(page.getByRole("button", { name: "Previous item" })).toBeVisible();

  // Escape closes the item and puts focus back on its row.
  await page.getByRole("button", { name: "Previous item" }).click();
  await vi.waitFor(() => expect(openKey()).toBe("chief/fourth"));
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(useBoardPanelStore.getState().open).toBe(false));
  expect(focusedRow()).toBe("chief/fourth");

  // The desk's thread is known once the environment's threads load.
  await expect
    .element(page.getByRole("button", { name: "Open in Render scenarios" }).first())
    .toBeInTheDocument();
  // A key the user bound wins over a row: here ⌘Enter toggles the open panel.
  await userEvent.keyboard("kk");
  expect(focusedRow()).toBe("render/second");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(openKey()).toBe("render/second"));
  await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
  await vi.waitFor(() => expect(useBoardPanelStore.getState().open).toBe(false));
  expect(router.state.location.pathname).toBe("/board");

  // ⌘Enter on a row opens its desk's thread full screen, like ⌘-click.
  await userEvent.keyboard("k");
  expect(focusedRow()).toBe("render/first");
  await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
  await vi.waitFor(() =>
    expect([THREAD.id, DESK_THREAD.id].map((id) => `/${ENVIRONMENT_ID}/${id}`)).toContain(
      router.state.location.pathname,
    ),
  );
});

it("keeps a fold open when Escape closes the item that opened it, so focus lands on its row", async () => {
  const environmentFetch = globalThis.fetch;
  const item = (id: string, ask: string, extra: object = {}) => ({
    id,
    type: "do",
    ask,
    when: "now",
    body: `${ask} details`,
    ...extra,
  });
  const board = {
    built: "2026-12-01T10:00:00-06:00",
    desks: [
      {
        name: "Chief",
        slug: "chief",
        items: [item("first", "Ask first"), item("blocked", "Blocked", { banner: "blocked" })],
        rows: [],
        today: [],
        errors: [],
      },
    ],
  };
  globalThis.fetch = async (input, init) =>
    String(input instanceof Request ? input.url : input) === "https://board.test/data.json"
      ? new Response(JSON.stringify(board), { headers: { "content-type": "application/json" } })
      : environmentFetch(input, init);
  using _fetch = { [Symbol.dispose]: () => void (globalThis.fetch = environmentFetch) };
  updateForkSettings({ boardUrl: "https://board.test/data.json" });
  using _board = { [Symbol.dispose]: () => void updateForkSettings({ boardUrl: "" }) };
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  const { app } = await mountBoard();
  await using _app = app;

  // Not ready starts folded; Next item crosses into it and unfolds it.
  await expect
    .element(page.getByRole("button", { name: /^Not ready/ }))
    .toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: /Ask first/ }).click();
  await page.getByRole("button", { name: "Next item" }).click();
  await expect.element(page.getByText("Blocked details")).toBeVisible();
  page.getByRole("button", { name: "Next item" }).element().focus();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(useBoardPanelStore.getState().open).toBe(false));
  expect(document.activeElement?.getAttribute("data-board-row")).toBe("chief/blocked");
});

it("moves row focus at a narrow width, where the closed mobile sidebar stays mounted", async () => {
  const environmentFetch = globalThis.fetch;
  const item = (id: string) => ({ id, type: "do", ask: `Ask ${id}`, when: "now", body: id });
  const board = {
    built: "2026-12-01T10:00:00-06:00",
    desks: [
      {
        name: "Chief",
        slug: "chief",
        items: [item("first"), item("second")],
        rows: [],
        today: [],
        errors: [],
      },
    ],
  };
  globalThis.fetch = async (input, init) =>
    String(input instanceof Request ? input.url : input) === "https://board.test/data.json"
      ? new Response(JSON.stringify(board), { headers: { "content-type": "application/json" } })
      : environmentFetch(input, init);
  using _fetch = { [Symbol.dispose]: () => void (globalThis.fetch = environmentFetch) };
  updateForkSettings({ boardUrl: "https://board.test/data.json" });
  using _board = { [Symbol.dispose]: () => void updateForkSettings({ boardUrl: "" }) };
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  const { app } = await mountBoard();
  await using _app = app;
  // Under 768px the sidebar is a sheet Base UI keeps mounted, closed, with role="dialog".
  await page.viewport(720, 900);
  await vi.waitFor(() =>
    expect(document.querySelector('[data-slot="sidebar"][data-mobile="true"]')).not.toBeNull(),
  );

  const first = page.getByRole("button", { name: /Ask first/ });
  await expect.element(first).toBeVisible();
  first.element().focus();
  await userEvent.keyboard("j");
  expect(document.activeElement?.getAttribute("data-board-row")).toBe("chief/second");
});

it("lets a user plain-Escape binding win before closing the Board panel", async () => {
  installFakeEnvironment([THREAD, DESK_THREAD], {
    keybindings: [
      ...BASE_KEYBINDINGS,
      ...compileResolvedKeybindingsConfig([
        { key: "escape", command: "commandPalette.toggle", when: "rightPanelOpen" },
      ]),
    ],
  });
  using _keybindings = {
    [Symbol.dispose]: () => {
      installFakeEnvironment([THREAD, DESK_THREAD], { keybindings: BASE_KEYBINDINGS });
    },
  };
  const environmentFetch = globalThis.fetch;
  const board = {
    built: "2026-12-01T10:00:00-06:00",
    desks: [
      {
        name: "Chief",
        slug: "chief",
        items: [{ id: "first", type: "do", ask: "Ask first", when: "now", body: "First details" }],
        rows: [],
        today: [],
        errors: [],
      },
    ],
  };
  globalThis.fetch = async (input, init) =>
    String(input instanceof Request ? input.url : input) === "https://board.test/data.json"
      ? new Response(JSON.stringify(board), { headers: { "content-type": "application/json" } })
      : environmentFetch(input, init);
  using _fetch = { [Symbol.dispose]: () => void (globalThis.fetch = environmentFetch) };
  updateForkSettings({ boardUrl: "https://board.test/data.json" });
  using _board = { [Symbol.dispose]: () => void updateForkSettings({ boardUrl: "" }) };
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  const { app } = await mountBoard();
  await using _app = app;

  await page.getByRole("button", { name: /Ask first/ }).click();
  await expect.element(page.getByText("First details")).toBeVisible();
  expect(useBoardPanelStore.getState().open).toBe(true);
  await userEvent.keyboard("{Escape}");
  // Board's default Escape handler yields to the user's plain-Escape binding.
  expect(useBoardPanelStore.getState().open).toBe(true);
});
