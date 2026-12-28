import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { createMemoryHistory } from "@tanstack/react-router";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import type { ProjectReadFileInput, ProjectWriteFileInput } from "@t3tools/contracts/project";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import {
  DEFAULT_RESOLVED_KEYBINDINGS,
  compileResolvedKeybindingsConfig,
} from "@t3tools/shared/keybindings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
import { Dialog, DialogPopup, DialogTitle } from "~/components/ui/dialog";
// Routes load lazily; their first transform would eat the test's timeout.
import "~/components/ChatView";
import "./BoardPage";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { refreshArchivedThreadsForEnvironment } from "~/lib/archivedThreadsState";
import { getRouter } from "~/router";
import {
  DraftId,
  queuedRunEditDraftId,
  readComposerDraftPrompt,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  dispatchedCommands,
  shellOf,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";
import { __resetBoardDataForTests } from "./boardData";
import { boardPanelHostRef } from "./boardPanels";
import { openBoardPanel, useBoardPanelStore } from "./boardPanelStore";
import { updateForkSettings } from "./forkSettings";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- predates this rule; replace with a fake-driver scenario when this suite is next reworked
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// One environment for the file: the app keeps its connection between tests.
const THREAD = threadWithHistory("thread-b", 1);
const DESK_THREAD = threadWithHistory("thread-desk", 1);
// A user binding on ⌘Enter while the panel is open, which Board rows must leave alone, and the
// desktop app's next-tab key, whose default binds only there.
const BASE_KEYBINDINGS = [
  ...DEFAULT_RESOLVED_KEYBINDINGS,
  ...compileResolvedKeybindingsConfig([
    { key: "mod+enter", command: "rightPanel.toggle", when: "rightPanelOpen" },
    { key: "mod+alt+arrowright", command: "rightPanel.nextTab", when: "rightPanelOpen" },
  ]),
];
installFakeEnvironment([THREAD, DESK_THREAD], {
  keybindings: BASE_KEYBINDINGS,
});
// The Board asks every connected environment for its declaration; a test that serves no Board
// answers "no such file" instead of leaving the read pending for the next test.
answerRpc(WS_METHODS.projectsReadFile, (input: ProjectReadFileInput) =>
  Effect.succeed({
    relativePath: input.relativePath,
    contents: "",
    byteLength: 0,
    truncated: false,
    exists: false,
  }),
);

async function mountBoard() {
  __resetBoardDataForTests();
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

/** The fake environment declares one Board folder and serves its data.json; Home's files start empty. */
let boardFolders = 0;
function declareBoard(board: () => unknown, folder = `/board-${(boardFolders += 1)}`) {
  const read = answerRpc(WS_METHODS.projectsReadFile, (input: ProjectReadFileInput) => {
    const contents =
      input.relativePath === "~/.t3/board.json"
        ? JSON.stringify({ boards: [{ folder }] })
        : input.cwd === folder && input.relativePath === "data.json"
          ? JSON.stringify(board())
          : null;
    return Effect.succeed({
      relativePath: input.relativePath,
      contents: contents ?? "",
      byteLength: contents?.length ?? 0,
      truncated: false,
      exists: contents !== null,
    });
  });
  const write = answerRpc(WS_METHODS.projectsWriteFile, (input: ProjectWriteFileInput) =>
    Effect.succeed({ relativePath: input.relativePath }),
  );
  return {
    [Symbol.dispose]: () => {
      write[Symbol.dispose]();
      read[Symbol.dispose]();
    },
  };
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

it("reads the Board an environment declares, falling back to this client's old setting until it does", async () => {
  const contents = JSON.stringify({
    built: "2026-11-25T10:00:00-06:00",
    desks: [
      {
        name: "Render scenarios",
        slug: "render",
        items: [
          {
            id: "confirm",
            ask: "Review project file?",
            type: "decide",
            when: "now",
            body: "Review this.",
          },
        ],
      },
    ],
  });
  const reads: ProjectReadFileInput[] = [];
  // Home also reads its metric history beside the Board file.
  const boardReads = () => reads.filter((read) => read.relativePath.endsWith("data.json"));
  let truncated = false;
  let declaration: string | null = null;
  using _read = answerRpc(WS_METHODS.projectsReadFile, (input: ProjectReadFileInput) => {
    reads.push(input);
    const text = input.relativePath === "~/.t3/board.json" ? declaration : contents;
    return Effect.succeed({
      relativePath: input.relativePath,
      contents: text ?? "",
      truncated: text === contents && truncated,
      byteLength: text?.length ?? 0,
      exists: text !== null,
    });
  });
  // Saved by a build before discovery: a file in the render project.
  updateForkSettings({
    boardFileProject: scopedProjectKey(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID)),
    boardFilePath: ".board",
  });
  using _board = {
    [Symbol.dispose]: () => void updateForkSettings({ boardFileProject: "", boardFilePath: "" }),
  };
  const { app, router } = await mountBoard();
  await using _app = app;
  const row = page.getByRole("button", { name: /Review project file\?/ });
  await vi.waitFor(() => expect(boardReads().length).toBeGreaterThan(0), { timeout: 4500 });
  await expect.element(row).toBeVisible();
  expect(reads[0]).toMatchObject({ relativePath: "~/.t3/board.json", allowMissing: true });
  expect(boardReads()[0]).toMatchObject({
    cwd: "/workspace/render",
    relativePath: ".board/data.json",
  });
  truncated = true;
  await page.getByRole("button", { name: "Refresh bot board" }).click();
  await expect.element(page.getByText(/Stale, built/)).toBeVisible();
  await expect.element(row).toBeVisible();
  truncated = false;

  // Once the environment declares its Board, that folder replaces the old setting.
  declaration = JSON.stringify({ boards: [{ folder: "/workspace/shared" }] });
  await page.getByRole("button", { name: "Refresh bot board" }).click();
  await vi.waitFor(
    () =>
      expect(boardReads().at(-1)).toMatchObject({
        cwd: "/workspace/shared",
        relativePath: "data.json",
      }),
    { timeout: 4500 },
  );
  await expect.element(row).toBeVisible();
  await act(() => router.navigate({ to: "/settings/labs" }));
  await expect.element(page.getByText(/\/workspace\/shared/)).toBeVisible();
  expect(page.getByRole("combobox", { name: "Board data source" }).elements()).toHaveLength(0);
});

it("keeps Home's metric history in files beside the Board data", async () => {
  const folder = "/workspace/render/.board";
  const board = JSON.stringify({
    built: "2026-12-14T12:00:00-06:00",
    desks: [{ name: "Render scenarios", slug: "render", items: [] }],
  });
  const saved = JSON.stringify({ saved: 1, series: {} });
  const files = new Map([[folder + "/home-metrics-a.json", saved]]);
  const writes: ProjectWriteFileInput[] = [];
  using _read = answerRpc(WS_METHODS.projectsReadFile, (input: ProjectReadFileInput) => {
    const contents =
      input.relativePath === "data.json" ? board : files.get(input.cwd + "/" + input.relativePath);
    return Effect.succeed({
      relativePath: input.relativePath,
      contents: contents ?? "",
      byteLength: contents?.length ?? 0,
      truncated: false,
      exists: contents !== undefined,
    });
  });
  using _write = answerRpc(WS_METHODS.projectsWriteFile, (input: ProjectWriteFileInput) => {
    writes.push(input);
    files.set(input.cwd + "/" + input.relativePath, input.contents);
    return Effect.succeed({ relativePath: input.relativePath });
  });
  localStorage.setItem(
    "t3code:fork:board-file",
    JSON.stringify("t3-environment:" + ENVIRONMENT_ID + folder),
  );
  using _source = {
    [Symbol.dispose]: () => localStorage.removeItem("t3code:fork:board-file"),
  };
  const { app, router } = await mountBoard();
  await using _app = app;
  await act(() => router.navigate({ to: "/board", search: { boardView: "home" } }));
  await expect.element(page.getByRole("heading", { name: "At a glance" })).toBeVisible();
  // Hiding the window writes at once instead of on the next minute.
  const ours = () => writes.filter((write) => write.cwd === folder);
  await vi.waitFor(
    () => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("pagehide"));
      expect(ours().length).toBeGreaterThan(0);
    },
    { timeout: 4500 },
  );
  // The newest intact copy sat in slot a, so the write goes to slot b.
  expect(ours()[0]!.relativePath).toBe("home-metrics-b.json");
  const written = JSON.parse(ours()[0]!.contents) as { series: Record<string, unknown[]> };
  expect(Object.values(written.series).some((samples) => samples.length > 0)).toBe(true);
});

