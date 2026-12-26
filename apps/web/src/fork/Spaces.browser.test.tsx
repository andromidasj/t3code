import appCss from "../index.css?inline";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { LocalApi } from "@t3tools/contracts/ipc";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import Sidebar from "~/components/Sidebar";
import type { SidebarRouteReveal } from "~/components/sidebar/routeReveal";
import { SidebarProvider } from "~/components/ui/sidebar";
import { ToastProvider, toastManager } from "~/components/ui/toast";
import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { useThreadRouteTarget } from "~/hooks/useThreadRouteTarget";
import { readLocalApi } from "~/localApi";
import { useProjects, useQuietThreadShells } from "~/state/entities";
import { makeThreadFixture } from "~/test-fixtures";
import type { Project } from "~/types";

import { act, fakeTimers, render, stubGlobal } from "../../test/render";
import { ForkHistorySwipeNavigation } from "./ForkHistorySwipeNavigation";
import { DEFAULT_FORK_SETTINGS, readForkSettings, updateForkSettings } from "./forkSettings";
import { FORK_SETTINGS_STORAGE_KEY } from "./forkSettingsKey";
import { ForkSettingsSection } from "./ForkSettingsSection";
import type { SidebarSpace } from "./spaces.logic";

/* oxlint-disable t3code/no-mock-soup-in-tests -- the Sidebar suites' harness: the sidebar alone, over fixed projects, threads and routes */
vi.mock("../state/entities", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("../localApi", { spy: true });
vi.mock(import("../state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+1", command: "thread.jump.1" },
    { key: "mod+2", command: "thread.jump.2" },
    { key: "mod+3", command: "thread.jump.3" },
  ]);
  return { ...(await original()), primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
vi.mock("../components/sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => <div data-testid="chrome-footer" />,
}));

const bots = EnvironmentId.make("local");

function project(id: string, title: string): Project {
  return {
    id: ProjectId.make(id),
    environmentId: bots,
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

const chief = project("chief", "Chief");
const penny = project("penny", "Penny");
const eagle = project("eagle", "Eagle Eye");
const repo = project("repo", "Review Repo");
const projectKey = (entry: Project) => `${bots}:${entry.workspaceRoot}`;

function shell(
  id: string,
  owner: Project,
  options: {
    readonly delegatedFrom?: string;
    readonly approval?: boolean;
    readonly running?: boolean;
  } = {},
) {
  const base = makeThreadFixture({
    environmentId: bots,
    id: ThreadId.make(id),
    projectId: owner.id,
    title: id,
  });
  return {
    ...base,
    hasPendingApprovals: options.approval ?? false,
    delegatedFrom:
      options.delegatedFrom === undefined
        ? null
        : { environmentId: bots, threadId: ThreadId.make(options.delegatedFrom), title: "main" },
    latestRun: options.running
      ? {
          runId: RunId.make(`${id}-run`),
          status: "running" as const,
          requestedAt: null,
          startedAt: null,
          completedAt: null,
          assistantMessageId: null,
        }
      : null,
  };
}

const chiefBrief = shell("Chief brief", chief);
const pennyClose = shell("Penny close", penny);
const eagleMain = shell("Eagle main", eagle);
const eagleLane = shell("Eagle lane in repo", repo, { delegatedFrom: "Eagle main" });
const repoAsk = shell("Repo asks", repo, { approval: true });
const threads = [chiefBrief, pennyClose, eagleMain, eagleLane, repoAsk];
const threadKey = (entry: { readonly id: ThreadId }) => `${bots}:${entry.id}`;

function space(id: string, name: string, projectKeys: string[], extra: Partial<SidebarSpace> = {}) {
  return {
    id,
    name,
    icon: "folder" as const,
    tint: "sky" as const,
    projectKeys,
    gridThreadKeys: [],
    gridLabels: {},
    ...extra,
  };
}

const HOME = space("home", "Home", [], { icon: "home", tint: "indigo" });
const EYE = space("eye", "Eagle Eye", [projectKey(eagle)], { icon: "eye" });
const WORK = space("work", "Work", [projectKey(repo)], { icon: "briefcase", tint: "emerald" });

async function setup(
  stack: DisposableStack,
  spaces: { spaces: SidebarSpace[]; activeSpaceId?: string } = { spaces: [HOME, EYE, WORK] },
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
    spacesEnabled: true,
    boardEnabled: false,
    sidebarHierarchyEnabled: true,
    spaces: spaces.spaces,
    defaultSpaceId: spaces.spaces[0]?.id ?? null,
    activeSpaceId: spaces.activeSpaceId ?? spaces.spaces[0]?.id ?? null,
    sidebarFilterPresets: [{ id: "view", name: "Saved view", projectKeys: [projectKey(chief)] }],
  });
  stack.defer(() => updateForkSettings({ ...DEFAULT_FORK_SETTINGS, spacesEnabled: false }));
  // A toast raised while no provider was mounted waits for the next one, in a later test.
  stack.defer(() => toastManager.close());
  localStorage.removeItem("t3code:fork:space-last-threads");
  stack.defer(() => localStorage.removeItem("t3code:fork:space-last-threads"));
  vi.mocked(useProjects).mockReturnValue([chief, penny, eagle, repo]);
  vi.mocked(useQuietThreadShells).mockReturnValue(threads);
  const handleNewThread = vi.fn();
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: null,
    defaultProjectFallbackReady: true,
    handleNewThread,
    routeDraftId: null,
    routeThreadRef: null,
  });
  const show = vi.fn<(...args: unknown[]) => Promise<string | null>>(async () => null);
  vi.mocked(readLocalApi).mockReturnValue({
    contextMenu: { show, close: vi.fn() },
  } as unknown as LocalApi);
  stack.defer(() => vi.mocked(readLocalApi).mockRestore());
  return { handleNewThread, show };
}

