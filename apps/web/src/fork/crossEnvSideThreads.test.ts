import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useOpenSurfaceInMainView } from "~/hooks/useOpenSurfaceInMainView";
import { canOpenThreadInPanel, openSideThread } from "~/lib/sideChatPane";
import { useClosedViewStore } from "~/closedViewStore";
import { linkedThreadSurface } from "~/linkedThreadSurface";
import { reopenClosedView } from "~/reopenClosedView";
import {
  decodeThreadSurface,
  hostRightPanel,
  migratePersistedRightPanelState,
  selectActiveRightPanelSurface,
  selectThreadRightPanelState,
  threadSurface,
  threadSurfaceRef,
  useRightPanelStore,
} from "~/rightPanelStore";

import {
  forkSidePanelOpenTarget,
  hostSideThreadPanel,
  isSidePanelMenuId,
  openLaneInSidePanel,
  sidePanelLaneHost,
  withSidePanelItem,
} from "./sidePanelLanes";

const routing = vi.hoisted(() => ({ navigate: vi.fn(), connected: [] as string[] }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => routing.navigate,
}));
vi.mock("~/state/environments", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readConnectedEnvironmentIds: () => routing.connected,
}));

const bots = EnvironmentId.make("bots");
const dev = EnvironmentId.make("dev");
const mac = EnvironmentId.make("mac");
const coordinator = scopeThreadRef(bots, ThreadId.make("coordinator"));
const botsLane = scopeThreadRef(bots, ThreadId.make("lane"));
const devLane = scopeThreadRef(dev, ThreadId.make("lane"));
const macLane = scopeThreadRef(mac, ThreadId.make("lane"));

const panel = (ref = coordinator) =>
  selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);
const ids = (ref = coordinator) => panel(ref).surfaces.map((surface) => surface.id);

beforeEach(() => {
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  useRightPanelStore.setState({ byThreadKey: {}, userActionRevisionByThreadKey: {} });
  routing.navigate.mockReset();
  routing.connected = [bots, dev];
});