it("opens a Board item's details beside the board and its desk's thread in one click", async () => {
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
  using _board = declareBoard(() => board);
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
  await userEvent.click(row, { modifiers: ["ControlOrMeta"] });
  await vi.waitFor(() =>
    expect([THREAD.id, DESK_THREAD.id].map((id) => `/${ENVIRONMENT_ID}/${id}`)).toContain(
      router.state.location.pathname,
    ),
  );
});

it("groups ready items under Needs you and keeps every count in step", async () => {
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
  using _board = declareBoard(() => board);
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
  // Needs you lists exactly its count; Not ready and Later stay folded below it.
  await vi.waitFor(() => expect(itemRows()).toHaveLength(4));
  const heading = [...document.querySelectorAll("h2")].find((h2) =>
    h2.textContent?.startsWith("Needs you"),
  );
  expect(text(heading)).toBe("Needsyou4");
  await expect.element(page.getByRole("button", { name: "Board, 4 need you" })).toBeVisible();
  await page.getByRole("button", { name: /^Filter by bot:/ }).click();
  expect(page.getByRole("menuitemradio").elements().slice(1).map(text)).toEqual([
    "Chief2",
    "EagleEye2",
    "Mortie0",
  ]);
  await userEvent.keyboard("{Escape}");
  const notReady = page.getByRole("button", { name: /^Not ready/ });
  await expect.element(notReady).toHaveAttribute("aria-expanded", "false");
  await expect.element(page.getByRole("button", { name: /^Later/ })).toBeVisible();

  // Priority by default: Do now, then Anytime, which their rows don't say again.
  const groups = () =>
    [...document.querySelectorAll('[role="group"] > h3')].map((header) => text(header));
  await vi.waitFor(() => expect(groups()).toEqual(["Donow3", "Anytime1"]));
  const renew = itemRows().find((row) => row.textContent?.includes("renewDomain"))!;
  expect(text(renew)).toBe("AskaboutrenewDomainChief·Do");

  // Desks that don't tag their items get no domain or label menus and no Domain grouping.
  expect(page.getByRole("button", { name: /^Filter by domain:/ }).elements()).toHaveLength(0);
  expect(page.getByRole("button", { name: /^Filter by label:/ }).elements()).toHaveLength(0);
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
  expect(itemRows().map(text)).toContain("AskaboutrenewDomainChief·Do·Donow");

  await notReady.click();
  await vi.waitFor(() => expect(itemRows()).toHaveLength(6));

  await page.getByRole("button", { name: /^View:/ }).click();
  const needsMe = page.getByRole("menuitemradio", { name: /^Needs you/ });
  await vi.waitFor(() => expect(text(needsMe.element())).toBe("Needsyou4"));
  await needsMe.click();
  await expect.element(page.getByRole("button", { name: /^View:\s*Needs you/ })).toBeVisible();
});

it("opens the Board tab beside a thread from the sidebar, ⌥⇧⌘B and the panel's + menu", async () => {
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
  updateForkSettings({ boardEnabled: true });
  using _board = declareBoard(() => board);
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
  await userEvent.keyboard("{Meta>}{Alt>}{Shift>}h{/Shift}{/Alt}{/Meta}");
  await expect.poll(() => router.state.location.search.boardView).toBe("home");
});