const newReveal = (): SidebarRouteReveal => ({ observedKey: null, pendingKey: null });

async function renderSidebar(reveal = newReveal()) {
  const screen = await render(
    <div style={{ width: 268, height: 820, display: "flex" }}>
      <SidebarProvider style={{ height: 820, minHeight: 820 }}>
        <Sidebar routeReveal={reveal} />
      </SidebarProvider>
    </div>,
  );
  return screen;
}

const text = () => document.body.textContent ?? "";
const shownSpace = () =>
  document.querySelector<HTMLElement>('[data-testid="space-header"]')?.textContent ?? "";
const dot = (id: string) => document.querySelector<HTMLElement>(`[data-testid="space-dot-${id}"]`)!;
const row = (entry: { readonly id: ThreadId }) =>
  document.querySelector<HTMLElement>(`[data-sidebar-row="${threadKey(entry)}"]`);
const tiles = () =>
  [...document.querySelectorAll<HTMLElement>('[data-testid^="space-grid-tile-"]')].map((element) =>
    element.dataset.testid!.slice("space-grid-tile-".length),
  );
const tileLabel = (entry: { readonly id: ThreadId }) =>
  document
    .querySelector(`[data-testid="space-grid-tile-${threadKey(entry)}"] .line-clamp-2`)
    ?.textContent?.trim() ?? null;
const contextMenu = (element: Element) =>
  element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 }));

/** Fingers on `target` move `distance` px (right to go back), through Chromium's own input. */
async function swipe(target: HTMLElement, distance: number, options: { readonly speed: number }) {
  const frame = window.frameElement?.getBoundingClientRect() ?? { x: 0, y: 0 };
  const box = target.getBoundingClientRect();
  await cdp().send("Input.synthesizeScrollGesture", {
    x: frame.x + box.x + box.width / 2,
    y: frame.y + box.y + box.height / 2,
    xDistance: distance,
    speed: options.speed,
    // Wheels, as a trackpad sends them.
    gestureSourceType: "mouse",
  });
}
const settledOn = (id: string) =>
  vi.waitFor(
    () => {
      const pager = document.querySelector<HTMLElement>('[data-testid="space-pager"]')!;
      const at = pager.scrollLeft / pager.clientWidth;
      expect(Math.abs(at - Math.round(at))).toBeLessThan(0.01);
      expect(readForkSettings().activeSpaceId).toBe(id);
    },
    // A throttled page on a busy machine takes up to two seconds to turn and open.
    { timeout: 5000 },
  );

const pagerElement = () => document.querySelector<HTMLElement>('[data-testid="space-pager"]')!;
/** How far, in pixels, the pager strays from where it is now. */
function farthest() {
  const pager = pagerElement();
  const from = pager.scrollLeft;
  let most = 0;
  pager.addEventListener("scroll", () => {
    most = Math.max(most, Math.abs(pager.scrollLeft - from));
  });
  return () => most;
}

