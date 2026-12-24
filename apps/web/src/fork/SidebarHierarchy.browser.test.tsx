import appCss from "../index.css?inline";
import {
  DEFAULT_CLIENT_SETTINGS,
  ORCHESTRATION_V2_WS_METHODS,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type OrchestrationProjectShell,
  type OrchestrationV2ShellStreamItem,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import { createMemoryHistory } from "@tanstack/react-router";
import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import Sidebar from "~/components/Sidebar";
import { SidebarProvider } from "~/components/ui/sidebar";
import { ToastProvider } from "~/components/ui/toast";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { getRouter } from "~/router";

import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  threadWithHistory,
  updateFakeThread,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";
import { DEFAULT_FORK_SETTINGS, readForkSettings, updateForkSettings } from "./forkSettings";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the Board suites' harness: a fake driver for the environment's socket
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const CODEX = ProviderInstanceId.make("codex");
const AT = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
const project: OrchestrationProjectShell = {
  id: PROJECT_ID,
  title: "desk",
  workspaceRoot: "/projects/desk",
  repositoryIdentity: null,
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function shell(
  id: string,
  title: string,
  options: {
    readonly bot?: boolean;
    /** A coding lane an agent started in its own worktree. */
    readonly lane?: boolean;
    readonly failed?: boolean;
    readonly running?: boolean;
    /**
     * The thread it was started from. A lane `delegate_task` started (`delegatedFrom`) is listed
     * nowhere upstream and offers no placement entry, so these lanes name their parent by lineage.
     */
    readonly parent?: string;
  } = {},
): OrchestrationV2ThreadShell {
  const runId = options.failed || options.running ? RunId.make(`${id}-run`) : null;
  return {
    id: ThreadId.make(id),
    projectId: PROJECT_ID,
    title,
    providerInstanceId: CODEX,
    modelSelection: { instanceId: CODEX, model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: options.lane ? `/worktrees/${id}` : null,
    activeProviderThreadId: null,
    lineage: {
      rootThreadId: ThreadId.make(options.parent ?? id),
      parentThreadId: options.parent === undefined ? null : ThreadId.make(options.parent),
      relationshipToParent: null,
    },
    forkedFrom: null,
    createdBy: options.bot ? "agent" : "user",
    creationSource: "web",
    latestRunId: runId,
    activeRunId: options.running ? runId : null,
    status: options.running ? "running" : options.failed ? "failed" : "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: AT,
    updatedAt: AT,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
  };
}

const threads = [
  shell("mine", "My own thread"),
  shell("nightly", "Nightly scan", { bot: true, lane: true }),
  shell("jobs", "Desk · scheduled jobs", { bot: true }),
  shell("broken", "Broken watcher", { bot: true, lane: true, failed: true }),
  shell("runner", "Running sweep", { bot: true, lane: true, running: true }),
  shell("pointer", "👉 Pick a flight", { bot: true }),
  shell("digest", "Chief · inbox digest · Nov 26", { bot: true }),
  shell("nightly-lane", "Nightly subtask", { bot: true, lane: true, parent: "mine" }),
];

/** The environment serves the desk project and these threads until disposed. */
function seedEnvironment(): Disposable {
  const stack = new DisposableStack();
  stack.use(installFakeEnvironment([]));
  // The fake's own fixtures can't make a bot thread outside a lane, a worktree lane or a failed run.
  stack.use(
    answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribeShell, () =>
      Stream.concat(
        Stream.make<OrchestrationV2ShellStreamItem[]>(
          {
            kind: "snapshot",
            snapshot: {
              schemaVersion: 1,
              snapshotSequence: 1,
              projects: [project],
              threads,
              archivedThreads: [],
            },
          },
          { kind: "synchronized" },
        ),
        Stream.never,
      ),
    ),
  );
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  stack.defer(() => updateForkSettings(DEFAULT_FORK_SETTINGS));
  return stack;
}

describe("Nested background threads", () => {
  it("nests lanes under their parent, lists parentless ones, and has no drawer", async () => {
    using _environment = seedEnvironment();
    updateForkSettings({ sidebarHierarchyEnabled: true, sidebarFilterPresets: [] });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await expect.element(screen.getByText("My own thread")).toBeInTheDocument();
    // The All | Needs me switch is gone, and with no saved views nothing takes its height.
    expect(screen.getByRole("button", { name: "All", exact: true }).query()).toBeNull();
    expect(document.querySelector('[data-testid="sidebar-filter-bar"]')).toBeNull();
    await expect.element(screen.getByText("👉 Pick a flight")).toBeInTheDocument();
    // A report a bot opened on its own stays in the list.
    await expect.element(screen.getByText("Chief · inbox digest · Nov 26")).toBeInTheDocument();
    // Lanes with no known parent, scheduled jobs included, are ordinary rows where upstream
    // lists them (the failed one in the closed Working shelf).
    await expect.element(screen.getByText("Nightly scan")).toBeInTheDocument();
    await expect.element(screen.getByText("Desk · scheduled jobs")).toBeInTheDocument();
    expect(document.querySelector('[data-testid="sidebar-bot-header"]')).toBeNull();
    // The parent's finished lane folds behind its toggle.
    await expect
      .element(screen.getByTestId("fork-nested-finished-toggle"))
      .toHaveTextContent("1 finished");
    expect(document.body.textContent).not.toContain("Nightly subtask");
  });

  it("moves a single thread between the main sidebar and under its parent from its menu", async () => {
    using stack = new DisposableStack();
    stack.use(seedEnvironment());
    updateForkSettings({ sidebarHierarchyEnabled: true, sidebarFilterPresets: [] });
    stack.defer(() => localStorage.removeItem("t3code:fork:sidebar-open-finished"));
    const laneKey = `${ENVIRONMENT_ID}:nightly-lane`;
    const row = (id: string) =>
      document.querySelector<HTMLElement>(`[data-sidebar-row="${ENVIRONMENT_ID}:${id}"]`);
    const nested = () =>
      document.querySelector<HTMLElement>(
        `[data-testid="fork-nested-child"][data-thread-key="${laneKey}"]`,
      );

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("My own thread")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("fork-nested-finished-toggle"));
    await vi.waitFor(() => expect(nested()).not.toBeNull());

    // The nested lane comes out to the main list.
    await userEvent.click(nested()!, { button: "right" });
    await page.getByRole("menuitem", { name: "Move to main sidebar" }).click();
    await vi.waitFor(() => expect(row("nightly-lane")).not.toBeNull());
    expect(nested()).toBeNull();
    expect(JSON.parse(localStorage.getItem("t3code:fork:settings:v1")!)).toMatchObject({
      threadPlacementOverrides: { [laneKey]: "main" },
    });

    // And goes back under its parent, which drops the override.
    await userEvent.click(row("nightly-lane")!, { button: "right" });
    await page.getByRole("menuitem", { name: "Nest under parent" }).click();
    await vi.waitFor(() => expect(nested()).not.toBeNull());
    expect(
      JSON.parse(localStorage.getItem("t3code:fork:settings:v1")!).threadPlacementOverrides,
    ).toEqual({});
  });

  it("fits saved views into a narrow sidebar", async () => {
    using stack = new DisposableStack();
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());
    await page.viewport(1200, 800);
    stack.use(seedEnvironment());
    const projectKey = scopedProjectKey(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID));
    updateForkSettings({
      sidebarHierarchyEnabled: true,
      sidebarFilterPresets: [{ id: "bots", name: "Bots", projectKeys: [projectKey] }],
    });

    await using screen = await render(
      <div style={{ width: 250, height: 700, display: "flex" }}>
        <SidebarProvider style={{ height: 700, minHeight: 700 }}>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      </div>,
    );
    await expect.element(screen.getByText("My own thread")).toBeInTheDocument();

    // Saved views are all the bar holds; the All | Needs me switch is gone.
    expect(
      [...document.querySelectorAll('[data-slot="toggle"]')].filter(
        (toggle) => toggle.closest('[aria-label="Sidebar view"]') === null,
      ),
    ).toEqual([]);

    // The saved view's label is centered; its delete badge floats over the corner.
    const chip = screen.getByRole("button", { name: "Bots", exact: true }).element() as HTMLElement;
    const chipStyle = getComputedStyle(chip);
    expect(chipStyle.paddingLeft).toBe(chipStyle.paddingRight);
    const remove = screen.getByRole("button", { name: "Delete view Bots" }).element();
    expect(getComputedStyle(remove).position).toBe("absolute");
    const restWidth = chip.offsetWidth;
    await userEvent.hover(chip);
    await vi.waitFor(() => expect(getComputedStyle(remove).opacity).toBe("1"));
    expect(chip.offsetWidth).toBe(restWidth);

    // The project menu says how to pick several, and ⌘/Ctrl-click adds one without closing it.
    await userEvent.click(screen.getByRole("button", { name: "Bots", exact: true }));
    (document.querySelector<HTMLElement>('button[aria-label^="Projects"]') as HTMLElement).click();
    await vi.waitFor(() =>
      expect(
        document.querySelector('[data-testid="project-scope-multi-select-hint"]')?.textContent,
      ).toMatch(/Shift or (⌘|Ctrl)-click to select multiple/),
    );
    await userEvent.click(page.getByRole("option", { name: /desk/ }), {
      modifiers: ["ControlOrMeta"],
    });
    await expect.element(page.getByTestId("project-scope-multi-select-hint")).toBeVisible();
    await expect
      .element(page.getByRole("option", { name: /desk/ }))
      .toHaveAttribute("aria-selected", "true");

    // The delete badge overhangs the chip, but not over Save view beside it.
    await userEvent.keyboard("{Escape}");
    const saveView = screen.getByRole("button", { name: "Save view" });
    await expect.element(saveView).toBeVisible();
    await userEvent.hover(chip);
    await vi.waitFor(() => expect(getComputedStyle(remove).opacity).toBe("1"));
    const save = saveView.element().getBoundingClientRect();
    expect(remove.getBoundingClientRect().right).toBeGreaterThan(save.left);
    expect(document.elementFromPoint(save.left + 1, save.top + save.height / 3)).toBe(
      saveView.element(),
    );
  });

  it("puts a deleted saved view back in its place from the toast's Undo", async () => {
    using _environment = seedEnvironment();
    const projectKey = scopedProjectKey(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID));
    const presets = [
      { id: "bots", name: "Bots", projectKeys: [projectKey] },
      { id: "home", name: "Home", projectKeys: ["elsewhere"] },
    ];
    updateForkSettings({ sidebarHierarchyEnabled: true, sidebarFilterPresets: presets });
    await using _toasts = await render(<ToastProvider>{null}</ToastProvider>);
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const remove = screen.getByRole("button", { name: "Delete view Bots" });
    await expect.element(remove).toBeInTheDocument();
    (remove.element() as HTMLElement).click();
    await expect.element(remove).not.toBeInTheDocument();
    await expect.element(page.getByText("Deleted the Bots view")).toBeInTheDocument();

    (page.getByRole("button", { name: "Undo" }).element() as HTMLElement).click();
    await expect.element(remove).toBeInTheDocument();
    expect(readForkSettings().sidebarFilterPresets).toEqual(presets);
  });

  it("is upstream's sidebar when turned off", async () => {
    using _environment = seedEnvironment();
    updateForkSettings({ sidebarHierarchyEnabled: false });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await expect.element(screen.getByText("Nightly scan")).toBeInTheDocument();
    expect(document.querySelector('[data-testid="sidebar-filter-bar"]')).toBeNull();
    expect(document.querySelector('[data-testid="fork-nested-pill"]')).toBeNull();
  });
});