it("filters by domain and label, groups by domain and shows each item's tags", async () => {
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
  using _board = declareBoard(() => board);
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
  const menuTexts = async (name: string) => {
    await page.getByRole("button", { name: new RegExp("^" + name) }).click();
    const options = page.getByRole("menuitemcheckbox").elements().map(text);
    await userEvent.keyboard("{Escape}");
    return options;
  };
  const filter = async (kind: "domain" | "label", name: string | RegExp) => {
    await page.getByRole("button", { name: new RegExp("^Filter by " + kind) }).click();
    await page.getByRole("menuitemcheckbox", { name }).click();
    await userEvent.keyboard("{Escape}");
  };
  const needsMeHeading = () =>
    text(
      [...document.querySelectorAll("h2")].find((h2) => h2.textContent?.startsWith("Needs you")),
    );

  // One desk: no bot menus, but domain and label menus counting what's ready.
  expect(page.getByRole("button", { name: /^Filter by bot:/ }).elements()).toHaveLength(0);
  expect(await menuTexts("Filter by domain")).toEqual(["Alldomains", "Webapp2", "Ops1"]);
  expect(await menuTexts("Filter by label")).toEqual([
    "Alllabels",
    "#review2",
    "#look1",
    "#production1",
    "#retro0",
  ]);
  await vi.waitFor(() =>
    expect(itemRows()).toEqual([
      "AskaboutheroWork·Webapp·Do·Donow·#look·#review",
      "AskaboutcopyWork·Webapp·Do·Donow·#review",
      "AskaboutdeployWork·Ops·Do·Donow·#production",
      "AskaboutlooseWork·Do·Donow",
    ]),
  );

  await filter("domain", /^Web app/);
  await vi.waitFor(() => expect(itemRows()).toHaveLength(2));
  expect(needsMeHeading()).toBe("Needsyou2");
  await expect
    .element(page.getByRole("button", { name: "Filter by domain: Web app" }))
    .toBeVisible();
  expect(JSON.parse(localStorage.getItem("t3code:fork:board-tag-filter") ?? "null")).toEqual({
    domains: ["web"],
    labels: [],
  });
  // Picks add up within a filter, and narrow across filters.
  await filter("domain", /^Ops/);
  await vi.waitFor(() => expect(itemRows()).toHaveLength(3));
  await filter("label", /^#production/);
  await vi.waitFor(() => expect(itemRows()).toEqual([expect.stringContaining("deploy")]));
  await filter("label", "All labels");
  await filter("domain", /^Ops/);
  await filter("domain", /^Web app/);
  await vi.waitFor(() => expect(itemRows()).toHaveLength(4));
  await expect
    .element(page.getByRole("button", { name: "Filter by domain: All domains" }))
    .toBeVisible();

  // Grouped by domain, in the desk's order; rows leave out the domain their heading shows.
  await page.getByRole("button", { name: /^Group:/ }).click();
  await page.getByRole("menuitemradio", { name: "Domain" }).click();
  const groups = () =>
    [...document.querySelectorAll('[role="group"] > h3')].map((header) => text(header));
  await vi.waitFor(() => expect(groups()).toEqual(["Webapp2", "Ops1", "Other1"]));
  expect(itemRows()[0]).toBe("AskaboutheroWork·Do·Donow·#look·#review");
  // Rows outside a domain heading keep their domain: a fold, and one domain's unheaded list.
  await page.getByRole("button", { name: /^Later/ }).click();
  await vi.waitFor(() =>
    expect(itemRows().find((row) => row?.startsWith("Askaboutretro"))).toContain("Work·Ops"),
  );
  await filter("domain", /^Web app/);
  await vi.waitFor(() => expect(groups()).toEqual([]));
  expect(itemRows()[0]).toBe("AskaboutheroWork·Webapp·Do·Donow·#look·#review");
  await filter("domain", "All domains");
  await vi.waitFor(() => expect(groups()).toEqual(["Webapp2", "Ops1", "Other1"]));

  // A filter that leaves matches only in the folds says nothing matching is ready.
  await filter("label", /^#retro/);
  await expect
    .element(page.getByText("Nothing matching the filters is ready right now."))
    .toBeVisible();
  await filter("label", "All labels");

  // The open item shows its domain and labels.
  await page.getByRole("button", { name: /^Ask about hero/ }).click();
  await expect.element(page.getByText("Details for hero.")).toBeVisible();
  const details = page.getByText("Details for hero.").element().closest(".overflow-y-auto");
  expect(text(details)).toContain("WebappDoDonow#look#review");
});

it("steps through the list and open items from the keyboard, in the view's order", async () => {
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
  using _board = declareBoard(() => board);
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

  // Nothing open: the arrows move focus down the list, which Enter opens. j/k are plain keys.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  await userEvent.keyboard("j");
  expect(focusedRow()).toBeNull();
  await userEvent.keyboard("{ArrowDown}");
  expect(focusedRow()).toBe("render/first");
  await userEvent.keyboard("{ArrowDown}{ArrowUp}{ArrowDown}");
  expect(focusedRow()).toBe("render/second");
  expect(openKey()).toBeNull();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(openKey()).toBe("render/second"));
  await vi.waitFor(() => expect(position()).toMatch(/2\s*of\s*5/));

  // Open: the arrows step through Needs you as listed (Do now, Anytime, then Not ready), focus
  // following.
  await userEvent.keyboard("{ArrowDown}");
  await vi.waitFor(() => expect(openKey()).toBe("chief/third"));
  expect(focusedRow()).toBe("chief/third");
  await page.getByRole("button", { name: "Next item" }).click();
  await vi.waitFor(() => expect(openKey()).toBe("chief/fourth"));
  // From the details' text, to read or select it, the arrows scroll instead.
  await page.getByText("Body of fourth.").click();
  await userEvent.keyboard("{ArrowDown}");
  expect(openKey()).toBe("chief/fourth");
  await page.getByRole("button", { name: "Next item" }).click();
  await vi.waitFor(() => expect(openKey()).toBe("chief/fifth"));
  await expect.element(page.getByText("Body of fifth.")).toBeVisible();
  expect(position()).toMatch(/5\s*of\s*5/);
  // The last item stops there.
  await expect
    .element(page.getByRole("button", { name: "Next item" }))
    .toHaveAttribute("aria-disabled", "true");
  (page.getByRole("button", { name: "Next item" }).element() as HTMLElement).click();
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
    await userEvent.keyboard("{ArrowUp}");
    expect(openKey()).toBe("chief/fifth");
  }

  // Keys from outside the list and the details, like a PR guide or the bot's chat, stay there.
  const prevented: boolean[] = [];
  const watch = (event: KeyboardEvent) => prevented.push(event.defaultPrevented);
  document.addEventListener("keydown", watch);
  using _watch = { [Symbol.dispose]: () => document.removeEventListener("keydown", watch) };
  page.getByRole("button", { name: "Close panel" }).element().focus();
  await userEvent.keyboard("{ArrowUp}");
  expect(prevented).toEqual([false]);
  expect(openKey()).toBe("chief/fifth");

  // A view without Needs you has no items to step through.
  const pickView = async (name: RegExp) => {
    await page.getByRole("button", { name: /^View:/ }).click();
    await page.getByRole("menuitemradio", { name }).click();
  };
  await pickView(/^Today/);
  await vi.waitFor(() => expect(router.state.location.search.boardView).toBe("today"));
  await expect.element(page.getByRole("button", { name: "Previous item" })).not.toBeInTheDocument();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  await userEvent.keyboard("{ArrowUp}");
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
  await userEvent.keyboard("{ArrowUp}{ArrowUp}");
  expect(focusedRow()).toBe("render/second");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(openKey()).toBe("render/second"));
  await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
  await vi.waitFor(() => expect(useBoardPanelStore.getState().open).toBe(false));
  expect(router.state.location.pathname).toBe("/board");

  // ⌘Enter on a row opens its desk's thread full screen, like ⌘-click.
  await userEvent.keyboard("{ArrowUp}");
  expect(focusedRow()).toBe("render/first");
  await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
  await vi.waitFor(() =>
    expect([THREAD.id, DESK_THREAD.id].map((id) => `/${ENVIRONMENT_ID}/${id}`)).toContain(
      router.state.location.pathname,
    ),
  );
});