/** The desktop app's brackets around each trackpad scroll, which synthetic swipes don't send. */
function stubTrackpad(stack: DisposableStack) {
  const begins = new Set<() => void>();
  const ends = new Set<() => void>();
  const listen = (listeners: Set<() => void>) => (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  stack.use(
    stubGlobal("desktopBridge", {
      onTrackpadScrollBegin: listen(begins),
      onTrackpadScrollEnd: listen(ends),
    }),
  );
  const begin = () => begins.forEach((listener) => listener());
  const end = () => ends.forEach((listener) => listener());
  /** Ends this scroll and begins another as soon as the pager moves to where `ready` says. */
  const nextScrollOnce = (
    pager: HTMLElement,
    ready: (at: number, last: number) => boolean,
    first: WheelEventInit = { deltaX: 30 },
  ) =>
    new Promise<void>((resolve) => {
      let last = 0;
      const onScroll = (event: Event) => {
        if (event.target !== pager) return;
        const at = pager.scrollLeft / pager.clientWidth;
        const now = ready(at, last);
        last = at;
        if (!now) return;
        pager.removeEventListener("scroll", onScroll);
        end();
        begin();
        // The fingers move from the start, before the synthetic swipe gets going.
        pager.dispatchEvent(new WheelEvent("wheel", { ...first, bubbles: true }));
        resolve();
      };
      pager.addEventListener("scroll", onScroll);
    });
  return { end, nextScrollOnce };
}

describe("Spaces sidebar", () => {
  it("goes on to the next Space for a swipe that starts while the last one still glides", async () => {
    using stack = new DisposableStack();
    await setup(stack);
    const trackpad = stubTrackpad(stack);
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(shownSpace()).toContain("Home"));
    const pager = pagerElement();
    const stored: Array<string | null> = [];

    // Lifted, and down again, before the sidebar has settled on the page.
    const again = trackpad.nextScrollOnce(pager, (at) => at >= 0.5);
    await swipe(row(chiefBrief)!, -170, { speed: 4000 });
    await again;
    stored.push(readForkSettings().activeSpaceId);
    // Busy enough that the pager is still held at Eagle Eye for part of the swipe.
    await cdp().send("Emulation.setCPUThrottlingRate", { rate: 4 });
    stack.defer(() => void cdp().send("Emulation.setCPUThrottlingRate", { rate: 1 }));
    await swipe(pager, -330, { speed: 1500 });
    trackpad.end();
    await settledOn("work");
    // Eagle Eye was only passed through.
    expect(stored).toEqual(["home"]);
    expect(shownSpace()).toContain("Work");
  });

  /** A second swipe the pager never followed: it still rests at Eagle Eye when this resolves. */
  async function heldAtEagleEye(trackpad: ReturnType<typeof stubTrackpad>) {
    const pager = pagerElement();
    const again = trackpad.nextScrollOnce(pager, (at) => at >= 0.5);
    await swipe(row(chiefBrief)!, -170, { speed: 4000 });
    await again;
    await vi.waitFor(() => {
      expect(pager.scrollLeft).toBe(pager.clientWidth);
      expect(pager.scrollWidth).toBe(3 * pager.clientWidth);
    });
    // Wheels from a script count as the fingers' movement and scroll nothing.
    pager.dispatchEvent(new WheelEvent("wheel", { deltaX: 200, bubbles: true }));
    return pager;
  }

  it("still turns to the next Space when the browser drops the turn as its own glide ends", async () => {
    using stack = new DisposableStack();
    await setup(stack);
    const trackpad = stubTrackpad(stack);
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(shownSpace()).toContain("Home"));
    const pager = await heldAtEagleEye(trackpad);

    trackpad.end();
    pager.scrollTo({ left: pager.scrollLeft, behavior: "instant" });
    pager.dispatchEvent(new Event("scrollend"));
    await settledOn("work");
    expect(shownSpace()).toContain("Work");
  });

  it("opens the Space it rests on, not the one before, when that is due before it is drawn", async () => {
    using stack = new DisposableStack();
    await setup(stack);
    const trackpad = stubTrackpad(stack);
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(shownSpace()).toContain("Home"));
    const pager = await heldAtEagleEye(trackpad);

    stack.use(fakeTimers());
    // After the pager's own listener, and before React renders what it asked for.
    const due = new Promise<void>((resolve) => {
      pager.addEventListener("scrollend", () => {
        if (pager.scrollLeft !== 2 * pager.clientWidth) return;
        vi.advanceTimersByTime(100);
        resolve();
      });
    });
    trackpad.end();
    await due;
    expect(readForkSettings().activeSpaceId).toBe("work");
    await settledOn("work");
    expect(shownSpace()).toContain("Work");
  });

  it("neither moves nor goes Back for a sideways swipe over search results", async () => {
    using stack = new DisposableStack();
    await setup(stack, { spaces: [HOME, EYE, WORK], activeSpaceId: "eye" });
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    stack.defer(() => platform.mockRestore());
    updateForkSettings({ disableHistorySwipeNavigation: false });
    window.history.pushState(null, "", window.location.href);
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    stack.defer(() => back.mockRestore());
    await using _history = await render(<ForkHistorySwipeNavigation />);
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(shownSpace()).toContain("Eagle Eye"));
    await userEvent.type(page.getByRole("combobox", { name: "Search threads" }), "Eagle");
    await vi.waitFor(() =>
      expect(document.querySelector("#sidebar-thread-search-results")).not.toBeNull(),
    );
    const moved = farthest();
    await swipe(document.querySelector<HTMLElement>("#sidebar-thread-search-results")!, 300, {
      speed: 2000,
    });
    await settledOn("eye");
    expect(moved()).toBe(0);
    expect(back).not.toHaveBeenCalled();
  });

  it("replaces the project menu and saved views with the Space, its grid and the dots", async () => {
    using stack = new DisposableStack();
    await setup(stack);
    await using _screen = await renderSidebar();

    await expect.element(page.getByText("Chief brief")).toBeInTheDocument();
    expect(shownSpace()).toContain("Home");
    expect(text()).toContain("Penny close");
    // Other Spaces' projects stay out, including Eagle's lane in Work's repo.
    expect(text()).not.toContain("Eagle main");
    expect(text()).not.toContain("Eagle lane in repo");
    expect(page.getByRole("button", { name: "Projects" }).query()).toBeNull();
    expect(page.getByRole("button", { name: "Saved view" }).query()).toBeNull();
    // An empty grid takes no room: the filter bar follows the header directly.
    expect(document.querySelector('[data-testid="space-grid"]')).toBeNull();

    // The dots sit right above Settings, Home's filled, Work's flagged as waiting, each a button
    // named for its Space.
    const dots = page.getByTestId("space-dots").element();
    const footer = page.getByTestId("chrome-footer").element();
    expect(dots.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(dot("home").getAttribute("aria-current")).toBe("true");
    expect(dot("eye").getAttribute("aria-current")).toBeNull();
    expect(dot("work").dataset.dot).toBe("needs");
    await expect
      .element(
        page
          .getByRole("navigation", { name: "Spaces" })
          .getByRole("button", { name: "Work, asks waiting" }),
      )
      .toBeVisible();
    expect(dot("eye").dataset.dot).toBeUndefined();
    await expect
      .element(
        page.getByRole("navigation", { name: "Spaces" }).getByRole("button", { name: "Eagle Eye" }),
      )
      .toBeVisible();
    // No search down there.
    expect(dots.querySelector("input, [role=searchbox]")).toBeNull();
    expect(page.getByTestId("space-tint").element().dataset.tint).toBe("indigo");
  });

  it("turns a flicked second page while its momentum runs, and never opens the one passed", async () => {
    using stack = new DisposableStack();
    await setup(stack);
    const trackpad = stubTrackpad(stack);
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(shownSpace()).toContain("Home"));
    const pager = pagerElement();
    const stored = new Set<string | null>();
    const watch = setInterval(() => stored.add(readForkSettings().activeSpaceId), 5);
    stack.defer(() => clearInterval(watch));

    const again = trackpad.nextScrollOnce(pager, (at) => at >= 0.5);
    await swipe(row(chiefBrief)!, -170, { speed: 4000 });
    await again;
    // Too short to turn the page by itself; the momentum after it makes the rest.
    await swipe(pager, -120, { speed: 1500 });
    let last = Number.NaN;
    await vi.waitFor(() => {
      const was = last;
      last = pager.scrollLeft / pager.clientWidth;
      expect([was, last]).toEqual([1, 1]);
    });
    for (const deltaX of [40, 34, 29, 24.6, 21, 17.8, 15.1, 12.9, 10.9]) {
      pager.dispatchEvent(new WheelEvent("wheel", { deltaX, bubbles: true }));
    }
    await vi.waitFor(() => expect(pager.scrollLeft / pager.clientWidth).toBeGreaterThan(1.1));
    trackpad.end();
    await settledOn("work");
    expect([...stored]).not.toContain("eye");
  });

  it("moves one Space for a swipe that follows one gliding back home", async () => {
    using stack = new DisposableStack();
    await setup(stack);
    const trackpad = stubTrackpad(stack);
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(shownSpace()).toContain("Home"));
    const pager = pagerElement();

    const again = trackpad.nextScrollOnce(pager, (at, last) => at < last && at > 0.02);
    await swipe(row(chiefBrief)!, -100, { speed: 4000 });
    await again;
    await swipe(pager, -500, { speed: 3000 });
    trackpad.end();
    // Its chat only opens once the page has rested, so by then no further turn is due.
    await settledOn("eye");
    expect(shownSpace()).toContain("Eagle Eye");
  });

  it("moves one Space for a swipe that follows a drag let go before the middle", async () => {
    using stack = new DisposableStack();
    await setup(stack);
    const trackpad = stubTrackpad(stack);
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(shownSpace()).toContain("Home"));
    const pager = pagerElement();

    // The drag still counts as moving away from Home when the next swipe begins.
    const again = trackpad.nextScrollOnce(pager, (at) => at > 0.02 && at < 0.5);
    await swipe(row(chiefBrief)!, -80, { speed: 400 });
    await again;
    await swipe(pager, -500, { speed: 3000 });
    trackpad.end();
    await settledOn("eye");
    expect(shownSpace()).toContain("Eagle Eye");
  });

  it("opens the chat of the Space a swipe reached while the list scrolls up and down", async () => {
    using stack = new DisposableStack();
    await setup(stack);
    const trackpad = stubTrackpad(stack);
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(shownSpace()).toContain("Home"));

    const again = trackpad.nextScrollOnce(pagerElement(), (at) => at >= 0.5, { deltaY: 8 });
    // Barely past the middle, so little of it is left to count as the next one's.
    await swipe(row(chiefBrief)!, -145, { speed: 4000 });
    await again;
    // The up and down scroll has not ended.
    await settledOn("eye");
  });

  it("switches from the dots, Ctrl+digit and a swipe, without moving the open chat", async () => {
    using stack = new DisposableStack();
    await setup(stack);
    stack.defer(() => vi.mocked(useThreadRouteTarget).mockRestore());
    vi.mocked(useThreadRouteTarget).mockReturnValue({
      kind: "server",
      threadRef: scopeThreadRef(bots, chiefBrief.id),
    });
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    stack.defer(() => platform.mockRestore());
    const reveal = newReveal();
    await using screen = await renderSidebar(reveal);
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
    await expect.element(page.getByText("Chief brief")).toBeInTheDocument();

    // The open thread's Space keeps showing after a switch away: no snapping back.
    await userEvent.click(dot("eye"));
    await vi.waitFor(() => expect(shownSpace()).toContain("Eagle Eye"));
    await expect.element(page.getByText("Eagle main")).toBeInTheDocument();
    // A delegated lane follows its bot into the bot's Space.
    await expect.element(page.getByText("Eagle lane in repo")).toBeInTheDocument();
    await vi.waitFor(() => expect(row(chiefBrief)).toBeNull());
    expect(readForkSettings().activeSpaceId).toBe("eye");

    await userEvent.keyboard("{Control>}3{/Control}");
    await vi.waitFor(() => expect(shownSpace()).toContain("Work"));
    await expect.element(page.getByText("Repo asks")).toBeInTheDocument();

    // One swipe moves one Space, however hard; the next one goes on from there.
    await swipe(row(repoAsk)!, 700, { speed: 6000 });
    await settledOn("eye");
    expect(shownSpace()).toContain("Eagle Eye");
    expect(row(eagleMain)).not.toBeNull();
    // Too short to switch: it comes back, and nothing was opened or stored.
    const moved = farthest();
    await swipe(row(eagleMain)!, 60, { speed: 200 });
    await settledOn("eye");
    expect(moved()).toBeGreaterThan(20);
    expect(row(eagleMain)).not.toBeNull();
    // Past the first Space there is nowhere to go.
    await swipe(row(eagleMain)!, 700, { speed: 6000 });
    await settledOn("home");
    await swipe(row(chiefBrief)!, 700, { speed: 6000 });
    await settledOn("home");

    expect(navigate).not.toHaveBeenCalled();
    expect(readForkSettings().activeSpaceId).toBe("home");
    expect(reveal.pendingKey).toBeNull();
  });

  it("returns each Space to the thread last open there, and keeps the chat for a Space without one", async () => {
    using stack = new DisposableStack();
    await setup(stack);
    stack.defer(() => vi.mocked(useThreadRouteTarget).mockRestore());
    const openRoute = (entry: { readonly id: ThreadId }) =>
      vi.mocked(useThreadRouteTarget).mockReturnValue({
        kind: "server",
        threadRef: scopeThreadRef(bots, entry.id),
      });
    openRoute(chiefBrief);
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    stack.defer(() => platform.mockRestore());
    const reveal = newReveal();
    await using screen = await renderSidebar(reveal);
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
    await expect.element(page.getByText("Chief brief")).toBeInTheDocument();
    const lastThreads = () =>
      JSON.parse(localStorage.getItem("t3code:fork:space-last-threads") ?? "{}") as Record<
        string,
        string
      >;
    await vi.waitFor(() => expect(lastThreads()).toEqual({ home: threadKey(chiefBrief) }));

    // Eagle Eye has no thread to return to yet: the chat stays and the sidebar stays on Eagle Eye.
    await userEvent.click(dot("eye"));
    await vi.waitFor(() => expect(shownSpace()).toContain("Eagle Eye"));
    expect(navigate).not.toHaveBeenCalled();
    await expect.element(page.getByText("Eagle main")).toBeInTheDocument();

    // Opening a thread there makes it Eagle Eye's.
    openRoute(eagleMain);
    await screen.rerender(
      <div style={{ width: 268, height: 820, display: "flex" }}>
        <SidebarProvider style={{ height: 820, minHeight: 820 }}>
          <Sidebar routeReveal={reveal} />
        </SidebarProvider>
      </div>,
    );
    await vi.waitFor(() =>
      expect(lastThreads()).toEqual({ home: threadKey(chiefBrief), eye: threadKey(eagleMain) }),
    );

    // Switching back stays on Home even before the async route navigation commits.
    await userEvent.click(dot("home"));
    await vi.waitFor(() => expect(shownSpace()).toContain("Home"));
    expect(readForkSettings().activeSpaceId).toBe("home");
    openRoute(chiefBrief);
    await screen.rerender(
      <div style={{ width: 268, height: 820, display: "flex" }}>
        <SidebarProvider style={{ height: 820, minHeight: 820 }}>
          <Sidebar routeReveal={reveal} />
        </SidebarProvider>
      </div>,
    );
    expect(navigate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        to: "/$environmentId/$threadId",
        params: { environmentId: bots, threadId: chiefBrief.id },
      }),
    );
    expect(readForkSettings().activeSpaceId).toBe("home");

    // Work was never visited: no jump, and no snapping back to Home's or Eagle Eye's chat.
    navigate.mockClear();
    await userEvent.keyboard("{Control>}3{/Control}");
    await vi.waitFor(() => expect(shownSpace()).toContain("Work"));
    expect(navigate).not.toHaveBeenCalled();
    expect(readForkSettings().activeSpaceId).toBe("work");

    // A remembered thread that has left the Space is not reopened.
    localStorage.setItem(
      "t3code:fork:space-last-threads",
      JSON.stringify({ ...lastThreads(), home: threadKey(repoAsk) }),
    );
    await userEvent.click(dot("home"));
    await vi.waitFor(() => expect(shownSpace()).toContain("Home"));
    expect(navigate).not.toHaveBeenCalled();
  });

  it("flashes the Space's name above the dots as it changes, from anywhere", async () => {
    using stack = new DisposableStack();
    await setup(stack, { spaces: [HOME, EYE, WORK], activeSpaceId: "eye" });
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(shownSpace()).toContain("Eagle Eye"));
    const flash = () => page.getByTestId("space-dots-name");
    // Not on the first show.
    expect(flash().query()).toBeNull();
    await userEvent.click(dot("work"));
    await expect.element(flash()).toHaveTextContent("Work");
    await vi.waitFor(() => expect(flash().query()).toBeNull(), { timeout: 3000 });
    await act(() => updateForkSettings({ activeSpaceId: "home" }));
    await expect.element(flash()).toHaveTextContent("Home");
  });

  it("follows a thread opened from elsewhere into its Space", async () => {
    using stack = new DisposableStack();
    await setup(stack);
    stack.defer(() => vi.mocked(useThreadRouteTarget).mockRestore());
    vi.mocked(useThreadRouteTarget).mockReturnValue({
      kind: "server",
      threadRef: scopeThreadRef(bots, repoAsk.id),
    });
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(shownSpace()).toContain("Work"));
    await expect.element(page.getByText("Repo asks")).toBeInTheDocument();
    expect(readForkSettings().activeSpaceId).toBe("work");
  });

  it("pins threads to the grid from the list, renames a tile and moves it back", async () => {
    using stack = new DisposableStack();
    const { show, handleNewThread } = await setup(stack);
    await using screen = await renderSidebar();
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
    await expect.element(page.getByText("Chief brief")).toBeInTheDocument();

    show.mockResolvedValueOnce("fork-space-grid");
    contextMenu(row(chiefBrief)!);
    await vi.waitFor(() => expect(tiles()).toEqual([threadKey(chiefBrief)]));
    const items = show.mock.calls[0]![0] as Array<{ id: string; label: string }>;
    expect(items.at(-1)).toMatchObject({ id: "fork-space-grid", label: "Pin to top grid" });
    // The Space has no project filter to offer.
    expect(items.some((item) => item.id === "filter-by-project")).toBe(false);
    // Shown in the grid, the thread leaves the list; its only tile is named for its project.
    await vi.waitFor(() => expect(row(chiefBrief)).toBeNull());
    const tile = page.getByTestId(`space-grid-tile-${threadKey(chiefBrief)}`);
    await vi.waitFor(() => expect(tileLabel(chiefBrief)).toBe("Chief"));

    // Spaces replace saved views, so no filter bar takes height under the grid.
    expect(document.querySelector('[data-testid="sidebar-filter-bar"]')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Needs me/);
    const disc = tile.element().querySelector<HTMLElement>(".size-12.rounded-full")!;
    expect(disc.getBoundingClientRect().width).toBe(48);

    await userEvent.click(tile.getByRole("button"));
    expect(navigate).toHaveBeenLastCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ threadId: "Chief brief" }) }),
    );

    show.mockResolvedValueOnce("rename");
    contextMenu(tile.getByRole("button").element());
    const input = page.getByTestId("space-grid-rename");
    await expect.element(input).toBeVisible();
    await userEvent.fill(input, "Brief");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(tileLabel(chiefBrief)).toBe("Brief"));
    expect(readForkSettings().spaces[0]!.gridLabels).toEqual({ [threadKey(chiefBrief)]: "Brief" });

    show.mockResolvedValueOnce("new-thread");
    contextMenu(tile.getByRole("button").element());
    await vi.waitFor(() =>
      expect(handleNewThread).toHaveBeenCalledWith(scopeProjectRef(bots, chief.id)),
    );

    show.mockResolvedValueOnce("unpin");
    contextMenu(tile.getByRole("button").element());
    await vi.waitFor(() => expect(tiles()).toEqual([]));
    await vi.waitFor(() => expect(row(chiefBrief)).not.toBeNull());
  });

  it("shows a change made in another window, and reads storage only then", async () => {
    using stack = new DisposableStack();
    await setup(stack);
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(shownSpace()).toContain("Home"));

    using reads = vi.spyOn(Storage.prototype, "getItem");
    readForkSettings();
    expect(reads.mock.calls.filter(([key]) => key === FORK_SETTINGS_STORAGE_KEY)).toEqual([]);

    // Another window saves, and this one hears of it through the storage event.
    localStorage.setItem(
      FORK_SETTINGS_STORAGE_KEY,
      JSON.stringify({ ...readForkSettings(), activeSpaceId: "eye" }),
    );
    // A save here before the event arrives keeps the other window's change.
    updateForkSettings({ boardUrl: "https://board.test/" });
    await vi.waitFor(() => expect(shownSpace()).toContain("Eagle Eye"));

    localStorage.setItem(
      FORK_SETTINGS_STORAGE_KEY,
      JSON.stringify({ ...readForkSettings(), activeSpaceId: "work" }),
    );
    window.dispatchEvent(new StorageEvent("storage", { key: FORK_SETTINGS_STORAGE_KEY }));
    await vi.waitFor(() => expect(shownSpace()).toContain("Work"));
    expect(readForkSettings().boardUrl).toBe("https://board.test/");
  });

  it("marks grid tiles that need the user", async () => {
    using stack = new DisposableStack();
    await setup(stack, {
      spaces: [HOME, EYE, { ...WORK, gridThreadKeys: [threadKey(repoAsk), threadKey(eagleLane)] }],
      activeSpaceId: "work",
    });
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(tiles()).toEqual([threadKey(repoAsk), threadKey(eagleLane)]));
    // Two tiles from one project are named by thread.
    expect(tileLabel(repoAsk)).toBe("Repo asks");
    expect(tileLabel(eagleLane)).toBe("Eagle lane in repo");
    expect(
      document
        .querySelector(`[data-testid="space-grid-tile-${threadKey(repoAsk)}"]`)!
        .getAttribute("data-status"),
    ).toBe("needs");
    expect(
      document
        .querySelector(`[data-testid="space-grid-tile-${threadKey(eagleLane)}"]`)!
        .getAttribute("data-status"),
    ).not.toBe("needs");
  });

  it("starts a new thread in the Space's only project", async () => {
    using stack = new DisposableStack();
    const { handleNewThread } = await setup(stack, { spaces: [HOME, EYE], activeSpaceId: "eye" });
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(shownSpace()).toContain("Eagle Eye"));
    await userEvent.click(page.getByRole("button", { name: "New thread" }));
    expect(handleNewThread).toHaveBeenCalledWith(scopeProjectRef(bots, eagle.id));
  });

  it("edits the Space: name, tint, projects, default and delete", async () => {
    using stack = new DisposableStack();
    await setup(stack, { spaces: [HOME, EYE] });
    await using _screen = await renderSidebar();
    await expect.element(page.getByText("Chief brief")).toBeInTheDocument();

    await userEvent.click(page.getByTestId("space-editor-trigger"));
    const editor = page.getByTestId("space-editor");
    await expect.element(editor).toBeVisible();
    const name = editor.getByRole("textbox", { name: "Space name" });
    await userEvent.fill(name, "Bots");
    await vi.waitFor(() => expect(shownSpace()).toContain("Bots"));
    await userEvent.click(editor.getByRole("button", { name: "Rose" }));
    await vi.waitFor(() =>
      expect(page.getByTestId("space-tint").element().dataset.tint).toBe("rose"),
    );

    // Home is the default, so its projects only leave from another Space.
    await expect.element(editor.getByRole("checkbox", { name: "Chief in Bots" })).toBeDisabled();
    await userEvent.click(editor.getByRole("button", { name: /Move Eagle Eye from Eagle Eye/ }));
    await expect.element(page.getByText("Eagle main")).toBeInTheDocument();
    expect(readForkSettings().spaces[0]!.projectKeys).toEqual([projectKey(eagle)]);

    // Deleting a Space returns its projects to the default.
    await userEvent.keyboard("{Escape}");
    await userEvent.click(dot("eye"));
    await vi.waitFor(() => expect(shownSpace()).toContain("Eagle Eye"));
    await userEvent.click(page.getByTestId("space-editor-trigger"));
    await expect.element(page.getByTestId("space-editor")).toBeVisible();
    await expect
      .element(page.getByTestId("space-editor").getByText("No projects yet. Move some in below."))
      .toBeVisible();
    await userEvent.click(
      page.getByTestId("space-editor").getByRole("button", { name: "Delete Space" }),
    );
    await vi.waitFor(() => expect(shownSpace()).toContain("Bots"));
    expect(readForkSettings().spaces.map((entry) => entry.id)).toEqual(["home"]);
    // The last Space cannot be deleted.
    await userEvent.click(page.getByTestId("space-editor-trigger"));
    await expect
      .element(page.getByTestId("space-editor").getByRole("button", { name: "Delete Space" }))
      .toBeDisabled();
  });

  it("puts a deleted Space back as it was from the toast's Undo", async () => {
    using stack = new DisposableStack();
    const eye = {
      ...EYE,
      gridThreadKeys: [threadKey(eagleMain)],
      gridLabels: { [threadKey(eagleMain)]: "Main" },
    };
    // The default and the shown Space, first of three.
    await setup(stack, { spaces: [eye, HOME, WORK] });
    stack.defer(() => vi.mocked(useThreadRouteTarget).mockRestore());
    vi.mocked(useThreadRouteTarget).mockReturnValue({
      kind: "server",
      threadRef: scopeThreadRef(bots, eagleMain.id),
    });
    const LAST_THREADS = "t3code:fork:space-last-threads";
    const lastThreads = () => JSON.parse(localStorage.getItem(LAST_THREADS)!) as unknown;
    const remembered = { eye: threadKey(eagleMain), home: threadKey(chiefBrief) };
    localStorage.setItem(LAST_THREADS, JSON.stringify(remembered));
    await using _toasts = await render(<ToastProvider>{null}</ToastProvider>);
    await using _screen = await renderSidebar();
    await vi.waitFor(() => expect(tileLabel(eagleMain)).toBe("Main"));
    const before = readForkSettings();

    const deleteShown = async () => {
      await userEvent.click(page.getByTestId("space-editor-trigger"));
      await userEvent.click(page.getByRole("button", { name: "Delete Space" }));
      await vi.waitFor(() => expect(shownSpace()).toContain("Home"));
      expect(readForkSettings().defaultSpaceId).toBe("home");
      // The open chat stays, so Home remembers it now.
      await vi.waitFor(() => expect(lastThreads()).toEqual({ home: threadKey(eagleMain) }));
      await expect.element(page.getByText("Deleted the Eagle Eye Space")).toBeInTheDocument();
    };
    const undo = async () => {
      // Clicked directly: the toast is still sliding in.
      (page.getByRole("button", { name: "Undo" }).element() as HTMLElement).click();
      await vi.waitFor(() => expect(shownSpace()).toContain("Eagle Eye"));
      expect(readForkSettings()).toEqual(before);
      expect(tileLabel(eagleMain)).toBe("Main");
    };

    await deleteShown();
    await undo();
    expect(lastThreads()).toEqual(remembered);
    await vi.waitFor(() => expect(text()).not.toContain("Deleted the Eagle Eye Space"));

    // A thread opened in Home before Undo stays the one Home returns to.
    await deleteShown();
    localStorage.setItem(LAST_THREADS, JSON.stringify({ home: threadKey(pennyClose) }));
    await undo();
    expect(lastThreads()).toEqual({ ...remembered, home: threadKey(pennyClose) });
  });

  it("jumps with ⌘1–9 through the Pinned Grid tiles first, then the list below", async () => {
    using stack = new DisposableStack();
    await setup(stack, {
      spaces: [{ ...HOME, gridThreadKeys: [threadKey(chiefBrief)] }, EYE, WORK],
    });
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    stack.defer(() => platform.mockRestore());
    await using screen = await renderSidebar();
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
    await vi.waitFor(() => expect(tiles()).toEqual([threadKey(chiefBrief)]));
    await expect.element(page.getByText("Penny close")).toBeInTheDocument();
    const openedThread = () =>
      (navigate.mock.lastCall?.[0] as { params?: { threadId?: string } } | undefined)?.params
        ?.threadId;
    const hint = (selector: string) =>
      document.querySelector(`${selector} [data-jump-hint]`)?.textContent ?? null;

    // The one tile is number 1; the first list row below it is number 2.
    await userEvent.keyboard("{Meta>}1{/Meta}");
    await vi.waitFor(() => expect(openedThread()).toBe("Chief brief"));
    await userEvent.keyboard("{Meta>}2{/Meta}");
    await vi.waitFor(() => expect(openedThread()).toBe("Penny close"));

    // Holding ⌘ numbers the tile and the row the same way.
    await userEvent.keyboard("{Meta>}");
    await vi.waitFor(() =>
      expect(hint(`[data-testid="space-grid-tile-${threadKey(chiefBrief)}"]`)).toBe("⌘1"),
    );
    expect(hint(`[data-sidebar-row="${threadKey(pennyClose)}"]`)).toBe("⌘2");
    await userEvent.keyboard("{/Meta}");
    await vi.waitFor(() => expect(document.querySelector("[data-jump-hint]")).toBeNull());

    // With both pinned, the tiles take 1 and 2 in grid order.
    updateForkSettings({
      spaces: [
        { ...HOME, gridThreadKeys: [threadKey(pennyClose), threadKey(chiefBrief)] },
        EYE,
        WORK,
      ],
    });
    await vi.waitFor(() => expect(tiles()).toEqual([threadKey(pennyClose), threadKey(chiefBrief)]));
    await userEvent.keyboard("{Meta>}1{/Meta}");
    await vi.waitFor(() => expect(openedThread()).toBe("Penny close"));
    await userEvent.keyboard("{Meta>}2{/Meta}");
    await vi.waitFor(() => expect(openedThread()).toBe("Chief brief"));
    navigate.mockClear();
    await userEvent.keyboard("{Meta>}3{/Meta}");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("hides the dots while there is one Space and adds more from ••• and Settings", async () => {
    using stack = new DisposableStack();
    await setup(stack, { spaces: [] });
    await using _screen = await renderSidebar();
    // A Mac with no Spaces saved shows one Home Space with every project, and no dots.
    await expect.element(page.getByText("Eagle main")).toBeInTheDocument();
    expect(shownSpace()).toContain("Home");
    expect(document.querySelector('[data-testid="space-dots"]')).toBeNull();

    await userEvent.click(page.getByTestId("space-editor-trigger"));
    const editor = page.getByTestId("space-editor");
    await expect.element(editor).toBeVisible();
    await userEvent.click(editor.getByRole("button", { name: "New Space" }));
    // The editor stays open on the new Space, ready to name.
    await vi.waitFor(() => expect(shownSpace()).toContain("New Space"));
    await expect.element(editor.getByRole("textbox", { name: "Space name" })).toHaveFocus();
    await expect.element(page.getByTestId("space-dots")).toBeInTheDocument();
    const saved = readForkSettings();
    expect(saved.spaces.map((entry) => entry.name)).toEqual(["Home", "New Space"]);
    expect(saved.activeSpaceId).toBe(saved.spaces[1]!.id);
    // A new Space starts empty.
    expect(text()).not.toContain("Eagle main");

    // ••• adds a third; deleting back to one hides the dots again.
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() =>
      expect(document.querySelector('[data-testid="space-editor"]')).toBeNull(),
    );
    await userEvent.click(page.getByTestId("space-editor-trigger"));
    await userEvent.click(editor.getByRole("button", { name: "New Space" }));
    await vi.waitFor(() => expect(readForkSettings().spaces).toHaveLength(3));
    await expect.element(editor).toBeVisible();
    await userEvent.click(editor.getByRole("button", { name: "Delete Space" }));
    await vi.waitFor(() => expect(readForkSettings().spaces).toHaveLength(2));
    await expect.element(page.getByTestId("space-dots")).toBeInTheDocument();
    await userEvent.click(page.getByTestId("space-editor-trigger"));
    await expect.element(editor).toBeVisible();
    await userEvent.click(editor.getByRole("button", { name: "Delete Space" }));
    await vi.waitFor(() => expect(readForkSettings().spaces).toHaveLength(1));
    await vi.waitFor(() => expect(document.querySelector('[data-testid="space-dots"]')).toBeNull());
    expect(shownSpace()).toContain("New Space");
  });

  it("offers Undo for a saved view deleted in Settings, where Spaces leave the only button", async () => {
    using stack = new DisposableStack();
    await setup(stack);
    const before = readForkSettings().sidebarFilterPresets;
    await using _toasts = await render(<ToastProvider>{null}</ToastProvider>);
    await using screen = await render(<ForkSettingsSection />, { router: false });
    const remove = screen.getByRole("button", { name: "Delete view Saved view" });
    await userEvent.click(remove);
    await expect.element(remove).not.toBeInTheDocument();
    await expect.element(page.getByText("Deleted the Saved view view")).toBeInTheDocument();
    (page.getByRole("button", { name: "Undo" }).element() as HTMLElement).click();
    await expect.element(remove).toBeInTheDocument();
    expect(readForkSettings().sidebarFilterPresets).toEqual(before);
  });

  it("adds a Space from Settings, Labs, Customizations", async () => {
    using stack = new DisposableStack();
    await setup(stack, { spaces: [] });
    await using screen = await render(<ForkSettingsSection />, { router: false });
    await expect.element(screen.getByTestId("fork-space-count")).toHaveTextContent("1 space");
    await userEvent.click(screen.getByTestId("fork-settings-add-space"));
    await expect.element(screen.getByTestId("fork-space-count")).toHaveTextContent("2 spaces");
    const saved = readForkSettings();
    expect(saved.spaces.map((entry) => entry.name)).toEqual(["Home", "New Space"]);
    expect(saved.activeSpaceId).toBe(saved.spaces[1]!.id);
  });
});