describe("cross-environment thread surfaces", () => {
  it("keeps the saved id for the panel's own environment and names another's", () => {
    expect(threadSurface(botsLane.threadId)).toEqual({
      id: "thread:lane",
      kind: "thread",
      threadId: "lane",
    });
    expect(threadSurface(devLane.threadId, dev)).toEqual({
      id: "thread-env:dev:lane",
      kind: "thread",
      threadId: "lane",
      environmentId: dev,
    });
    // An environment id with a colon still cannot collide with another thread's id.
    expect(threadSurface(ThreadId.make("x"), EnvironmentId.make("a:b")).id).toBe(
      "thread-env:a%3Ab:x",
    );
    expect(threadSurfaceRef(coordinator, threadSurface(botsLane.threadId))).toEqual(botsLane);
    expect(threadSurfaceRef(coordinator, threadSurface(devLane.threadId, dev))).toEqual(devLane);
  });

  it("never gives another environment's thread the id of an own thread with colons", () => {
    // The panel's own thread `mcp:launch:abc` against thread `launch:abc` of environment `mcp`.
    const own = threadSurface(ThreadId.make("mcp:launch:abc"));
    const remote = threadSurface(ThreadId.make("launch:abc"), EnvironmentId.make("mcp"));
    expect(own.id).toBe("thread:mcp:launch:abc");
    expect(remote.id).toBe("thread-env:mcp:launch%3Aabc");
    expect(remote.id).not.toBe(own.id);
    // Nor do two environments' ids collide through a colon in either part.
    expect(threadSurface(ThreadId.make("b:c"), EnvironmentId.make("a")).id).not.toBe(
      threadSurface(ThreadId.make("c"), EnvironmentId.make("a:b")).id,
    );
    const store = useRightPanelStore.getState();
    store.openThread(coordinator, own.threadId);
    store.openThread(coordinator, remote.threadId, remote.environmentId);
    expect(panel().surfaces).toEqual([own, remote]);
    expect([own, remote].map((surface) => threadSurfaceRef(coordinator, surface))).toEqual([
      scopeThreadRef(bots, own.threadId),
      scopeThreadRef(EnvironmentId.make("mcp"), remote.threadId),
    ]);
  });

  it("decodes saved tabs, dropping an environment equal to the panel's", () => {
    expect(decodeThreadSurface({ kind: "thread", threadId: "lane" })).toEqual(
      threadSurface(botsLane.threadId),
    );
    expect(decodeThreadSurface({ kind: "side-chat", threadId: "lane" }, bots)?.id).toBe(
      "thread:lane",
    );
    expect(
      decodeThreadSurface({ kind: "thread", threadId: "lane", environmentId: "dev" }, bots),
    ).toEqual(threadSurface(devLane.threadId, dev));
    expect(
      decodeThreadSurface({ kind: "thread", threadId: "lane", environmentId: "bots" }, bots),
    ).toEqual(threadSurface(botsLane.threadId));
    expect(decodeThreadSurface({ kind: "thread", threadId: "" })).toBeNull();
  });

  it("migrates saved cross-environment tabs with their environment and rebuilt id", () => {
    const migrated = migratePersistedRightPanelState({
      byThreadKey: {
        "bots:coordinator": {
          isOpen: true,
          // The id an earlier build gave another environment's tab, which it renames.
          activeSurfaceId: "thread:dev:lane",
          surfaces: [
            { id: "thread:lane", kind: "thread", threadId: "lane" },
            { id: "thread:dev:lane", kind: "thread", threadId: "lane", environmentId: "dev" },
          ],
        },
      },
    });
    expect(migrated.byThreadKey["bots:coordinator"]).toMatchObject({
      activeSurfaceId: "thread-env:dev:lane",
      surfaces: [threadSurface(botsLane.threadId), threadSurface(devLane.threadId, dev)],
    });
  });

  it("opens two environments' threads of the same id as separate tabs, never the host", () => {
    const store = useRightPanelStore.getState();
    store.openThread(coordinator, botsLane.threadId);
    store.openThread(coordinator, devLane.threadId, dev);
    store.openThread(coordinator, devLane.threadId, dev);
    store.openThread(coordinator, coordinator.threadId, bots);
    expect(ids()).toEqual(["thread:lane", "thread-env:dev:lane"]);
    expect(panel().activeSurfaceId).toBe("thread-env:dev:lane");
    // The host's own id on another environment is another thread.
    store.openThread(coordinator, coordinator.threadId, dev);
    expect(ids()).toContain("thread-env:dev:coordinator");
  });

  it("swaps a read-only tab for the live thread in place, once, without closing it", () => {
    useClosedViewStore.setState({ entries: [] });
    const store = useRightPanelStore.getState();
    const linked = linkedThreadSurface({
      viaEnvironmentId: bots,
      environmentId: dev,
      threadId: devLane.threadId,
      label: "Dev",
      title: null,
    });
    store.open(coordinator, "diff");
    store.openLinkedThread(coordinator, linked);
    store.open(coordinator, "files");
    // In the background: the live thread takes its index, and the selected tab stays.
    store.replaceWithThread(coordinator, linked.id, devLane);
    expect(ids()).toEqual(["diff", "thread-env:dev:lane", "files"]);
    expect(panel().activeSurfaceId).toBe("files");
    expect(useClosedViewStore.getState().entries).toEqual([]);
    // Already open elsewhere: one tab, in the read-only tab's place, active as either was.
    store.closeAllSurfaces(coordinator);
    useClosedViewStore.setState({ entries: [] });
    store.openThread(coordinator, devLane.threadId, dev);
    store.open(coordinator, "diff");
    store.openLinkedThread(coordinator, linked);
    store.activateSurface(coordinator, "thread-env:dev:lane");
    store.replaceWithThread(coordinator, linked.id, devLane);
    expect(ids()).toEqual(["diff", "thread-env:dev:lane"]);
    expect(panel()).toMatchObject({ isOpen: true, activeSurfaceId: "thread-env:dev:lane" });
    expect(useClosedViewStore.getState().entries).toEqual([]);
    // A tab that has gone meanwhile is left gone.
    store.replaceWithThread(coordinator, linked.id, macLane);
    expect(ids()).toEqual(["diff", "thread-env:dev:lane"]);
    // The host itself has no tab, so its read-only tab only goes.
    store.openLinkedThread(coordinator, linked);
    store.replaceWithThread(coordinator, linked.id, coordinator);
    expect(ids()).toEqual(["diff", "thread-env:dev:lane"]);
    expect(panel().activeSurfaceId).toBe("thread-env:dev:lane");
  });

  it("names the environment from the hosted pane's thread, relative to the host", () => {
    // A bots side chat shown beside the bots coordinator opens its links in the coordinator's
    // panel, naming any other environment's thread.
    const sideChat = scopeThreadRef(bots, ThreadId.make("side"));
    const unhost = hostRightPanel(sideChat, coordinator);
    try {
      const store = useRightPanelStore.getState();
      store.openThread(sideChat, ThreadId.make("sibling"));
      store.openThread(sideChat, devLane.threadId, dev);
      expect(ids()).toEqual(["thread:sibling", "thread-env:dev:lane"]);
    } finally {
      unhost();
    }
  });

  it("keeps another environment's pane on its own panel, shown on the main screen", () => {
    const show = vi.fn();
    const sameShow = vi.fn();
    const sideChat = scopeThreadRef(bots, ThreadId.make("side"));
    const unhostLane = hostSideThreadPanel(devLane, coordinator, show);
    const unhostSideChat = hostSideThreadPanel(sideChat, coordinator, sameShow);
    try {
      const store = useRightPanelStore.getState();
      // A file link in the dev lane opens dev's README.md, never the coordinator's on bots.
      store.openFile(devLane, "README.md");
      expect(ids()).toEqual([]);
      expect(ids(devLane)).toEqual(["file:README.md"]);
      expect(show).toHaveBeenCalledTimes(1);
      // Its diff and its own lanes, too.
      store.open(devLane, "diff");
      store.openThread(devLane, ThreadId.make("sub"));
      expect(ids()).toEqual([]);
      expect(ids(devLane)).toEqual(["file:README.md", "diff", "thread:sub"]);
      expect(show).toHaveBeenCalledTimes(3);
      // A link lookup marks the panel without opening anything, and other threads' panels do
      // not count.
      store.markUserAction(devLane);
      store.open(botsLane, "files");
      expect(show).toHaveBeenCalledTimes(3);
      // The panel's own environment's pane still opens its tabs beside it.
      store.openFile(sideChat, "README.md");
      expect(ids()).toEqual(["file:README.md"]);
      expect(ids(sideChat)).toEqual([]);
      expect(sameShow).not.toHaveBeenCalled();
    } finally {
      unhostLane();
      unhostSideChat();
    }
    useRightPanelStore.getState().open(devLane, "files");
    expect(show).toHaveBeenCalledTimes(3);
  });

  it("reopens a closed cross-environment tab on its environment", async () => {
    const surface = threadSurface(devLane.threadId, dev);
    const reopened = await reopenClosedView(
      { kind: "panel-tab", threadRef: coordinator, surface },
      { openPreview: vi.fn() as never, workspaceAvailable: true },
    );
    expect(reopened).toBe(true);
    expect(
      selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, coordinator),
    ).toEqual(surface);
  });

  it("moves a cross-environment tab to the main screen on its environment", () => {
    const store = useRightPanelStore.getState();
    store.openThread(coordinator, devLane.threadId, dev);
    const surface = threadSurface(devLane.threadId, dev);
    useOpenSurfaceInMainView(coordinator)(surface);
    expect(ids()).toEqual([]);
    expect(routing.navigate).toHaveBeenCalledWith({
      to: "/$environmentId/$threadId",
      params: { environmentId: "dev", threadId: "lane" },
    });
    routing.navigate.mockClear();
    store.openThread(coordinator, botsLane.threadId);
    useOpenSurfaceInMainView(coordinator)(threadSurface(botsLane.threadId));
    expect(routing.navigate).toHaveBeenCalledWith({
      to: "/$environmentId/$threadId",
      params: { environmentId: "bots", threadId: "lane" },
    });
  });
});