it("keeps a fold open when Escape closes the item that opened it, so focus lands on its row", async () => {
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
  using _board = declareBoard(() => board);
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
  const item = (id: string) => ({ id, type: "do", ask: `Ask ${id}`, when: "now", body: id });
  const board = {
    built: "2026-12-01T10:00:00-06:00",
    desks: [
      {
        // Named after the fake environment's project, so its thread is the desk's bot chat.
        name: "Render scenarios",
        slug: "render",
        items: [item("first"), item("second")],
        rows: [
          {
            id: "second",
            section: "Waiting",
            cols: ["id", "what", "who"],
            cells: ["second", "Handoff second", "Studio"],
          },
        ],
        today: [],
        errors: [],
      },
    ],
  };
  using _board = declareBoard(() => board);
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  const { app, router } = await mountBoard();
  await using _app = app;
  // Under 768px the sidebar is a sheet Base UI keeps mounted, closed, with role="dialog".
  await page.viewport(720, 900);
  await vi.waitFor(() =>
    expect(document.querySelector('[data-slot="sidebar"][data-mobile="true"]')).not.toBeNull(),
  );

  const first = page.getByRole("button", { name: /Ask first/ });
  await expect.element(first).toBeVisible();
  first.element().focus();
  await userEvent.keyboard("{ArrowDown}");
  expect(document.activeElement?.getAttribute("data-board-row")).toBe("render/second");

  // An open item covers the list, as a thread's panel does here, instead of squeezing it.
  const row = page.getByRole("button", { name: /Ask second/ }).element();
  const width = row.getBoundingClientRect().width;
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(tabs()).toContain("Details"));
  const sheet = document.querySelector('[data-slot="sheet-popup"]:has([data-preview-panel-mode])')!;
  const panel = sheet.querySelector("[data-preview-panel-mode]")!;
  expect(panel.getBoundingClientRect().width).toBeCloseTo(sheet.clientWidth, 0);
  expect(row.getBoundingClientRect().width).toBe(width);
  const sheetFocused = () =>
    vi.waitFor(() =>
      expect(document.activeElement?.querySelector("[data-preview-panel-mode]")).not.toBeNull(),
    );
  const openKey = () => {
    const { selection } = useBoardPanelStore.getState();
    return selection?.kind === "item" ? selection.key : null;
  };
  await sheetFocused();
  await userEvent.keyboard("{ArrowUp}");
  expect(openKey()).toBe("render/first");
  // The button goes with the item it left, and the keys keep working.
  await page.getByRole("button", { name: "Next item" }).click();
  await vi.waitFor(() => expect(openKey()).toBe("render/second"));
  await sheetFocused();
  await userEvent.keyboard("{ArrowUp}");
  expect(openKey()).toBe("render/first");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(document.activeElement).toBe(first.element()));
  expect(useBoardPanelStore.getState().open).toBe(false);

  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(tabs()).toContain("Bot chat"));
  await sheetFocused();
  const nextTab = "{ControlOrMeta>}{Alt>}{ArrowRight}{/Alt}{/ControlOrMeta}";
  await userEvent.keyboard(nextTab);
  await vi.waitFor(() => expect(activeTab()).toBe("Bot chat"));
  // Typing in the bot's chat keeps the caret keys, and the item stays put.
  const editor = page.getByTestId("composer-editor");
  await editor.click();
  await userEvent.keyboard("bd{ArrowLeft}c{Home}a{End}e{ArrowUp}{ArrowDown}");
  await expect.element(editor).toHaveTextContent("abcde");
  expect(openKey()).toBe("render/first");
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}{Backspace}");
  await userEvent.keyboard(nextTab);
  await vi.waitFor(() => expect(activeTab()).toBe("Details"));
  await sheetFocused();
  const fullThreadShown = () =>
    vi.waitFor(() =>
      expect([THREAD.id, DESK_THREAD.id].map((id) => `/${ENVIRONMENT_ID}/${id}`)).toContain(
        router.state.location.pathname,
      ),
    );
  await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
  await fullThreadShown();

  // A double-click opens it too, though the sheet its first click opens takes the second.
  await act(() => router.navigate({ to: "/board" }));
  useBoardPanelStore.setState({ open: false });
  await first.dblClick({ position: { x: 30, y: 12 } });
  await fullThreadShown();

  // Home's rows have no double-click action, so there the panel just stays open.
  useBoardPanelStore.setState({ open: false });
  await act(() => router.navigate({ to: "/board", search: { boardView: "home" } }));
  await page.getByRole("button", { name: /^Handoffs/, expanded: false }).click();
  await page
    .getByRole("button", { name: /Handoff second/ })
    .dblClick({ position: { x: 30, y: 12 } });
  await vi.waitFor(() => expect(openKey()).toBe("render/second"));
  await sheetFocused();
  expect(useBoardPanelStore.getState().open).toBe(true);
  expect(router.state.location.pathname).toBe("/board");
});

it.each([
  { on: "the second ask", shows: `/${ENVIRONMENT_ID}/home-second`, sends: [] },
  { on: "the second ask beside the panel", shows: `/${ENVIRONMENT_ID}/home-second`, sends: [] },
  // Its answer brings the second ask's buttons under the pointer.
  { on: "the first ask's answer", shows: "/board", sends: ["home-first: Board ask: Send it"] },
])(
  "double-clicking $on on Home in a narrow window never answers another ask",
  async ({ on, shows, sends }) => {
    // Only the second desk's slug is the fake project's title, so its bot is that project's latest
    // thread.
    const bots = [
      threadWithHistory("home-first", 1),
      { ...threadWithHistory("home-second", 1), activeAt: "2026-03-18T19:12:28.000Z" },
    ];
    using _environment = installFakeEnvironment(bots, { acceptCommands: true });
    const board = {
      desks: bots.map(({ id }, index) => ({
        name: id,
        slug: ["chief", "render"][index],
        thread: `t3-thread://v2/${ENVIRONMENT_ID}/${id}`,
        items: [
          {
            id: "ask",
            type: "decide",
            ask: `Question ${index + 1}?`,
            summary: "The draft is ready to go out.",
            when: "now",
            options: ["Send it*", "Hold until Friday"],
          },
        ],
      })),
    };
    updateForkSettings({ boardEnabled: true });
    using _board = declareBoard(() => board);
    useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
    const { app, router } = await mountBoard();
    await using _app = app;
    await page.viewport(900, 900);
    await act(() => router.navigate({ to: "/board", search: { boardView: "home" } }));
    await expect.element(page.getByRole("button", { name: /^Send it/ })).toBeVisible();
    const second = page.getByRole("button", { name: /^Question 2/ });
    if (on === "the first ask's answer") {
      await page.getByRole("button", { name: /^Send it/ }).dblClick({ delay: 100 });
      await expect
        .element(page.getByRole("button", { name: /^Question 1/ }))
        .not.toBeInTheDocument();
    } else if (on === "the second ask beside the panel") {
      const row = second.element();
      await page.getByRole("button", { name: /^Question 1/ }).click();
      await vi.waitFor(() => expect(tabs()).toContain("Details"));
      const { left, top } = row.getBoundingClientRect();
      await page
        .elementLocator(document.querySelector('[data-slot="sheet-viewport"]')!)
        .dblClick({ position: { x: left + 60, y: top + 20 } });
    } else {
      await second.dblClick({ position: { x: 60, y: 20 } });
    }
    await expect
      .poll(() => [
        router.state.location.pathname,
        ...dispatchedCommands().flatMap((command) =>
          command.type === "message.dispatch" ? [`${command.threadId}: ${command.text}`] : [],
        ),
      ])
      .toEqual([shows, ...sends]);
  },
);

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
  using _board = declareBoard(() => board);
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

