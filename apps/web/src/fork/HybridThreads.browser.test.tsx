import appCss from "../index.css?inline";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  type LocalApi,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import Sidebar from "~/components/Sidebar";
import { SidebarProvider } from "~/components/ui/sidebar";
import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { useThreadRouteTarget } from "~/hooks/useThreadRouteTarget";
import { readLocalApi } from "~/localApi";
import { useProjects, useQuietThreadShells } from "~/state/entities";
import { makeThreadFixture } from "~/test-fixtures";
import type { Project } from "~/types";

import { render } from "../../test/render";
import { DEFAULT_FORK_SETTINGS, updateForkSettings } from "./forkSettings";
import type { SidebarSpace } from "./spaces.logic";
import { resetNestedThreadsState } from "./useNestedThreads";

vi.mock("../state/entities", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("../localApi", { spy: true });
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

/** Threads and the open route the mocked hooks read, which a test can change while rendered. */
function createWorld(initial: readonly EnvironmentThreadShell[]) {
  let threads = initial;
  let route: ThreadId | null = null;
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
  vi.mocked(useThreadRouteTarget).mockImplementation(() => {
    const id = useSyncExternalStore(subscribe, () => route);
    return id === null ? null : { kind: "server", threadRef: scopeThreadRef(env, id) };
  });
  return {
    setThreads: (next: readonly EnvironmentThreadShell[]) => {
      threads = next;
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
  updateForkSettings({ sidebarHierarchyEnabled: true, sidebarFilterPresets: [], ...fork });
  stack.defer(() => updateForkSettings({ ...DEFAULT_FORK_SETTINGS, spacesEnabled: false }));
  resetNestedThreadsState();
  stack.defer(resetNestedThreadsState);
  for (const storageKey of [
    "t3code:fork:sidebar-bot-expanded",
    "t3code:fork:sidebar-bot-collapsed-groups",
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
  stack.defer(() => vi.mocked(useThreadRouteTarget).mockReset());
  return createWorld(threads);
}

async function renderSidebar() {
  return render(
    <div style={{ width: 280, height: 900, display: "flex" }}>
      <SidebarProvider style={{ height: 900, minHeight: 900 }}>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>
    </div>,
  );
}

const row = (entry: { readonly id: ThreadId }) =>
  document.querySelector<HTMLElement>(`[data-sidebar-row="${key(entry)}"]`);
const pillOf = (entry: { readonly id: ThreadId }) =>
  row(entry)?.querySelector<HTMLElement>('[data-testid="fork-nested-pill"]') ?? null;
const nestedTitles = () =>
  [...document.querySelectorAll<HTMLElement>('[data-testid="fork-nested-child"]')].map(
    (element) => element.dataset.threadKey,
  );
const navigatedTo = (navigate: ReturnType<typeof vi.fn>) =>
  navigate.mock.calls.map(
    (call) => (call[0] as { params?: { threadId?: string } }).params?.threadId,
  );

describe("Hybrid nested threads", () => {
  it("nests a parent's active lanes under its row and rolls finished ones into its drawer group", async () => {
    using stack = new DisposableStack();
    const parent = shell("Parent thread");
    const idle = shell("Idle thread");
    const running = shell("Lane running", { from: "Parent thread", bot: true, status: "running" });
    const asks = shell("Lane asks", { from: "Parent thread", bot: true, status: "approval" });
    const world = setup(stack, [parent, idle, running, asks]);
    await using screen = await renderSidebar();
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
    await vi.waitFor(() => expect(row(parent)).not.toBeNull());

    // One pill on the parent: the approval leads, two active, closed.
    await vi.waitFor(() => expect(pillOf(parent)).not.toBeNull());
    const pill = pillOf(parent)!;
    expect(pill.dataset.status).toBe("approval");
    expect(pill.textContent).toBe("2");
    expect(pill.getAttribute("aria-expanded")).toBe("false");
    expect(pillOf(idle)).toBeNull();
    expect(nestedTitles()).toEqual([]);
    // Nothing of the lanes in the list or the drawer.
    expect(row(running)).toBeNull();
    expect(document.querySelector('[data-testid="sidebar-bot-header"]')).toBeNull();

    // The pill opens the children without opening the parent.
    await userEvent.click(pill);
    await vi.waitFor(() => expect(nestedTitles()).toEqual([key(asks), key(running)]));
    expect(navigate).not.toHaveBeenCalled();
    expect(pillOf(parent)!.getAttribute("aria-expanded")).toBe("true");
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

    await userEvent.click(page.getByRole("button", { name: /^Lane running/ }));
    expect(navigatedTo(navigate)).toEqual(["Lane running"]);

    // Both lanes finish: the pill and nested rows go, and the lanes fold into the drawer.
    world.setThreads([
      parent,
      idle,
      shell("Lane running", { from: "Parent thread", bot: true, status: "completed" }),
      shell("Lane asks", { from: "Parent thread", bot: true, status: "completed" }),
    ]);
    await vi.waitFor(() => expect(pillOf(parent)).toBeNull());
    expect(nestedTitles()).toEqual([]);
    const toggle = page.getByTestId("sidebar-bot-shelf-toggle");
    await vi.waitFor(() =>
      expect(toggle.element().textContent?.replace(/\s+/g, " ")).toMatch(/^Bot \/ Background ?2$/),
    );
    await userEvent.click(toggle);
    const group = page.getByTestId(`sidebar-bot-group-${key(parent)}`);
    await expect.element(group).toBeInTheDocument();
    expect(group.element().textContent).toContain("Parent thread");
    expect(group.element().textContent).toContain("2");
    await expect.element(page.getByText("Lane asks")).toBeInTheDocument();
    // A group folds on its own.
    await userEvent.click(group.getByRole("button"));
    await vi.waitFor(() => expect(row(asks)).toBeNull());
    expect(row(parent)).not.toBeNull();
  });

  it("opens the parent of an active lane that is open, unless the user closed it", async () => {
    using stack = new DisposableStack();
    const parent = shell("Parent thread");
    const running = shell("Lane running", { from: "Parent thread", bot: true, status: "running" });
    const world = setup(stack, [parent, running]);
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

    // Open, then the lane finishes: badge and drawer go.
    await userEvent.click(badge);
    await expect.element(page.getByTestId("space-grid-children-drawer")).toBeInTheDocument();
    world.setThreads([
      parent,
      shell("Tile lane", { from: "Pinned parent", bot: true, status: "completed" }),
      other,
    ]);
    await vi.waitFor(() =>
      expect(document.querySelector('[data-testid="space-grid-children-drawer"]')).toBeNull(),
    );
    expect(document.querySelector('[data-testid^="space-grid-child-badge-"]')).toBeNull();
  });
});
