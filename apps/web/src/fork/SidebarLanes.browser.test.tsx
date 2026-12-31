import appCss from "../index.css?inline";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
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
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import Sidebar from "~/components/Sidebar";
import { SidebarMenu, SidebarProvider } from "~/components/ui/sidebar";
import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { useThreadRouteTarget } from "~/hooks/useThreadRouteTarget";
import { readLocalApi } from "~/localApi";
import { useDelegatedUnderParent, useProjects, useQuietThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { makeThreadFixture } from "~/test-fixtures";
import type { Project } from "~/types";

import { render } from "../../test/render";
import { DEFAULT_FORK_SETTINGS, readForkSettings, updateForkSettings } from "./forkSettings";
import { launchMessageItemId } from "./launchedLanes";
import { readFirstTurnItem } from "./launcherLookup";
import { RunningThreadsIndicator } from "./RunningThreadsIndicator";
import { reloadLauncherCache, resetLauncherCache } from "./useLaunchedLanes";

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
const projectKey = (entry: Project) => `${env}:${entry.workspaceRoot}`;

const at = "2026-11-29T12:00:00.000Z";
const LAST_THREADS = "t3code:fork:space-last-threads";
const key = (entry: { readonly id: ThreadId }) => `${env}:${entry.id}`;

function shell(id: string, owner: Project, status?: "running"): EnvironmentThreadShell {
  return makeThreadFixture({
    environmentId: env,
    id: ThreadId.make(id),
    projectId: owner.id,
    title: id,
    ...(status === undefined
      ? {}
      : {
          latestRun: {
            runId: RunId.make(`${id}-run`),
            status,
            requestedAt: null,
            startedAt: null,
            completedAt: null,
            assistantMessageId: null,
          },
        }),
  });
}

/** t3_thread_launch from a bot's thread in another project: only its first message names the bot. */
function launchedLane(id: string): EnvironmentThreadShell {
  const base = shell(`mcp:launch:${id}`, lab);
  return {
    ...base,
    worktreePath: `/worktrees/${id}`,
    hasPendingUserInput: true,
    source: { ...base.source, createdBy: "agent", creationSource: "mcp" },
  };
}

/** Threads and the open route the mocked hooks read, which a test can change while rendered. */
function createWorld(threads: readonly EnvironmentThreadShell[]) {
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
  vi.mocked(useQuietThreadShells).mockReturnValue(threads);
  vi.mocked(useConnectedEnvironmentIds).mockImplementation(() =>
    useSyncExternalStore(subscribe, () => connected),
  );
  vi.mocked(useThreadRouteTarget).mockImplementation(() => {
    const id = useSyncExternalStore(subscribe, () => route);
    return id === null ? null : { kind: "server", threadRef: scopeThreadRef(env, id) };
  });
  return {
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

function setup(stack: DisposableStack, threads: readonly EnvironmentThreadShell[]) {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  updateForkSettings({
    spaces: [
      { id: "home", name: "Home", icon: "home", tint: "indigo", projectKeys: [] },
      { id: "lab", name: "Lab", icon: "star", tint: "emerald", projectKeys: [projectKey(lab)] },
    ],
    defaultSpaceId: "home",
    activeSpaceId: "home",
  });
  stack.defer(() => updateForkSettings(DEFAULT_FORK_SETTINGS));
  localStorage.removeItem(LAST_THREADS);
  stack.defer(() => localStorage.removeItem(LAST_THREADS));
  vi.mocked(useProjects).mockReturnValue([desk, lab]);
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

async function renderSidebar() {
  return render(
    <div style={{ width: 280, height: 900, display: "flex" }}>
      <SidebarProvider style={{ height: 900, minHeight: 900 }}>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        <SidebarMenu className="flex-row items-center">
          <RunningThreadsIndicator />
        </SidebarMenu>
      </SidebarProvider>
    </div>,
  );
}

const row = (entry: { readonly id: ThreadId }) =>
  document.querySelector<HTMLElement>(`[data-sidebar-row="${key(entry)}"]`);

// The getTurnItem read of each lane's first message, sent by `launcher`.
function mockFirstItems(stack: DisposableStack, launcher: ThreadId) {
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
}

it("places a lane's question once its environment connects, and at once after a reload", async () => {
  using stack = new DisposableStack();
  const parent = shell("Bot", desk);
  const lane = launchedLane("ENG-4");
  const world = setup(stack, [parent, lane]);
  world.setConnected([]);
  mockFirstItems(stack, parent.id);
  await using screen = await renderSidebar();

  await vi.waitFor(() => expect(row(parent)).not.toBeNull());
  expect(row(lane)).toBeNull();
  expect(vi.mocked(readFirstTurnItem)).not.toHaveBeenCalled();

  // Its launcher's Space lists it, not its own project's.
  world.setConnected([env]);
  await vi.waitFor(() => expect(row(lane)).not.toBeNull());
  expect(vi.mocked(readFirstTurnItem)).toHaveBeenCalledTimes(1);

  // A reload before the environment is back: the launcher found earlier still places it.
  await screen.unmount();
  world.setConnected([]);
  reloadLauncherCache();
  await using _reloaded = await renderSidebar();
  await vi.waitFor(() => expect(row(lane)).not.toBeNull());
  expect(vi.mocked(readFirstTurnItem)).toHaveBeenCalledTimes(1);
});

it("keeps a Running threads pick over the last thread its Space remembers", async () => {
  using stack = new DisposableStack();
  const brief = shell("Desk brief", desk);
  const labMain = shell("Lab main", lab, "running");
  const labOld = shell("Lab other", lab);
  const world = setup(stack, [brief, labMain, labOld]);
  localStorage.setItem(LAST_THREADS, JSON.stringify({ lab: key(labOld) }));
  await using screen = await renderSidebar();
  const opened: string[] = [];
  vi.spyOn(screen.router!, "navigate").mockImplementation(async (options) => {
    const threadId = (options as { params?: { threadId?: string } }).params?.threadId;
    if (threadId === undefined) return;
    opened.push(threadId);
    world.open(ThreadId.make(threadId));
  });
  await vi.waitFor(() => expect(row(brief)).not.toBeNull());
  await userEvent.click(page.getByTestId("running-threads-pill"));
  await userEvent.click(page.getByRole("button", { name: /Lab main/ }).last());
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("lab"));
  await vi.waitFor(() => expect(row(labMain)).not.toBeNull());
  expect(opened).toEqual(["Lab main"]);
});