it("opens a clarification draft from Home without answering or leaving the Board", async () => {
  const owner = threadWithHistory("clarification-owner", 1);
  using _environment = installFakeEnvironment([THREAD, DESK_THREAD, owner], {
    acceptCommands: true,
  });
  const board = {
    built: "2026-12-11T22:30:00-06:00",
    desks: [
      {
        name: "Render scenarios",
        slug: "render",
        items: [
          {
            id: "testing",
            thread: `t3-thread://v2/${ENVIRONMENT_ID}/${owner.id}`,
            ask: "Use a separate workspace for this test?",
            summary:
              "The current workspace has local settings. A clean copy lets us run one offline test without touching your database.",
            type: "decide",
            when: "now",
            options: ["Allow one run*", "Keep paused"],
            unblocks: ["validation"],
            reach: 3,
          },
        ],
        rows: [
          {
            id: "approval",
            section: "Waiting",
            cols: ["id", "what", "who"],
            cells: ["approval", "Review the draft", "You and Studio"],
          },
          {
            id: "validation",
            section: "Queued",
            cols: ["id", "what"],
            cells: ["validation", "Validate"],
            unblocks: ["pilot"],
          },
          {
            id: "pilot",
            section: "Milestones",
            cols: ["id", "what"],
            cells: ["pilot", "Pilot ready"],
          },
        ],
      },
    ],
  };
  updateForkSettings({ boardEnabled: true });
  using _board = declareBoard(() => board);
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  const { app, router } = await mountBoard();
  await using _app = app;
  await act(() => router.navigate({ to: "/board", search: { boardView: "home" } }));
  await expect.element(page.getByRole("heading", { name: "At a glance" })).toBeVisible();
  await expect.element(page.getByRole("heading", { name: "Worker activity" })).toBeVisible();
  expect(page.getByRole("button", { name: "Expand map" }).query()).toBeNull();
  expect(page.getByPlaceholder("Add a reminder on this device").query()).toBeNull();
  await page.getByText("Handoffs", { exact: false }).last().click();
  await expect.element(page.getByRole("heading", { name: /^Shared with you/ })).toBeVisible();
  await expect.element(page.getByRole("button", { name: /Review the draft/ })).toBeVisible();
  // Home's row opens the item beside the Board.
  await page.getByRole("button", { name: /^Use a separate workspace/ }).click();
  await expect.element(page.getByRole("group", { name: "Answers" })).toBeVisible();
  await page.getByPlaceholder("Reply…").fill("Keep my draft");
  await page.getByRole("button", { name: "Explain this" }).click();
  await expect.element(page.getByRole("tab", { name: "Side chat" })).toBeVisible();
  expect(activeTab()).toBe("Side chat");
  expect(tabs()).toEqual(["Details", "Bot chat", "Side chat"]);
  expect(dispatchedCommands()).toContainEqual(
    expect.objectContaining({ type: "thread.fork", sourceThreadId: owner.id, sideChat: true }),
  );
  await expect
    .poll(() => page.getByTestId("composer-editor").query()?.textContent)
    .toContain("Use a separate workspace");
  expect(
    dispatchedCommands().filter((command) => command.type === "message.dispatch"),
  ).toHaveLength(0);
  await page.getByRole("tab", { name: "Details" }).click();
  await expect.element(page.getByPlaceholder("Reply…")).toHaveValue("Keep my draft");
  await page.getByRole("tab", { name: "Side chat" }).click();
  await page.getByRole("button", { name: "Close side chat" }).click();
  await expect.element(page.getByRole("button", { name: /^Allow one run/ })).toBeVisible();
  expect(router.state.location.pathname).toBe("/board");
});

it("stages Board choices in the answer thread's draft, in the background beside another chat", async () => {
  const current = threadWithHistory("board-current", 1);
  const owner = threadWithHistory("board-owner", 1);
  using _environment = installFakeEnvironment([current, owner], { acceptCommands: true });
  const board = {
    desks: [
      {
        name: "Render scenarios",
        slug: "render",
        items: [
          {
            id: "deploy",
            ask: "Ready to deploy?",
            type: "decide",
            when: "now",
            options: ["Run checks*", "Wait"],
            unblocks: ["verify"],
            thread: `t3-thread://v2/${ENVIRONMENT_ID}/${owner.id}`,
          },
        ],
        rows: [{ id: "verify", cols: ["what"], cells: ["Verify " + "results".repeat(50)] }],
      },
    ],
  };
  updateForkSettings({ boardEnabled: true });
  using _board = declareBoard(() => board);
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  const { app, router } = await mountBoard();
  await using _app = app;
  const threadRef = { environmentId: ENVIRONMENT_ID, threadId: current.id };
  await act(() => router.navigate({ to: "/$environmentId/$threadId", params: threadRef }));
  const editor = page.getByTestId("composer-editor");
  await editor.click();
  await userEvent.keyboard("Existing draft");
  const composer = editor.element().closest('[data-chat-composer-main-surface="true"]')!;
  const chatWidth = composer.getBoundingClientRect().width;
  await act(() => {
    useRightPanelStore.getState().openBoard(threadRef, { itemKey: "render/deploy" });
    useRightPanelStore.getState().setMaximized(threadRef, true);
  });
  const answer = page.getByRole("region", { name: "Answer" });
  await expect.element(answer).toBeVisible();
  const lane = answer.element().parentElement!;
  await expect.poll(() => lane.getBoundingClientRect().width).toBeCloseTo(chatWidth, 0);
  expect(lane.scrollWidth).toBe(lane.clientWidth);
  const add = page.getByRole("menuitem", { name: "Add to my message" });
  await page.getByRole("button", { name: /More ways to answer.*Run checks/ }).click();
  await add.click();
  const ownerRef = { environmentId: ENVIRONMENT_ID, threadId: owner.id };
  await expect.poll(() => readComposerDraftPrompt(ownerRef)).toBe("Board deploy: Run checks");
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${current.id}`);
  expect(editor.element().textContent).toContain("Existing draft");
  expect(editor.element().textContent).not.toContain("Board deploy");
  await act(() => router.navigate({ to: "/board" }));
  await page.getByRole("button", { name: /Ready to deploy/ }).click();
  await page.getByPlaceholder("Reply…").fill("Check the logs first");
  await page.getByRole("button", { name: "More actions for Reply" }).click();
  await add.click();
  await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${owner.id}`);
  await expect
    .poll(() => editor.query()?.textContent)
    .toContain("Board deploy: Check the logs first");
  expect(editor.element().textContent).toContain("Board deploy: Run checks");
  expect(editor.element().textContent).not.toContain("Existing draft");
  expect(
    dispatchedCommands().filter((command) => command.type === "message.dispatch"),
  ).toHaveLength(0);
});

it("shows a returned item's answer, then what to do now, above its buttons, and on its card in a chat", async () => {
  const thread = threadWithHistory("board-returned", 1);
  const card = {
    ...thread,
    items: thread.items.map((item) =>
      item.type === "assistant_message"
        ? { ...item, text: "[Set the limit](t3-board://render/limit)" }
        : item,
    ),
  };
  using _environment = installFakeEnvironment([card], { acceptCommands: true });
  const at = (minute: number) => `2026-12-01T15:0${minute}:00.000Z`;
  const board = {
    desks: [
      {
        name: "Render scenarios",
        slug: "render",
        items: [
          {
            id: "limit",
            ask: "Set the limit",
            type: "do",
            when: "now",
            summary: "Two steps, five minutes.",
            details: "1. Open the settings\n2. Type the limit",
            options: ["Done*", "Can't"],
            thread: `t3-thread://v2/${ENVIRONMENT_ID}/${thread.id}`,
            turn: "josh",
            turnSince: at(4),
            turns: [
              { at: at(1), by: "josh", kind: "message", text: "What are the steps?" },
              { at: at(4), by: "bot", kind: "reply", text: "It takes five minutes." },
            ],
            changes: {
              state: "new",
              before: { ask: "Set the limit", summary: "Ask support.", details: "" },
              askNew: false,
              summaryNew: true,
            },
          },
        ],
      },
    ],
  };
  updateForkSettings({ boardEnabled: true });
  using _board = declareBoard(() => board);
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  const { app, router } = await mountBoard();
  await using _app = app;
  const expectOrder = (root: Element, texts: ReadonlyArray<string>) => {
    const order = texts.map((text) => root.textContent!.indexOf(text));
    expect(order, texts.join(" / ")).not.toContain(-1);
    expect(order).toEqual(order.toSorted((a, b) => a - b));
  };
  await page.getByRole("button", { name: /Set the limit/ }).click();
  await expect.element(page.getByText("Before your question")).toBeVisible();
  expectOrder(document.querySelector("[data-ask-answer]")!.closest("[data-board-keys]")!, [
    'You asked: "What are the steps?"',
    "It takes five minutes.",
    "What to do",
    "New steps",
    "Two steps, five minutes.",
    "Type the limit",
    "Can't",
    "Answers go to",
    "Before your question",
  ]);

  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: card.id },
    }),
  );
  await page.getByRole("button", { name: "Set the limit", exact: true }).click();
  await expect.element(page.getByText("New steps")).toBeVisible();
  expectOrder(document.querySelector("[data-fork-board-card]")!, [
    "It takes five minutes.",
    "What to do",
    "New steps",
    "Two steps, five minutes.",
    "Can't",
  ]);
});

