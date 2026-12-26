import appCss from "../index.css?inline";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { LocalApi } from "@t3tools/contracts/ipc";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import Sidebar from "~/components/Sidebar";
import { SidebarMenu, SidebarProvider } from "~/components/ui/sidebar";
import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { useThreadRouteTarget } from "~/hooks/useThreadRouteTarget";
import { readLocalApi } from "~/localApi";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import {
  useDelegatedUnderParent,
  useProjects,
  useQuietThreadShells,
  useServerConfigs,
} from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { makeThreadFixture } from "~/test-fixtures";
import { useThreadPopoutStore, type ThreadPopout } from "~/threadPopoutStore";
import type { Project } from "~/types";

import { render } from "../../test/render";
import { DEFAULT_FORK_SETTINGS, readForkSettings, updateForkSettings } from "./forkSettings";
import { launchMessageItemId } from "./launchedLanes";
import { readFirstTurnItem } from "./launcherLookup";
import { RunningThreadsIndicator } from "./RunningThreadsIndicator";
import type { SidebarSpace } from "./spaces.logic";
import { reloadLauncherCache, resetLauncherCache } from "./useLaunchedLanes";
import { resetNestedThreadsState } from "./useNestedThreads";

/* oxlint-disable t3code/no-mock-soup-in-tests -- the Sidebar suites' harness: the sidebar alone, over fixed projects, threads and routes */
vi.mock("../state/entities", { spy: true });
vi.mock("../state/environments", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("../localApi", { spy: true });
vi.mock("./launcherLookup", { spy: true });
vi.mock("../components/sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

const env = EnvironmentId.make("local");

function project(id: string, title: string): Project {
  return {
    id: ProjectId.make(id),
    environmentId: env,
    title,
    workspaceRoot: `/projects/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
    projectIcon: { kind: "monogram", text: title.slice(0, 1), color: "blue" },
  };
}

const desk = project("desk", "Desk");
const lab = project("lab", "Lab");
const repo = project("repo", "Repo");
const projectKey = (entry: Project) => `${env}:${entry.workspaceRoot}`;

type Status = "running" | "completed" | "approval" | "input";

function shell(
  id: string,
  options: {
    readonly project?: Project;
    readonly from?: string;
    readonly status?: Status;
    readonly bot?: boolean;
    readonly updatedAt?: string;
  } = {},
): EnvironmentThreadShell {
  const status = options.status;
  const base = makeThreadFixture({
    environmentId: env,
    id: ThreadId.make(id),
    projectId: (options.project ?? desk).id,
    title: id,
    ...(status === "running" || status === "completed"
      ? {
          latestRun: {
            runId: RunId.make(`${id}-run`),
            status,
            requestedAt: null,
            startedAt: null,
            completedAt: null,
            assistantMessageId: null,
          },
        }
      : {}),
  });
  return {
    ...base,
    source: { ...base.source, createdBy: options.bot ? "agent" : "user" },
    delegatedFrom:
      options.from === undefined
        ? null
        : { environmentId: env, threadId: ThreadId.make(options.from), title: "" },
    hasPendingApprovals: status === "approval",
    hasPendingUserInput: status === "input",
    ...(options.updatedAt === undefined ? {} : { updatedAt: options.updatedAt }),
  };
}

const key = (entry: { readonly id: ThreadId }) => `${env}:${entry.id}`;
const COLLAPSED_PARENTS_KEY = "t3code:fork:sidebar-collapsed-parents";
/** Parents the user collapsed in an earlier session. */
const collapseParents = (...parents: Array<{ readonly id: ThreadId }>) =>
  localStorage.setItem(COLLAPSED_PARENTS_KEY, JSON.stringify(parents.map(key)));

/** Threads and the open route the mocked hooks read, which a test can change while rendered. */
function createWorld(initial: readonly EnvironmentThreadShell[]) {
  let threads = initial;
  let route: ThreadId | null = null;
  let connected: readonly EnvironmentId[] = [env];
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const notify = () => {
    for (const listener of listeners) listener();
  };
  vi.mocked(useQuietThreadShells).mockImplementation(() =>
    useSyncExternalStore(subscribe, () => threads),
  );
  vi.mocked(useConnectedEnvironmentIds).mockImplementation(() =>
    useSyncExternalStore(subscribe, () => connected),
  );
  vi.mocked(useThreadRouteTarget).mockImplementation(() => {
    const id = useSyncExternalStore(subscribe, () => route);
    return id === null ? null : { kind: "server", threadRef: scopeThreadRef(env, id) };
  });
  return {
    setThreads: (next: readonly EnvironmentThreadShell[]) => {
      threads = next;
      notify();
    },
    setConnected: (next: readonly EnvironmentId[]) => {
      connected = next;
      notify();
    },
    open: (id: ThreadId | null) => {
      route = id;
      notify();
    },
  };
}

function setup(
  stack: DisposableStack,
  threads: readonly EnvironmentThreadShell[],
  fork: Parameters<typeof updateForkSettings>[0] = {},
) {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  // The Board off: these Spaces keep their Pinned Grid, which Inbox mode drops.
  updateForkSettings({
    sidebarHierarchyEnabled: true,
    sidebarFilterPresets: [],
    boardEnabled: false,
    ...fork,
  });
  stack.defer(() => updateForkSettings({ ...DEFAULT_FORK_SETTINGS, spacesEnabled: false }));
  resetNestedThreadsState();
  stack.defer(resetNestedThreadsState);
  useRightPanelStore.setState({ byThreadKey: {} });
  stack.defer(() => useRightPanelStore.setState({ byThreadKey: {} }));
  for (const storageKey of [
    COLLAPSED_PARENTS_KEY,
    "t3code:fork:sidebar-open-finished",
    "t3code:fork:space-last-threads",
  ]) {
    localStorage.removeItem(storageKey);
    stack.defer(() => localStorage.removeItem(storageKey));
  }
  vi.mocked(useProjects).mockReturnValue([desk, lab, repo]);
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: null,
    defaultProjectFallbackReady: true,
    handleNewThread: vi.fn(),
    routeDraftId: null,
    routeThreadRef: null,
  });
  vi.mocked(readLocalApi).mockReturnValue({
    contextMenu: { show: vi.fn(async () => null), close: vi.fn() },
  } as unknown as LocalApi);
  stack.defer(() => vi.mocked(readLocalApi).mockRestore());
  stack.defer(() => vi.mocked(useQuietThreadShells).mockReset());
  stack.defer(() => vi.mocked(useConnectedEnvironmentIds).mockReset());
  stack.defer(() => vi.mocked(useThreadRouteTarget).mockReset());
  return createWorld(threads);
}

async function renderSidebar(options: { readonly runningPill?: boolean } = {}) {
  return render(
    <div style={{ width: 280, height: 900, display: "flex" }}>
      <SidebarProvider style={{ height: 900, minHeight: 900 }}>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        {options.runningPill ? (
          <SidebarMenu className="flex-row items-center">
            <RunningThreadsIndicator />
          </SidebarMenu>
        ) : null}
      </SidebarProvider>
    </div>,
  );
}

const row = (entry: { readonly id: ThreadId }) =>
  document.querySelector<HTMLElement>(`[data-sidebar-row="${key(entry)}"]`);
const pillOf = (entry: { readonly id: ThreadId }) =>
  row(entry)?.querySelector<HTMLElement>('[data-testid="fork-nested-pill"]') ?? null;
const finishedToggle = () =>
  document.querySelector<HTMLElement>('[data-testid="fork-nested-finished-toggle"]');
const nestedTitles = () =>
  [...document.querySelectorAll<HTMLElement>('[data-testid="fork-nested-child"]')].map(
    (element) => element.dataset.threadKey,
  );
const strip = () => document.querySelector<HTMLElement>('[data-testid="action-needed-strip"]');
const stripRows = () =>
  [...document.querySelectorAll<HTMLElement>('[data-testid="action-needed-row"]')].map(
    (element) => [element.dataset.kind, element.dataset.threadKey],
  );
const navigatedTo = (navigate: ReturnType<typeof vi.fn>) =>
  navigate.mock.calls.map(
    (call) => (call[0] as { params?: { threadId?: string } }).params?.threadId,
  );

describe("Hybrid nested threads", () => {
  it("shows a parent's lanes under its row, and folds finished ones behind a toggle", async () => {
    using stack = new DisposableStack();
    const parent = shell("Parent thread");
    const idle = shell("Idle thread");
    const running = shell("Lane running", { from: "Parent thread", bot: true, status: "running" });
    const asks = shell("Lane asks", { from: "Parent thread", bot: true, status: "approval" });
    const world = setup(stack, [parent, idle, running, asks]);
    await using screen = await renderSidebar();
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
    await vi.waitFor(() => expect(row(parent)).not.toBeNull());

    // One toggle on the parent: the approval leads, two active, open by default.
    await vi.waitFor(() => expect(pillOf(parent)).not.toBeNull());
    const pill = pillOf(parent)!;
    expect(pill.dataset.status).toBe("approval");
    expect(pill.textContent).toBe("2");
    expect(pill.getAttribute("aria-expanded")).toBe("true");
    expect(pillOf(idle)).toBeNull();
    await vi.waitFor(() => expect(nestedTitles()).toEqual([key(asks), key(running)]));
    // No drawer and no list rows for the lanes; the approval shows, so the strip takes no room.
    expect(row(running)).toBeNull();
    expect(document.querySelector('[data-testid="sidebar-bot-header"]')).toBeNull();
    expect(strip()).toBeNull();
    // The children sit right below the parent row, on the connector.
    const parentItem = row(parent)!.closest("li")!;
    expect(
      parentItem.nextElementSibling?.querySelector('[data-testid^="fork-nested-children-"]'),
    ).not.toBeNull();
    const lastElbow = parentItem.nextElementSibling!.querySelector<HTMLElement>(
      "li:last-child > span.rounded-bl-md",
    )!;
    const lastChild =
      parentItem.nextElementSibling!.querySelector<HTMLElement>("li:last-child > button")!;
    const elbowBottom = lastElbow.getBoundingClientRect().bottom;
    const childRect = lastChild.getBoundingClientRect();
    expect(Math.abs(elbowBottom - (childRect.top + childRect.height / 2))).toBeLessThanOrEqual(1);

    // The toggle sits on the meta line, below the status slot that hover widens.
    const slot = row(parent)!.querySelector<HTMLElement>('[class*="group/sidebar-status-slot"]')!;
    expect(pill.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      slot.getBoundingClientRect().bottom,
    );

    // The toggle collapses the children without opening the parent, and the strip offers the
    // approval it hides; the choice survives a reload.
    await userEvent.click(pill);
    await vi.waitFor(() => expect(nestedTitles()).toEqual([]));
    expect(navigate).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(COLLAPSED_PARENTS_KEY)!)).toEqual([key(parent)]);
    await vi.waitFor(() => expect(stripRows()).toEqual([["approval", key(asks)]]));
    await userEvent.click(pillOf(parent)!);
    await vi.waitFor(() => expect(nestedTitles()).toEqual([key(asks), key(running)]));
    expect(JSON.parse(localStorage.getItem(COLLAPSED_PARENTS_KEY)!)).toEqual([]);

    // With no thread open, a plain click opens the lane beside its parent, which opens.
    await userEvent.click(page.getByRole("button", { name: /^Lane running/ }));
    expect(navigatedTo(navigate)).toEqual(["Parent thread"]);
    expect(
      selectThreadRightPanelState(
        useRightPanelStore.getState().byThreadKey,
        scopeThreadRef(env, parent.id),
      ).surfaces.map((surface) => surface.id),
    ).toEqual(["thread:Lane running"]);

    // Both lanes finish: they fold behind "2 finished", and the toggle shows a quiet count.
    world.setThreads([
      parent,
      idle,
      shell("Lane running", { from: "Parent thread", bot: true, status: "completed" }),
      shell("Lane asks", { from: "Parent thread", bot: true, status: "completed" }),
    ]);
    await vi.waitFor(() => expect(nestedTitles()).toEqual([]));
    expect(pillOf(parent)!.dataset.status).toBe("finished");
    expect(pillOf(parent)!.textContent).toBe("2");
    expect(finishedToggle()!.textContent).toBe("2 finished");
    expect(finishedToggle()!.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(finishedToggle()!);
    await vi.waitFor(() => expect(nestedTitles()).toHaveLength(2));
    expect(JSON.parse(localStorage.getItem("t3code:fork:sidebar-open-finished")!)).toEqual([
      key(parent),
    ]);
    await userEvent.click(finishedToggle()!);
    await vi.waitFor(() => expect(nestedTitles()).toEqual([]));
    expect(row(parent)).not.toBeNull();
  });

  it("holds a hidden parent's live lanes under a dimmed row that opens it", async () => {
    using stack = new DisposableStack();
    // The Desk Space lists Desk only; Lab falls to Home, so the parent is out of scope while its
    // lanes are not.
    const parent = shell("Lab parent", { project: lab });
    const idle = shell("Idle thread");
    const running = shell("Lane running", { from: "Lab parent", bot: true, status: "running" });
    const done = shell("Lane done", { from: "Lab parent", bot: true, status: "completed" });
    const deskSpace = {
      id: "desk",
      name: "Desk",
      icon: "home" as const,
      tint: "indigo" as const,
      projectKeys: [projectKey(desk)],
      gridThreadKeys: [],
      gridLabels: {},
    } satisfies SidebarSpace;
    const homeSpace = { ...deskSpace, id: "home", name: "Home", projectKeys: [] };
    const world = setup(stack, [parent, idle, running, done], {
      spacesEnabled: true,
      spaces: [homeSpace, deskSpace],
      defaultSpaceId: "home",
      activeSpaceId: "desk",
    });
    await using screen = await renderSidebar();
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);

    const dimmed = page.getByTestId(`fork-hidden-parent-${key(parent)}`);
    await expect.element(dimmed).toBeInTheDocument();
    expect(row(parent)).toBeNull();
    await vi.waitFor(() => expect(nestedTitles()).toEqual([key(running)]));
    expect(finishedToggle()!.textContent).toBe("1 finished");
    expect(dimmed.element().querySelector('[data-testid="fork-nested-pill"]')?.textContent).toBe(
      "1",
    );
    await userEvent.click(dimmed.getByText("Lab parent"));
    expect(navigatedTo(navigate)).toEqual(["Lab parent"]);

    // Once its lanes leave the list, the dimmed row goes. (Settled ones leave it only with a
    // server config loaded; the unit tests cover that.)
    world.setThreads([parent, idle]);
    await vi.waitFor(() =>
      expect(document.querySelector('[data-testid^="fork-hidden-parent-"]')).toBeNull(),
    );
    expect(nestedTitles()).toEqual([]);
  });

  it("keeps a snoozed parent's quiet lanes with it until one waits on the user", async () => {
    using stack = new DisposableStack();
    const parent = {
      ...shell("Snoozed parent"),
      snoozedAt: "2026-01-01T00:00:00.000Z",
      snoozedUntil: "2099-01-01T00:00:00.000Z",
    };
    const idle = shell("Idle thread");
    const running = shell("Lane running", { from: "Snoozed parent", bot: true, status: "running" });
    const done = shell("Lane done", { from: "Snoozed parent", bot: true, status: "completed" });
    const world = setup(stack, [parent, idle, running, done]);
    // Snoozing applies only with the environment's server config loaded.
    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([[env, { environment: { environmentId: env } } as never]]),
    );
    stack.defer(() => vi.mocked(useServerConfigs).mockRestore());
    await using _screen = await renderSidebar();

    // The collapsed Snoozed shelf holds the parent and its running and finished lanes.
    await expect.element(page.getByText("Idle thread")).toBeInTheDocument();
    expect(row(parent)).toBeNull();
    expect(document.querySelector('[data-testid^="fork-hidden-parent-"]')).toBeNull();
    expect(nestedTitles()).toEqual([]);

    const asks = shell("Lane asks", { from: "Snoozed parent", bot: true, status: "approval" });
    world.setThreads([parent, idle, running, done, asks]);
    const dimmed = page.getByTestId(`fork-hidden-parent-${key(parent)}`);
    await expect.element(dimmed).toBeInTheDocument();
    await vi.waitFor(() => expect(nestedTitles()).toEqual([key(asks), key(running)]));
  });

  it("opens the parent of an active lane that is open, unless the user closed it", async () => {
    using stack = new DisposableStack();
    const parent = shell("Parent thread");
    const running = shell("Lane running", { from: "Parent thread", bot: true, status: "running" });
    const world = setup(stack, [parent, running]);
    collapseParents(parent);
    world.open(running.id);
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(nestedTitles()).toEqual([key(running)]));
    expect(
      document.querySelector('[data-testid="fork-nested-child"]')!.getAttribute("aria-current"),
    ).toBe("page");
    await userEvent.click(pillOf(parent)!);
    await vi.waitFor(() => expect(nestedTitles()).toEqual([]));
  });

  it("badges a grid tile with active lanes and opens one drawer under the grid", async () => {
    using stack = new DisposableStack();
    const parent = shell("Pinned parent");
    const running = shell("Tile lane", { from: "Pinned parent", bot: true, status: "running" });
    const other = shell("Other pinned");
    const space = {
      id: "home",
      name: "Home",
      icon: "home" as const,
      tint: "indigo" as const,
      projectKeys: [],
      gridThreadKeys: [key(parent), key(other)],
      gridLabels: {},
    } satisfies SidebarSpace;
    const world = setup(stack, [parent, running, other], {
      spacesEnabled: true,
      spaces: [space],
      defaultSpaceId: "home",
      activeSpaceId: "home",
    });
    await using screen = await renderSidebar();
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
    const badge = page.getByTestId(`space-grid-child-badge-${key(parent)}`);
    await expect.element(badge).toBeInTheDocument();
    expect(badge.element().textContent).toBe("1");
    expect(
      document.querySelector(`[data-testid="space-grid-child-badge-${key(other)}"]`),
    ).toBeNull();
    expect(document.querySelector('[data-testid="space-grid-children-drawer"]')).toBeNull();

    await userEvent.click(badge);
    const drawer = page.getByTestId("space-grid-children-drawer");
    await expect.element(drawer).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
    expect(drawer.element().textContent).toContain("1 active");
    expect(nestedTitles()).toEqual([key(running)]);
    // Right under the grid.
    expect(page.getByTestId("space-grid").element().nextElementSibling).toBe(drawer.element());

    // The badge again closes it; so does ×.
    await userEvent.click(badge);
    await vi.waitFor(() =>
      expect(document.querySelector('[data-testid="space-grid-children-drawer"]')).toBeNull(),
    );
    await userEvent.click(badge);
    await userEvent.click(page.getByTestId("space-grid-children-close"));
    await vi.waitFor(() =>
      expect(document.querySelector('[data-testid="space-grid-children-drawer"]')).toBeNull(),
    );

    // Open, then the lane finishes: the badge turns quiet and the drawer folds it away.
    await userEvent.click(badge);
    await expect.element(page.getByTestId("space-grid-children-drawer")).toBeInTheDocument();
    world.setThreads([
      parent,
      shell("Tile lane", { from: "Pinned parent", bot: true, status: "completed" }),
      other,
    ]);
    await vi.waitFor(() => expect(badge.element().getAttribute("data-status")).toBe("finished"));
    await vi.waitFor(() => expect(nestedTitles()).toEqual([]));
    expect(finishedToggle()!.textContent).toBe("1 finished");
    expect(page.getByTestId("space-grid-children-drawer").element().textContent).not.toContain(
      "active",
    );
  });
});

describe("Real bot lanes", () => {
  const at = "2026-11-29T12:00:00.000Z";
  const awaited = [{ taskId: "bash-1", kind: "command", awaited: true }] as const;
  // A running thread the user pinned upstream.
  const parentShell = (id: string): EnvironmentThreadShell => {
    const base = makeThreadFixture({
      environmentId: env,
      id: ThreadId.make(id),
      projectId: desk.id,
      title: id,
      latestRun: {
        runId: RunId.make(`${id}-run`),
        status: "running",
        requestedAt: at,
        startedAt: at,
        completedAt: null,
        assistantMessageId: null,
      },
    });
    return {
      ...base,
      pinnedAt: at,
      runtime: {
        status: "running",
        activeRunId: RunId.make(`${id}-run`),
        providerInstanceId: base.providerInstanceId,
        providerName: null,
        lastError: null,
        updatedAt: at,
      },
    };
  };
  // An agent's lane whose turn ended while an awaited command holds it: the agent tools call it
  // `waiting`, the shell a completed run.
  const laneShell = (
    id: string,
    parentId: ThreadId,
    kind: "launched" | "delegate_task" | "native",
  ): EnvironmentThreadShell => {
    const base = makeThreadFixture({
      environmentId: env,
      id: ThreadId.make(id),
      projectId: desk.id,
      title: id,
      latestRun: {
        runId: RunId.make(`${id}-run`),
        status: "completed",
        requestedAt: at,
        startedAt: at,
        completedAt: at,
        assistantMessageId: null,
      },
      ...(kind === "launched"
        ? {}
        : {
            lineage: {
              rootThreadId: parentId,
              parentThreadId: parentId,
              relationshipToParent: "subagent" as const,
            },
          }),
    });
    return {
      ...base,
      delegatedFrom:
        kind === "launched" ? { environmentId: env, threadId: parentId, title: "" } : null,
      pendingBackgroundTasks: [...awaited],
      source: {
        ...base.source,
        createdBy: "agent",
        creationSource: kind === "native" ? "provider" : "mcp",
      },
    };
  };
  const lanes = (parent: EnvironmentThreadShell) => [
    laneShell("Lane A launched", parent.id, "launched"),
    laneShell("thread:delegated-task:cmd-1", parent.id, "delegate_task"),
    laneShell("Explore agent", parent.id, "native"),
  ];
  // Upstream's set: tasks from a linked environment's thread, by upstream's threadKey.
  const delegateUnder = (threads: readonly EnvironmentThreadShell[]) => {
    const keys = new Set(
      threads
        .filter((thread) => thread.delegatedFrom !== null)
        .map((thread) => threadKey({ environmentId: thread.environmentId, threadId: thread.id })),
    );
    vi.mocked(useDelegatedUnderParent).mockReturnValue(keys);
  };

  it("badges a pinned, running grid tile with its waiting delegated and delegate_task lanes", async () => {
    using stack = new DisposableStack();
    const parent = parentShell("Pinned bot");
    const other = shell("Other pinned");
    const threads = [parent, ...lanes(parent), other];
    const space = {
      id: "home",
      name: "Home",
      icon: "home" as const,
      tint: "indigo" as const,
      projectKeys: [],
      gridThreadKeys: [key(parent), key(other)],
      gridLabels: {},
    } satisfies SidebarSpace;
    setup(stack, threads, {
      spacesEnabled: true,
      spaces: [space],
      defaultSpaceId: "home",
      activeSpaceId: "home",
    });
    delegateUnder(threads);
    stack.defer(() => vi.mocked(useDelegatedUnderParent).mockReset());
    await using _screen = await renderSidebar();

    const badge = page.getByTestId(`space-grid-child-badge-${key(parent)}`);
    await expect.element(badge).toBeInTheDocument();
    expect(badge.element().textContent).toBe("2");
    await userEvent.click(badge);
    const drawer = page.getByTestId("space-grid-children-drawer");
    await expect.element(drawer).toBeInTheDocument();
    expect(drawer.element().textContent).toContain("2 active");
    expect(nestedTitles().toSorted()).toEqual([key(threads[1]!), key(threads[2]!)].toSorted());
    // The provider's own subagent stays inside its parent, out of the list.
    expect(document.body.textContent).not.toContain("Explore agent");
  });

  it("puts the same lanes behind a pill on the pinned row", async () => {
    using stack = new DisposableStack();
    const parent = parentShell("Pinned bot");
    const threads = [parent, ...lanes(parent)];
    setup(stack, threads);
    delegateUnder(threads);
    stack.defer(() => vi.mocked(useDelegatedUnderParent).mockReset());
    await using _screen = await renderSidebar();

    await vi.waitFor(() => expect(pillOf(parent)).not.toBeNull());
    const pill = pillOf(parent)!;
    expect(pill.textContent).toBe("2");
    expect(pill.dataset.status).toBe("working");
    await vi.waitFor(() =>
      expect(nestedTitles().toSorted()).toEqual([key(threads[1]!), key(threads[2]!)].toSorted()),
    );
    expect(document.body.textContent).not.toContain("Explore agent");
  });

  describe("launched in the same environment", () => {
    // t3_thread_launch from a bot's thread on this environment: another project, its own
    // worktree, no lineage parent and no delegatedFrom. Only its first message names the bot.
    const launchedLane = (id: string): EnvironmentThreadShell => {
      const base = makeThreadFixture({
        environmentId: env,
        id: ThreadId.make(`mcp:launch:${id}`),
        projectId: lab.id,
        title: id,
        worktreePath: `/worktrees/${id}`,
        latestRun: {
          runId: RunId.make(`${id}-run`),
          status: "completed",
          requestedAt: at,
          startedAt: at,
          completedAt: at,
          assistantMessageId: null,
        },
      });
      return {
        ...base,
        delegatedFrom: null,
        pendingBackgroundTasks: [...awaited],
        source: { ...base.source, createdBy: "agent", creationSource: "mcp" },
      };
    };
    // The getTurnItem read of each lane's first message, sent by `launcher`.
    const mockFirstItems = (stack: DisposableStack, launcher: ThreadId) => {
      resetLauncherCache();
      stack.defer(resetLauncherCache);
      vi.mocked(useDelegatedUnderParent).mockReturnValue(new Set());
      stack.defer(() => vi.mocked(useDelegatedUnderParent).mockReset());
      vi.mocked(readFirstTurnItem).mockImplementation(
        async (_registry, ref) =>
          ({
            id: launchMessageItemId(ref.threadId),
            threadId: ref.threadId,
            runId: null,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 100,
            status: "completed",
            title: null,
            createdAt: at,
            updatedAt: at,
            type: "user_message",
            createdBy: "agent",
            creationSource: "mcp",
            senderThreadId: launcher,
            messageId: MessageId.make(ref.threadId),
            inputIntent: "turn_start",
            text: "Brief",
            attachments: [],
          }) as unknown as OrchestrationV2TurnItem,
      );
      stack.defer(() => vi.mocked(readFirstTurnItem).mockReset());
    };

    it("badges a pinned, running grid tile with its two launched lanes", async () => {
      using stack = new DisposableStack();
      const parent = parentShell("Pinned bot");
      const other = shell("Other pinned");
      const lanes = [launchedLane("ENG-1"), launchedLane("ENG-2")];
      const threads = [parent, ...lanes, other];
      const space = {
        id: "home",
        name: "Home",
        icon: "home" as const,
        tint: "indigo" as const,
        projectKeys: [],
        gridThreadKeys: [key(parent), key(other)],
        gridLabels: {},
      } satisfies SidebarSpace;
      setup(stack, threads, {
        spacesEnabled: true,
        spaces: [space],
        defaultSpaceId: "home",
        activeSpaceId: "home",
      });
      mockFirstItems(stack, parent.id);
      await using _screen = await renderSidebar();

      const badge = page.getByTestId(`space-grid-child-badge-${key(parent)}`);
      await expect.element(badge).toBeInTheDocument();
      expect(badge.element().textContent).toBe("2");
      // Each lane's first item was read once, whatever the renders.
      expect(
        vi
          .mocked(readFirstTurnItem)
          .mock.calls.map(([, ref]) => ref.threadId)
          .toSorted(),
      ).toEqual(lanes.map((lane) => lane.id).toSorted());
      await userEvent.click(badge);
      const drawer = page.getByTestId("space-grid-children-drawer");
      await expect.element(drawer).toBeInTheDocument();
      expect(drawer.element().textContent).toContain("2 active");
      expect(nestedTitles().toSorted()).toEqual(lanes.map(key).toSorted());
    });

    it("puts a launched lane behind a pill on its launcher's row", async () => {
      using stack = new DisposableStack();
      const parent = parentShell("Pinned bot");
      const lane = launchedLane("ENG-3");
      setup(stack, [parent, lane]);
      mockFirstItems(stack, parent.id);
      await using _screen = await renderSidebar();

      await vi.waitFor(() => expect(pillOf(parent)).not.toBeNull());
      const pill = pillOf(parent)!;
      expect(pill.textContent).toBe("1");
      expect(pill.dataset.status).toBe("working");
      await vi.waitFor(() => expect(nestedTitles()).toEqual([key(lane)]));
      expect(vi.mocked(readFirstTurnItem)).toHaveBeenCalledTimes(1);
    });

    it("waits for an environment to connect before reading, and restores known launchers across reloads", async () => {
      using stack = new DisposableStack();
      const parent = parentShell("Pinned bot");
      const lane = launchedLane("ENG-4");
      const world = setup(stack, [parent, lane]);
      world.setConnected([]);
      mockFirstItems(stack, parent.id);
      await using screen = await renderSidebar();

      await expect.element(page.getByRole("button", { name: "Working 1" })).toBeInTheDocument();
      expect(pillOf(parent)).toBeNull();
      expect(vi.mocked(readFirstTurnItem)).not.toHaveBeenCalled();

      world.setConnected([env]);
      await vi.waitFor(() => expect(nestedTitles()).toEqual([key(lane)]));
      expect(vi.mocked(readFirstTurnItem)).toHaveBeenCalledTimes(1);

      // Simulating a Force Reload while the remote environment has not reconnected yet keeps the
      // lane nested immediately from persisted launcher edges with no extra RPC.
      await screen.unmount();
      world.setConnected([]);
      reloadLauncherCache();
      await using _reloaded = await renderSidebar();

      await vi.waitFor(() => expect(nestedTitles()).toEqual([key(lane)]));
      expect(vi.mocked(readFirstTurnItem)).toHaveBeenCalledTimes(1);
    });
  });
});

describe("Action needed strip", () => {
  const home = {
    id: "home",
    name: "Home",
    icon: "home" as const,
    tint: "indigo" as const,
    projectKeys: [],
    gridThreadKeys: [],
    gridLabels: {},
  } satisfies SidebarSpace;
  const labSpace: SidebarSpace = {
    ...home,
    id: "lab",
    name: "Lab",
    icon: "star",
    tint: "emerald",
    projectKeys: [projectKey(lab)],
  };
  const repoSpace: SidebarSpace = {
    ...home,
    id: "repo",
    name: "Repo",
    icon: "terminal",
    tint: "sky",
    projectKeys: [projectKey(repo)],
  };

  it("lists hidden waiting lanes, approvals first, and jumps across Spaces to open one", async () => {
    using stack = new DisposableStack();
    const brief = shell("Desk brief");
    const deskAsks = shell("Desk lane asks", {
      from: "Desk brief",
      bot: true,
      status: "input",
      updatedAt: "2026-11-28T11:00:00.000Z",
    });
    const labMain = shell("Lab main", { project: lab });
    const labOld = shell("Lab other", { project: lab });
    // The lane runs in Repo's project but was delegated from Lab's thread.
    const labApproves = shell("Lab lane approves", {
      project: repo,
      from: "Lab main",
      bot: true,
      status: "approval",
      updatedAt: "2026-11-28T09:00:00.000Z",
    });
    const world = setup(stack, [brief, deskAsks, labMain, labOld, labApproves], {
      spacesEnabled: true,
      spaces: [home, labSpace, repoSpace],
      defaultSpaceId: "home",
      activeSpaceId: "home",
    });
    // Lab's last thread must not win over the thread picked in the strip.
    localStorage.setItem("t3code:fork:space-last-threads", JSON.stringify({ lab: key(labOld) }));
    collapseParents(brief, labMain);
    await using screen = await renderSidebar();
    const navigate = vi.spyOn(screen.router!, "navigate").mockImplementation(async (options) => {
      const threadId = (options as { params?: { threadId?: string } }).params?.threadId;
      if (threadId !== undefined) world.open(ThreadId.make(threadId));
    });
    await vi.waitFor(() => expect(row(brief)).not.toBeNull());

    await vi.waitFor(() =>
      expect(stripRows()).toEqual([
        ["approval", key(labApproves)],
        ["input", key(deskAsks)],
      ]),
    );
    const stripElement = strip()!;
    expect(stripElement.textContent).toContain("Action needed");
    expect(stripElement.textContent).toContain("approvals first");
    // The other Space's lane names its parent and its Space.
    const approvalRow = page.getByRole("button", { name: "Approval: Lab lane approves" });
    expect(approvalRow.element().textContent).toContain("Lab main");
    expect(
      approvalRow.element().querySelector('[data-testid="action-needed-space"]')?.textContent,
    ).toBe("Lab");

    // Jumps to the parent's Space and opens the lane under its parent, not Lab's last thread.
    await userEvent.click(approvalRow);
    await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("lab"));
    expect(navigatedTo(navigate)).toEqual(["Lab lane approves"]);
    await vi.waitFor(() => expect(nestedTitles()).toEqual([key(labApproves)]));
    expect(pillOf(labMain)!.getAttribute("aria-expanded")).toBe("true");
    expect(readForkSettings().activeSpaceId).toBe("lab");
    // The Desk lane is in another Space now too; the strip still offers it.
    await vi.waitFor(() => expect(stripRows()).toEqual([["input", key(deskAsks)]]));

    // Back in Desk's Space, a click opens the lane's parent row and the lane.
    await userEvent.click(page.getByRole("button", { name: "Input: Desk lane asks" }));
    await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("home"));
    await vi.waitFor(() => expect(nestedTitles()).toEqual([key(deskAsks)]));
    expect(navigatedTo(navigate)).toEqual(["Lab lane approves", "Desk lane asks"]);
    // Lab's lane is in the other Space again.
    await vi.waitFor(() => expect(stripRows()).toEqual([["approval", key(labApproves)]]));
    // The parent stays open after the lane is left: the Desk lane stays out of the strip.
    world.open(brief.id);
    await vi.waitFor(() => expect(nestedTitles()).toEqual([key(deskAsks)]));
    expect(stripRows()).toEqual([["approval", key(labApproves)]]);

    // Once nothing waits, the strip takes no room at all.
    world.setThreads([
      brief,
      shell("Desk lane asks", { from: "Desk brief", bot: true, status: "completed" }),
      labMain,
      labOld,
      shell("Lab lane approves", {
        project: repo,
        from: "Lab main",
        bot: true,
        status: "completed",
      }),
    ]);
    await vi.waitFor(() => expect(strip()).toBeNull());
  });

  it("keeps a Running threads pick over the last thread its Space remembers", async () => {
    using stack = new DisposableStack();
    const brief = shell("Desk brief");
    const labMain = shell("Lab main", { project: lab, status: "running" });
    const labOld = shell("Lab other", { project: lab });
    const world = setup(stack, [brief, labMain, labOld], {
      spacesEnabled: true,
      spaces: [home, labSpace],
      defaultSpaceId: "home",
      activeSpaceId: "home",
    });
    localStorage.setItem("t3code:fork:space-last-threads", JSON.stringify({ lab: key(labOld) }));
    await using screen = await renderSidebar({ runningPill: true });
    const navigate = vi.spyOn(screen.router!, "navigate").mockImplementation(async (options) => {
      const threadId = (options as { params?: { threadId?: string } }).params?.threadId;
      if (threadId !== undefined) world.open(ThreadId.make(threadId));
    });
    await vi.waitFor(() => expect(row(brief)).not.toBeNull());
    await userEvent.click(page.getByTestId("running-threads-pill"));
    await userEvent.click(page.getByRole("button", { name: /Lab main/ }).last());
    await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("lab"));
    await vi.waitFor(() => expect(row(labMain)).not.toBeNull());
    expect(navigatedTo(navigate)).toEqual(["Lab main"]);
  });

  it("lists a waiting lane with no known parent as an ordinary row, out of the strip", async () => {
    using stack = new DisposableStack();
    const mine = shell("My thread");
    const orphan = shell("Orphan lane asks", { from: "Gone parent", bot: true, status: "input" });
    setup(stack, [mine, orphan]);
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(row(orphan)).not.toBeNull());
    expect(strip()).toBeNull();
    expect(document.querySelector('[data-testid^="fork-hidden-parent-"]')).toBeNull();
  });
});

describe("Opening nested lanes in the side panel", () => {
  const panelIds = (id: ThreadId) =>
    selectThreadRightPanelState(
      useRightPanelStore.getState().byThreadKey,
      scopeThreadRef(env, id),
    ).surfaces.map((surface) => surface.id);
  const child = (entry: { readonly id: ThreadId }) =>
    document.querySelector<HTMLElement>(
      `[data-testid="fork-nested-child"][data-thread-key="${key(entry)}"]`,
    )!;
  const sideButton = (entry: { readonly id: ThreadId }) =>
    child(entry).parentElement!.querySelector<HTMLElement>(
      '[data-testid="fork-nested-child-side-panel"]',
    );
  const modifierClick = (element: HTMLElement) =>
    element.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true, ctrlKey: true }),
    );
  const middleClick = (element: HTMLElement) =>
    element.dispatchEvent(
      new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }),
    );
  const modifierEnter = (element: HTMLElement) =>
    element.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
        metaKey: true,
        ctrlKey: true,
      }),
    );

  it("opens a lane beside the open thread on a plain click and Enter by default", async () => {
    using stack = new DisposableStack();
    const parent = shell("Parent thread");
    const other = shell("Other thread");
    const laneA = shell("Lane A", { from: "Parent thread", bot: true, status: "running" });
    const laneB = shell("Lane B", { from: "Parent thread", bot: true, status: "approval" });
    const world = setup(stack, [parent, other, laneA, laneB]);
    expect(readForkSettings().openInSidePanelOnClick).toBe(true);
    world.open(other.id);
    await using screen = await renderSidebar();
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
    await vi.waitFor(() => expect(nestedTitles()).toEqual([key(laneB), key(laneA)]));

    // A plain click: a tab beside the open thread, which stays open.
    await userEvent.click(child(laneA));
    expect(panelIds(other.id)).toEqual(["thread:Lane A"]);
    expect(navigate).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(sideButton(laneA)!.getAttribute("aria-pressed")).toBe("true"));

    // Enter on a focused lane matches the plain click.
    child(laneB).focus();
    await userEvent.keyboard("{Enter}");
    expect(panelIds(other.id)).toEqual(["thread:Lane A", "thread:Lane B"]);
    expect(navigate).not.toHaveBeenCalled();

    // The hover button always opens (or focuses) the tab.
    await userEvent.click(sideButton(laneA)!);
    expect(panelIds(other.id)).toEqual(["thread:Lane A", "thread:Lane B"]);
    expect(navigate).not.toHaveBeenCalled();

    // ⌘/Ctrl-click, ⌘/Ctrl+Enter and a middle click open the lane full screen instead.
    modifierClick(child(laneA));
    expect(navigatedTo(navigate)).toEqual(["Lane A"]);
    modifierEnter(child(laneB));
    expect(navigatedTo(navigate)).toEqual(["Lane A", "Lane B"]);
    middleClick(child(laneA));
    expect(navigatedTo(navigate)).toEqual(["Lane A", "Lane B", "Lane A"]);
    expect(panelIds(other.id)).toEqual(["thread:Lane A", "thread:Lane B"]);

    // Viewing Lane A full screen, a plain click on Lane B opens it beside Lane A.
    navigate.mockClear();
    world.open(laneA.id);
    await vi.waitFor(() => expect(child(laneA).getAttribute("aria-current")).toBe("page"));
    await userEvent.click(child(laneB));
    expect(panelIds(laneA.id)).toEqual(["thread:Lane B"]);
    expect(navigate).not.toHaveBeenCalled();

    // A plain click on the open lane itself opens it beside its parent, which then opens.
    await userEvent.click(child(laneA));
    expect(panelIds(parent.id)).toEqual(["thread:Lane A"]);
    expect(navigatedTo(navigate)).toEqual(["Parent thread"]);
  });

  it("opens a lane full screen on a plain click with the Labs setting off", async () => {
    using stack = new DisposableStack();
    const parent = shell("Parent thread");
    const other = shell("Other thread");
    const laneA = shell("Lane A", { from: "Parent thread", bot: true, status: "running" });
    const laneB = shell("Lane B", { from: "Parent thread", bot: true, status: "approval" });
    const world = setup(stack, [parent, other, laneA, laneB], { openInSidePanelOnClick: false });
    world.open(other.id);
    await using screen = await renderSidebar();
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
    await vi.waitFor(() => expect(nestedTitles()).toEqual([key(laneB), key(laneA)]));
    expect(sideButton(laneA)!.getAttribute("aria-pressed")).toBe("false");

    // ⌘/Ctrl-click: a tab beside the open thread, which stays open.
    modifierClick(child(laneA));
    expect(panelIds(other.id)).toEqual(["thread:Lane A"]);
    expect(navigate).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(sideButton(laneA)!.getAttribute("aria-pressed")).toBe("true"));
    expect(child(laneA).dataset.inSidePanel).toBe("true");
    expect(sideButton(laneB)!.getAttribute("aria-pressed")).toBe("false");

    middleClick(child(laneB));
    expect(panelIds(other.id)).toEqual(["thread:Lane A", "thread:Lane B"]);

    // The context menu offers it first.
    useRightPanelStore.setState({ byThreadKey: {} });
    const show = vi.fn(async () => "fork-open-in-side-panel");
    vi.mocked(readLocalApi).mockReturnValue({
      contextMenu: { show, close: vi.fn() },
    } as unknown as LocalApi);
    child(laneB).dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 4, clientY: 4 }),
    );
    await vi.waitFor(() => expect(panelIds(other.id)).toEqual(["thread:Lane B"]));
    const items = (show.mock.calls[0] as unknown as [Array<{ id: string; label: string }>])[0];
    expect(items[0]).toEqual({ id: "fork-open-in-side-panel", label: "Open in side panel" });
    expect(navigate).not.toHaveBeenCalled();

    // A plain click and Enter open the lane on the main screen; ⌘/Ctrl+Enter beside.
    await userEvent.click(child(laneA));
    expect(navigatedTo(navigate)).toEqual(["Lane A"]);
    child(laneB).focus();
    await userEvent.keyboard("{Enter}");
    expect(navigatedTo(navigate)).toEqual(["Lane A", "Lane B"]);
    modifierEnter(child(laneA));
    expect(panelIds(other.id)).toEqual(["thread:Lane B", "thread:Lane A"]);
    expect(navigatedTo(navigate)).toEqual(["Lane A", "Lane B"]);

    // With no thread open, the hover button opens the lane beside its parent, and the parent.
    navigate.mockClear();
    useRightPanelStore.setState({ byThreadKey: {} });
    world.open(null);
    await vi.waitFor(() => expect(sideButton(laneA)).not.toBeNull());
    await userEvent.click(sideButton(laneA)!);
    expect(panelIds(parent.id)).toEqual(["thread:Lane A"]);
    expect(navigatedTo(navigate)).toEqual(["Parent thread"]);
  });

  it("offers the side panel again once the parent's own window closes", async () => {
    using stack = new DisposableStack();
    const parent = shell("Parent thread");
    const other = shell("Other thread");
    const lane = shell("Lane A", { from: "Parent thread", bot: true, status: "running" });
    const world = setup(stack, [parent, other, lane]);
    stack.defer(() => useThreadPopoutStore.setState({ popouts: [] }));
    const threadRef = scopeThreadRef(env, parent.id);
    // One object for the route, as the app keeps it between renders.
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(sideButton(lane)).not.toBeNull());

    useThreadPopoutStore.setState({
      popouts: [{ key: key(parent), threadRef } as ThreadPopout],
    });
    world.setThreads([parent, { ...other, title: "Renamed" }, lane]);
    await vi.waitFor(() => expect(sideButton(lane)).toBeNull());

    useThreadPopoutStore.setState({ popouts: [] });
    world.setThreads([parent, { ...other, title: "Renamed again" }, lane]);
    await vi.waitFor(() => expect(sideButton(lane)).not.toBeNull());
  });

  it("offers no side panel for the parent row's own menu, only for lanes", async () => {
    using stack = new DisposableStack();
    const parent = shell("Parent thread");
    const lane = shell("Lane A", { from: "Parent thread", bot: true, status: "running" });
    const world = setup(stack, [parent, lane]);
    world.open(parent.id);
    const show = vi.fn(async () => null);
    vi.mocked(readLocalApi).mockReturnValue({
      contextMenu: { show, close: vi.fn() },
    } as unknown as LocalApi);
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(row(parent)).not.toBeNull());
    row(parent)!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 4, clientY: 4 }),
    );
    await vi.waitFor(() => expect(show).toHaveBeenCalled());
    const items = (show.mock.calls[0] as unknown as [Array<{ id: string }>])[0];
    expect(items.some((item) => item.id === "fork-open-in-side-panel")).toBe(false);
  });
});