describe("A waiting thread's row", () => {
  it("says what it waits for in the machine's place, from one read, until answered", async () => {
    using stack = new DisposableStack();
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());
    await page.viewport(1200, 800);

    const calm = threadWithHistory("calm", 1);
    const waiting = threadWithHistory("waiting", 1);
    const requestId = RuntimeRequestId.make("waiting-ask");
    const cardId = TurnItemId.make(`turn-item:runtime-request:${requestId}`);
    const question =
      "Which layout should I plan for the left wall, the deep shelves or the shallow?";
    const asking = {
      ...waiting,
      pendingRuntimeRequest: { id: requestId, kind: "user_input", createdAt: AT },
    } satisfies FakeThread;
    stack.use(installFakeEnvironment([calm, asking]));
    const reads: string[] = [];
    stack.use(
      answerRpc(
        ORCHESTRATION_V2_WS_METHODS.getTurnItem,
        (input: { readonly threadId: ThreadId; readonly itemId: TurnItemId }) => {
          reads.push(input.itemId);
          return Effect.succeed({
            item: {
              ...waiting.items[0]!,
              id: cardId,
              status: "waiting",
              completedAt: null,
              type: "user_input_request",
              requestId,
              responseMode: "message",
              questions: [
                {
                  id: "layout",
                  header: "Layout",
                  question,
                  required: true,
                  allowCustomAnswer: true,
                  options: [],
                },
              ],
            },
          });
        },
      ),
    );
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
      sidebarRowLayout: {
        top: ["projectName", "spacer", "time"],
        middle: ["title"],
        bottom: ["environment:wide", "spacer", "agents"],
      },
    });

    const router = getRouter(createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/calm`] }));
    await router.load();
    await using _screen = await render(<AppRoot router={router} />, { router: false });
    const machine = "Render scenarios";
    const row = (id: string) =>
      document.querySelector<HTMLElement>(`[data-sidebar-row="${ENVIRONMENT_ID}:${id}"]`)!;
    await expect.element(page.getByText(question)).toBeVisible();
    expect(row("calm").textContent).toContain(machine);
    expect(row("waiting").textContent).not.toContain(machine);
    expect(row("waiting").getBoundingClientRect().height).toBe(
      row("calm").getBoundingClientRect().height,
    );
    expect(reads).toEqual([cardId]);

    updateFakeThread(waiting);
    await expect.element(page.getByText(question)).not.toBeInTheDocument();
    expect(row("waiting").textContent).toContain(machine);
    expect(reads).toEqual([cardId]);
  });
});