it("takes no answer for an item a bot is already working on", async () => {
  const owner = threadWithHistory("board-working-owner", 1);
  using _environment = installFakeEnvironment([owner], { acceptCommands: true });
  const board = {
    desks: [
      {
        name: "Render scenarios",
        slug: "render",
        items: [
          {
            id: "ship",
            ask: "Ship the fix?",
            type: "decide",
            when: "now",
            status: "working",
            options: ["Ship", "Wait"],
            thread: `t3-thread://v2/${ENVIRONMENT_ID}/${owner.id}`,
          },
        ],
      },
    ],
  };
  updateForkSettings({ boardEnabled: true });
  using _board = declareBoard(() => board);
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  const { app } = await mountBoard();
  await using _app = app;
  await page.getByRole("button", { name: /Ship the fix\?/ }).click();
  const answer = page.getByRole("region", { name: "Answer" });
  await expect.element(answer.getByText("The bot is working on your answer.")).toBeVisible();
  const ship = answer.getByRole("button", { name: /^Ship/ });
  await expect.element(ship).toHaveAttribute("aria-disabled", "true");
  (ship.element() as HTMLElement).click();
  await expect.element(answer.getByPlaceholder("Reply…")).toBeDisabled();
  expect(
    dispatchedCommands().filter((command) => command.type === "message.dispatch"),
  ).toHaveLength(0);
});

it("sends a hub desk's answers to a new thread in its project, keeping its busiest thread a choice", async () => {
  const busy = threadWithHistory("hub-busy", 1);
  using _environment = installFakeEnvironment([busy], { acceptCommands: true });
  // No `thread` on the desk or the item: a topic hub, whose project's latest thread is unrelated.
  const board = {
    desks: [
      {
        name: "Render",
        slug: "render",
        items: [
          { id: "nvme", ask: "Replace the NVMe?", type: "decide", options: ["Yes", "Not yet"] },
        ],
      },
    ],
  };
  updateForkSettings({ boardEnabled: true });
  using _board = declareBoard(() => board);
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  const { app } = await mountBoard();
  await using _app = app;
  await page.getByRole("button", { name: /Replace the NVMe\?/ }).click();
  const answer = page.getByRole("region", { name: "Answer" });
  await expect.element(answer).toMatchTextContent(/Answers go to\s*a new thread in render/);
  await answer.getByRole("button", { name: "Change where answers go" }).click();
  await expect
    .element(page.getByRole("menuitemradio", { name: new RegExp(`Thread ${busy.id}`) }).first())
    .toBeVisible();
});

it("sends a gone thread's answers to a new thread in the desk, and an escaped id's to its thread", async () => {
  const other = threadWithHistory("gone-other", 1);
  using _environment = installFakeEnvironment([other], { acceptCommands: true });
  // Settled long ago, so only the machine still knows it; its own id holds an escape.
  const escaped = "thread:project:mcp%3Aabc:def";
  using _titles = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.getThreadTitles,
    (input: { readonly threadIds: ReadonlyArray<string> }) =>
      Effect.succeed(
        Object.fromEntries(
          Object.entries({ [escaped]: "Discover cleanup", "archived-thread": "Old" }).filter(
            ([id]) => input.threadIds.includes(id),
          ),
        ),
      ),
  );
  using _archived = answerRpc(ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot, () =>
    Effect.succeed({ projects: [], threads: [shellOf(threadWithHistory("archived-thread", 1))] }),
  );
  // An earlier test's archive read is cached, still waiting for an answer.
  refreshArchivedThreadsForEnvironment(ENVIRONMENT_ID);
  const item = (id: string, ask: string, threadId: string) => ({
    id,
    ask,
    type: "decide",
    options: ["Yes", "Not yet"],
    thread: `t3-thread://v2/${ENVIRONMENT_ID}/${threadId}`,
  });
  const board = {
    desks: [
      {
        name: "Render",
        slug: "render",
        items: [
          item("gone", "Replace the NVMe?", "deleted-thread"),
          item("archived", "Rotate the key?", "archived-thread"),
          item("escaped", "Clean up the rules?", escaped),
        ],
      },
    ],
  };
  updateForkSettings({ boardEnabled: true });
  using _board = declareBoard(() => board);
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  const { app } = await mountBoard();
  await using _app = app;
  const answer = page.getByRole("region", { name: "Answer" });
  await page.getByRole("button", { name: /Clean up the rules\?/ }).click();
  await expect.element(answer).toMatchTextContent(/Answers go to\s*Discover cleanup/);
  await page.getByRole("button", { name: /Replace the NVMe\?/ }).click();
  await expect.element(answer).toMatchTextContent(/Answers go to\s*a new thread in render/);
  await expect.element(answer).not.toMatchTextContent(/no longer available/);
  await page.getByRole("button", { name: /Rotate the key\?/ }).click();
  await expect.element(answer).toMatchTextContent(/Answers go to\s*a new thread in render/);
});

it("opens a folded card, keeps its typed reply across navigation and stages it in the answer thread", async () => {
  const card = threadWithHistory("card-reply", 1);
  using _environment = installFakeEnvironment(
    [
      DESK_THREAD,
      {
        ...card,
        items: card.items.map((item) =>
          item.type === "assistant_message"
            ? { ...item, text: "[Review request limits](t3-board://studio/budget)" }
            : item,
        ),
      },
    ],
    { acceptCommands: true },
  );
  const board = {
    desks: [
      {
        slug: "studio",
        name: "Studio",
        items: [
          {
            id: "budget",
            ask: "How much budget should each request hold?",
            summary: "Reserve enough for the largest expected request.",
            type: "decide",
            options: ["Use the maximum*", "Add a safety margin"],
            thread: `t3-thread://v2/${ENVIRONMENT_ID}/${DESK_THREAD.id}`,
          },
        ],
      },
    ],
  };
  updateForkSettings({ boardEnabled: true });
  using _board = declareBoard(() => board);
  const { app, router } = await mountBoard();
  await using _app = app;
  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: card.id },
    }),
  );
  const reply = page.getByPlaceholder("Reply…");
  const editor = page.getByTestId("composer-editor");
  const menu = page.getByRole("button", { name: "More actions for Reply" });
  const ask = page.getByRole("button", { name: "How much budget should each request hold?" });
  await expect.element(ask).toHaveAttribute("aria-expanded", "false");
  expect(reply.query()).toBeNull();
  await ask.click();
  await expect.element(reply).toBeVisible();
  await expect.element(menu).toBeDisabled();
  await editor.click();
  await userEvent.keyboard("First thought");
  await reply.fill("  How often do we hit that limit?  ");
  await act(() => router.navigate({ to: "/board" }));
  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: card.id },
    }),
  );
  await expect.element(reply).toHaveValue("  How often do we hit that limit?  ");
  await menu.click();
  await page.getByRole("menuitem", { name: "Add to my message" }).click();
  await expect.element(reply).toHaveValue("");
  await expect
    .poll(() =>
      readComposerDraftPrompt({ environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id }),
    )
    .toBe("Board budget: How often do we hit that limit?");
  expect((editor.element() as HTMLElement).innerText.split("\n").filter(Boolean)).toEqual([
    "First thought",
  ]);
  expect(
    dispatchedCommands().filter((command) => command.type === "message.dispatch"),
  ).toHaveLength(0);

  await reply.fill("Also check retries");
  await userEvent.keyboard("{ControlOrMeta>}");
  await expect.element(page.getByRole("button", { name: "Add", exact: true })).toBeVisible();
  await userEvent.keyboard("{Enter}{/ControlOrMeta}");
  await expect.element(reply).toHaveValue("");
  await expect.element(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await expect
    .poll(() =>
      readComposerDraftPrompt({ environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id }),
    )
    .toBe("Board budget: How often do we hit that limit?\nBoard budget: Also check retries");
  expect(
    dispatchedCommands().filter((command) => command.type === "message.dispatch"),
  ).toHaveLength(0);

  await reply.fill("Use the maximum");
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => dispatchedCommands().filter((command) => command.type === "message.dispatch"))
    .toMatchObject([{ threadId: DESK_THREAD.id, text: "Board budget: Use the maximum" }]);
});