describe("canOpenThreadInPanel", () => {
  it("allows a connected environment's thread and blocks the host and disconnected ones", () => {
    const connected = [bots, dev];
    expect(canOpenThreadInPanel(botsLane, coordinator, connected)).toBe(true);
    expect(canOpenThreadInPanel(devLane, coordinator, connected)).toBe(true);
    // The same thread id on another environment is another thread.
    expect(
      canOpenThreadInPanel(scopeThreadRef(dev, coordinator.threadId), coordinator, connected),
    ).toBe(true);
    expect(canOpenThreadInPanel(coordinator, coordinator, connected)).toBe(false);
    expect(canOpenThreadInPanel(macLane, coordinator, connected)).toBe(false);
    expect(canOpenThreadInPanel(devLane, null, connected)).toBe(false);
    // The panel's own environment needs no connection check.
    expect(canOpenThreadInPanel(botsLane, coordinator, [])).toBe(true);
    // Without a list, it reads the environments connected now.
    expect(canOpenThreadInPanel(devLane, coordinator)).toBe(true);
    routing.connected = [bots];
    expect(canOpenThreadInPanel(devLane, coordinator)).toBe(false);
  });

  it("opens a connected environment's lane beside the thread, a disconnected one on the main screen", () => {
    const navigated: unknown[] = [];
    const open = (threadRef: typeof devLane) =>
      openSideThread({
        threadRef,
        panelRef: coordinator,
        intent: "primary",
        navigate: (ref) => void navigated.push(ref),
      });
    expect(open(devLane)).toBe("panel");
    expect(ids()).toEqual(["thread-env:dev:lane"]);
    expect(open(macLane)).toBe("main");
    expect(navigated).toEqual([macLane]);
  });
});