it("renders bare and backticked t3-board:// URIs as clickable board links and standalone cards", async () => {
  const card = threadWithHistory("bare-board-links", 1);
  using _environment = installFakeEnvironment([
    DESK_THREAD,
    {
      ...card,
      items: card.items.map((item) =>
        item.type === "assistant_message"
          ? {
              ...item,
              text: [
                "- Inline code ref: `t3-board://studio/budget`",
                "- Bare text ref: t3-board://studio/budget.",
                "",
                "`t3-board://studio/budget`",
                "",
                "```text",
                "t3-board://studio/budget",
                "```",
              ].join("\n"),
            }
          : item,
      ),
    },
  ]);
  const board = {
    desks: [
      {
        slug: "studio",
        name: "Studio",
        items: [
          {
            id: "budget",
            ask: "How much budget should each request hold?",
            summary: "Reserve enough for the largest expected request.",
            type: "decide",
            options: ["Use the maximum*"],
            thread: `t3-thread://v2/${ENVIRONMENT_ID}/${DESK_THREAD.id}`,
          },
        ],
      },
    ],
  };
  updateForkSettings({ boardEnabled: true });
  using _board = declareBoard(() => board);
  const { app, router } = await mountBoard();
  await using _app = app;
  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: card.id },
    }),
  );

  // Standalone backticked URI renders as the live card.
  await expect
    .element(page.getByRole("button", { name: "How much budget should each request hold?" }))
    .toBeVisible();
  // Both inline-code and bare-text bullet references render as clickable board links with the ask.
  await expect
    .poll(() => document.querySelectorAll('a[href="t3-board://studio/budget"]').length)
    .toBe(2);
  const links = [
    ...document.querySelectorAll<HTMLAnchorElement>('a[href="t3-board://studio/budget"]'),
  ];
  expect(links.map((link) => link.textContent)).toEqual([
    "How much budget should each request hold?",
    "How much budget should each request hold?",
  ]);
  // The fenced code block stays literal text, not a link.
  const preText = document.querySelector("pre")?.textContent ?? "";
  expect(preText).toContain("t3-board://studio/budget");
});

it("gives a dropped or pasted file to the one card it is meant for", async () => {
  using _environment = installFakeEnvironment([THREAD, DESK_THREAD]);
  const thread = `t3-thread://v2/${ENVIRONMENT_ID}/${DESK_THREAD.id}`;
  const item = (id: string, ask: string, details: string) => ({
    id,
    ask,
    details,
    type: "decide",
    when: "now",
    options: ["Yes", "No"],
    thread,
  });
  const items = [
    item("outer", "Ship it?", "[Set the limit](t3-board://render/inner)"),
    item("inner", "Set the limit?", ""),
  ];
  const desks = [{ name: "Render scenarios", slug: "render", items }];
  using _board = declareBoard(() => ({ desks }));
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  onTestFinished(() => {
    useComposerDraftStore.setState({ draftsByThreadKey: {} });
  });
  const { app } = await mountBoard();
  await using _app = app;
  await page.getByRole("button", { name: /Ship it\?/ }).click();
  const linked = () => document.querySelector<HTMLElement>("[data-fork-board-card]");
  await vi.waitFor(() => expect(linked()).not.toBeNull());
  linked()!.querySelector<HTMLElement>("button[aria-expanded]")!.click();
  await vi.waitFor(() => expect(linked()!.querySelector("form")).not.toBeNull());

  const held = (id: string) =>
    useComposerDraftStore
      .getState()
      .getComposerDraft(DraftId.make(`fork-board-reply-render%2F${id}`))
      ?.files.map(({ name }) => name) ?? [];
  const drop = (over: Element, name: string) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([name], name, { type: "text/markdown" }));
    over.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  };
  drop(linked()!, "inner.md");
  await vi.waitFor(() => expect(held("inner")).toEqual(["inner.md"]));
  drop(linked()!.parentElement!, "outer.md");
  await vi.waitFor(() => expect(held("outer")).toEqual(["outer.md"]));
  expect(held("inner")).toEqual(["inner.md"]);

  // Pasted with nothing focused, a file goes to the open item, and not once its tab is hidden.
  const paste = (name: string) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([name], name, { type: "text/markdown" }));
    (document.activeElement as HTMLElement | null)?.blur();
    return document.body.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  };
  expect(paste("pasted.md")).toBe(false);
  await vi.waitFor(() => expect(held("outer")).toEqual(["outer.md", "pasted.md"]));
  await page.getByRole("tab", { name: "Bot chat" }).click();
  await vi.waitFor(() => expect(activeTab()).toBe("Bot chat"));
  expect(paste("hidden.md")).toBe(true);
});

it("brings an answer typed over a thread in the Inbox along as Change moves it, or says it stays", async () => {
  using _environment = installFakeEnvironment([THREAD, DESK_THREAD]);
  const item = {
    id: "release",
    ask: "Ship it?",
    type: "decide",
    when: "now",
    options: ["Yes", "No"],
    thread: `t3-thread://v2/${ENVIRONMENT_ID}/${DESK_THREAD.id}`,
  };
  const desks = [{ name: "Render scenarios", slug: "render", items: [item] }];
  using _board = declareBoard(() => ({ desks }));
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  onTestFinished(() => {
    useComposerDraftStore.setState({ draftsByThreadKey: {} });
    localStorage.removeItem("t3code:fork:board-reply:render/release");
    localStorage.removeItem("t3code:fork:board-answer-routes");
  });
  const { app } = await mountBoard();
  await using _app = app;
  const overThread = queuedRunEditDraftId(
    { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id },
    "inbox:render/release",
  );
  const store = useComposerDraftStore.getState;
  const file = new File(["Notes"], "notes.md", { type: "text/markdown" });
  store().setPrompt(overThread, "Wait for the numbers");
  store().addFiles(overThread, [
    {
      type: "file",
      id: "notes",
      name: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      file,
    },
  ]);
  const change = async (name: RegExp) => {
    await page.getByRole("button", { name: "Change where answers go" }).first().click();
    await page.getByRole("menuitemradio", { name }).first().click();
  };

  await page.getByRole("button", { name: /Ship it\?/ }).click();
  const reply = page.getByRole("textbox", { name: "Reply" });
  await expect.element(reply).toHaveValue("");
  await change(/^New thread in /);
  await expect.element(reply).toHaveValue("Wait for the numbers");
  await vi.waitFor(() =>
    expect(document.querySelector("[data-board-reply-attachments]")?.textContent).toContain(
      "notes.md",
    ),
  );

  store().setPrompt(overThread, "Another take");
  await change(new RegExp(`Thread ${DESK_THREAD.id}`));
  await expect
    .element(page.getByText(/Another answer typed for this ask stays where it was/).first())
    .toBeVisible();
  await expect.element(reply).toHaveValue("Wait for the numbers");
  expect(readComposerDraftPrompt(overThread)).toBe("Another take");
});

it("keeps the Work stage across profile and environment changes without showing reader data", async () => {
  using _environment = installFakeEnvironment([THREAD, DESK_THREAD]);
  const board = {
    desks: [
      {
        name: "Render scenarios",
        slug: "render",
        thread: `t3-thread://v2/${ENVIRONMENT_ID}/${DESK_THREAD.id}`,
        items: [
          {
            id: "release",
            type: "decide",
            ask: "Roll out offline mode to all users?",
            summary:
              "The pilot passed QA. Full rollout will enable offline access for every account.",
            options: ["Start rollout*", "Keep the pilot"],
            thread: `t3-thread://v2/${ENVIRONMENT_ID}/${DESK_THREAD.id}`,
          },
        ],
        today: [{ t: "", text: "Shipped the pilot" }],
        benchmarks: [
          {
            id: "run__raw-filename__1",
            createdAt: "2026-12-09T16:00:00Z",
            benchmarkVersion: "v1",
            tier: "screen",
            sample: "raw-filename.jsonl",
            stateDigest: "state-a",
            config: { model: "test", promptVersion: "one" },
            codeVersion: "commit",
            short: 0,
            readings: 189,
            trapCatchRate: 0.9,
            criticalMissRate: 0.04,
            falseAlarmRate: 0.08,
            failedReadings: 0,
          },
        ],
      },
    ],
  };
  const runs = board.desks[0]!.benchmarks;
  for (const day of [2, 3]) {
    runs.push({
      ...runs[0]!,
      id: "run__raw-filename__" + day,
      createdAt: `2026-12-0${day}T16:00:00Z`,
      readings: 74,
      stateDigest: "state-b",
      trapCatchRate: day / 4,
    });
  }
  updateForkSettings({ boardEnabled: true });
  using _board = declareBoard(() => board);
  useBoardPanelStore.setState({ open: false, selection: null, choices: {} });
  const { app, router } = await mountBoard();
  await using _app = app;
  await act(() => router.navigate({ to: "/board", search: { boardView: "home" } }));
  const profile = page.getByRole("button", { name: /^Home profile/ });
  const selectProfile = async (name: string) => {
    await profile.click();
    await page.getByRole("menuitemradio", { name, exact: true }).click();
  };
  await expect.element(page.getByText("Screening · 189 readings")).toBeVisible();
  await expect.element(page.getByText("View run details")).toBeVisible();
  await expect.element(page.getByText(/One run on this set/)).toBeVisible();
  const decision = page.getByRole("button", { name: /^Roll out offline mode/ });
  await decision.hover();
  const highlight = decision.element();
  expect(parseFloat(getComputedStyle(highlight).borderRadius)).toBeGreaterThan(0);
  const answer = page.getByRole("button", { name: /^Start rollout/ }).element();
  expect(
    answer.getBoundingClientRect().top - highlight.getBoundingClientRect().bottom,
  ).toBeGreaterThanOrEqual(8);

  const earlier = page.getByRole("button", { name: /Earlier trend.*74 readings.*2 runs/ });
  await expect.element(earlier).toBeVisible();
  expect(earlier.element().querySelectorAll("polyline")).toHaveLength(3);
  await earlier.click();
  await expect.element(page.getByText("Compare all 2 runs")).toBeVisible();
  const today = page.getByRole("button", { name: /^Today/, expanded: false });
  await today.click();
  await expect.element(page.getByText("Shipped the pilot")).toBeVisible();
  const back = page.getByRole("button", { name: "Back", exact: true });
  const picker = page.getByRole("button", { name: /^View:/ });
  const homeX = picker.element().getBoundingClientRect().x;
  await page
    .getByRole("button", { name: /^Today/ })
    .first()
    .click();
  await expect.element(picker).toHaveAccessibleName("View: Today");
  expect(picker.element().getBoundingClientRect().x).toBeCloseTo(homeX, 0);
  await picker.click();
  await page.getByRole("menuitemradio", { name: /^Running/ }).click();
  await expect.element(picker).toHaveAccessibleName("View: Running");
  await back.click();
  await expect.element(picker).toHaveAccessibleName("View: Home");
  await page.getByRole("button", { name: /^Running now/ }).click();
  await expect.element(picker).toHaveAccessibleName("View: Running");
  await back.click();
  await expect.element(picker).toHaveAccessibleName("View: Home");
  await expect.element(page.getByRole("button", { name: /^Start rollout/ })).toBeVisible();
  await page.getByRole("button", { name: "24h", exact: true }).click();
  await selectProfile("Work");
  expect(page.getByText("Reader benchmarks").query()).toBeNull();
  await expect
    .element(page.getByRole("button", { name: "1h", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await page.getByText("Stage unknown").first().click();
  await page.getByRole("textbox", { name: "Next step" }).fill("Check production events");
  for (const name of ["Scope", "Build", "QA", "Full production rollout"]) {
    await page.getByRole("button", { name, exact: true }).click();
  }
  await expect.element(page.getByText("Live · verifying")).toBeVisible();
  await act(() =>
    router.navigate({
      to: "/board",
      search: { boardView: "home", boardEnvironment: ENVIRONMENT_ID },
    }),
  );
  await page.viewport(390, 880);
  await page
    .getByRole("button", { name: /^Needs you \d/ })
    .first()
    .click();
  await expect.element(picker).toHaveAccessibleName("View: Needs you");
  const group = page.getByRole("button", { name: /^Group:/ });
  await expect.element(group).toBeVisible();
  expect(group.element().getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth);
  await back.click();
  await expect.element(picker).toHaveAccessibleName("View: Home");
  expect(router.state.location.search.boardEnvironment).toBe(ENVIRONMENT_ID);
  await page.viewport(1400, 900);
  await page.getByText("Live · verifying").click();
  await expect
    .element(page.getByRole("textbox", { name: "Next step" }))
    .toHaveValue("Check production events");
  await page.getByRole("button", { name: "Analytics verified", exact: true }).click();
  await expect.element(page.getByText("Complete", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reset stage" }).click();
  await selectProfile("Personal");
  await expect.element(page.getByRole("heading", { name: "Reader benchmarks" })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "24h", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "1h", exact: true }).click();
});