describe("side panel lanes", () => {
  const parent = coordinator;
  const other = scopeThreadRef(bots, ThreadId.make("other"));

  it("opens beside the open thread, else beside its parent, which then opens", () => {
    expect(sidePanelLaneHost({ laneRef: devLane, routeRef: other, parentRef: parent })).toEqual({
      hostRef: other,
      opensParent: false,
    });
    // The lane itself is open: beside its parent.
    expect(sidePanelLaneHost({ laneRef: devLane, routeRef: devLane, parentRef: parent })).toEqual({
      hostRef: parent,
      opensParent: true,
    });
    expect(sidePanelLaneHost({ laneRef: devLane, routeRef: null, parentRef: parent })).toEqual({
      hostRef: parent,
      opensParent: true,
    });
    expect(sidePanelLaneHost({ laneRef: macLane, routeRef: other, parentRef: parent })).toBeNull();

    const navigate = vi.fn();
    expect(
      openLaneInSidePanel({ laneRef: devLane, routeRef: null, parentRef: parent, navigate }),
    ).toBe(true);
    expect(ids(parent)).toEqual(["thread-env:dev:lane"]);
    expect(navigate).toHaveBeenCalledWith(parent);
    expect(
      openLaneInSidePanel({ laneRef: macLane, routeRef: other, parentRef: parent, navigate }),
    ).toBe(false);
  });

  it("opens on a plain click where the Labs setting says, and the other place with ⌘/Ctrl", () => {
    const target = (
      openInSidePanelOnClick: boolean,
      intent: Parameters<typeof forkSidePanelOpenTarget>[0]["intent"],
      panelAvailable = true,
    ) => forkSidePanelOpenTarget({ openInSidePanelOnClick, intent, panelAvailable });
    // On (the default): a plain click opens the side panel; ⌘/Ctrl and middle click full screen.
    expect(target(true, "primary")).toBe("panel");
    expect(target(true, "alternate")).toBe("main");
    // Off: the other way round.
    expect(target(false, "primary")).toBe("main");
    expect(target(false, "alternate")).toBe("panel");
    // A menu entry opens where it names, either way.
    for (const on of [true, false]) {
      expect(target(on, "panel")).toBe("panel");
      expect(target(on, "main")).toBe("main");
    }
    // Without a panel that can show it, everything opens full screen.
    for (const intent of ["primary", "alternate", "panel"] as const) {
      expect(target(true, intent, false)).toBe("main");
      expect(target(false, intent, false)).toBe("main");
    }
  });

  it("puts Open in side panel first in the thread menu when offered", () => {
    const items = [
      { id: "rename", label: "Rename" },
      { id: "settle", label: "Settle" },
    ] as const;
    expect(withSidePanelItem(items, false, "Open in side panel")).toBe(items);
    const offered = withSidePanelItem(items, true, "Open in side panel");
    expect(offered.map((item) => item.id)).toEqual(["fork-open-in-side-panel", "rename", "settle"]);
    expect(offered[1]).toMatchObject({ separatorBefore: true });
    expect(isSidePanelMenuId(offered[0]!.id)).toBe(true);
    expect(isSidePanelMenuId("rename")).toBe(false);
  });
});
